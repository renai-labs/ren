export * as MachineEgress from "./machine-egress.js"

import { Auth } from "@ren/schema/auth"
import type { Workload } from "@ren/schema/workload"
import { Config, Context, Effect, Layer, Option, Redacted, Schema } from "effect"
import { CredentialCallers } from "./credential-callers.js"
import { EgressControl } from "./egress-control.js"
import { Envelope } from "./envelope.js"
import { MachineProvider } from "./machine-provider.js"

export class ForwardUnavailable extends Schema.TaggedError<ForwardUnavailable>()("MachineEgress.ForwardUnavailable", {
  message: Schema.String,
}) {}

export interface MachineCan {
  readonly egress: boolean
  readonly forward: boolean
}

export interface Interface {
  readonly trafficFor: (
    machine: { readonly workload: Workload.Info; readonly organizationId: Auth.OrganizationID },
    machineCan: MachineCan,
  ) => Effect.Effect<MachineProvider.EgressTraffic, ForwardUnavailable | CredentialCallers.Retired>
  // oxlint-disable-next-line ren/no-comments -- For a machine that Ren gives no network settings, and that calls the forward entry itself. A refused login is replaced. None: this Ren has no forward entry.
  readonly entryFor: (
    machine: { readonly workload: Workload.Info; readonly organizationId: Auth.OrganizationID },
    refused: Option.Option<string>,
  ) => Effect.Effect<Option.Option<MachineProvider.ForwardEntry>, CredentialCallers.Retired>
  readonly retire: (workload: Workload.Info) => Effect.Effect<void>
  readonly enabled: boolean
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/MachineEgress") {}

export const layerNone = Layer.succeed(
  Service,
  Service.of({
    trafficFor: () => Effect.succeed(MachineProvider.noEgressTraffic),
    entryFor: () => Effect.succeedNone,
    retire: () => Effect.void,
    enabled: false,
  }),
)

// oxlint-disable-next-line ren/no-comments -- A machine reaches the egress with a proxy login of its generation. EGRESS_MODE decides only for a generation without one, so a switch never breaks a running or sleeping machine. A replace retires the login at once.
export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const address = yield* Config.String("EGRESS_PROXY_ADDRESS")
    const mode = yield* Config.Literals(["proxy", "split"], "EGRESS_MODE").pipe(Config.withDefault("proxy"))
    const forwardUrl =
      mode === "split"
        ? Option.some(yield* Config.URL("EGRESS_FORWARD_URL"))
        : yield* Config.option(Config.URL("EGRESS_FORWARD_URL"))
    const caFile = yield* Config.option(Config.String("EGRESS_CA_FILE"))
    const ca = yield* Option.match(caFile, {
      onNone: () => Effect.succeedNone,
      onSome: (path) =>
        Effect.map(
          Effect.promise(() => Bun.file(path).text()),
          Option.some,
        ),
    })
    const callers = yield* CredentialCallers.Service
    const control = yield* EgressControl.Service
    const envelope = yield* Envelope.Service
    // oxlint-disable-next-line ren/no-comments -- Every proxy login is sealed; without a key every create would fail at use and the brain would wait in creating with no failure.
    yield* envelope
      .seal(Redacted.make("ren"), {
        organizationId: Auth.OrganizationID.make("org_ren"),
        kind: "credential_caller",
        id: "startup",
      })
      .pipe(
        Effect.mapError(
          (error) => new Error(`EGRESS_PROXY_ADDRESS needs ENVELOPE_KEYS to seal proxy logins: ${error.message}`),
        ),
        Effect.orDie,
      )
    const forget = (logins: ReadonlyArray<string>) =>
      Effect.forEach(logins, (login) => control.invalidate({ login }), { discard: true })
    const retire = Effect.fn("MachineEgress.retire")(function* (workload: Workload.Info) {
      yield* forget((yield* callers.revoke(workload)).logins)
    })
    const issue = (caller: CredentialCallers.Caller, egressMode: CredentialCallers.EgressMode) =>
      callers.issue(caller, { egressMode }).pipe(Effect.tap((issued) => forget(issued.replaced)))
    return Service.of({
      enabled: true,
      retire,
      entryFor: Effect.fn("MachineEgress.entryFor")(function* (machine, refused) {
        if (Option.isNone(forwardUrl)) return Option.none()
        const kept = Option.filter(
          yield* callers.placement(machine),
          (found) => !Option.contains(refused, found.username),
        )
        const login = Option.isSome(kept)
          ? kept.value
          : yield* issue(machine, "split").pipe(Effect.tap(forget(Option.toArray(refused))))
        return Option.some({ url: forwardUrl.value.origin, username: login.username, password: login.password })
      }),
      trafficFor: Effect.fn("MachineEgress.trafficFor")(function* (machine, machineCan) {
        if (!machineCan.egress) return MachineProvider.noEgressTraffic
        const kept = yield* callers.placement(machine)
        const placement = Option.isSome(kept)
          ? kept.value
          : yield* issue(machine, mode === "split" && machineCan.forward ? "split" : "proxy")
        const login = { username: placement.username, password: placement.password }
        if (placement.egressMode === "proxy")
          return { _tag: "All", proxy: { address, ...login, ca } } satisfies MachineProvider.EgressTraffic
        // oxlint-disable-next-line ren/no-comments -- A split login of this generation already established forwarding. The image used for new machines can change while this one sleeps.
        if (Option.isNone(forwardUrl))
          return yield* new ForwardUnavailable({
            message: "reaches the egress by its forward entry, which Ren or this machine cannot serve",
          })
        return {
          _tag: "CredentialRequests",
          entry: { url: forwardUrl.value.origin, ...login },
        } satisfies MachineProvider.EgressTraffic
      }),
    })
  }),
)

export const layerConfig = Layer.unwrap(
  Effect.map(Config.option(Config.String("EGRESS_PROXY_ADDRESS")), (address) =>
    Option.isSome(address) ? layer : layerNone,
  ),
)
