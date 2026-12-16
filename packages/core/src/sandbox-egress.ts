export * as SandboxEgress from "./sandbox-egress.js"

import { Auth } from "@ren/schema/auth"
import type { Workload } from "@ren/schema/workload"
import { Config, Context, Effect, Layer, Option, Redacted, Schema } from "effect"
import { CredentialCallers } from "./credential-callers.js"
import { EgressControl } from "./egress-control.js"
import { Envelope } from "./envelope.js"
import { MachineProvider } from "./machine-provider.js"

// oxlint-disable-next-line ren/no-comments -- The generation's login is for the forward entry, but Ren has no EGRESS_FORWARD_URL or the machine cannot forward: Ren replaces the machine.
export class ForwardUnavailable extends Schema.TaggedError<ForwardUnavailable>()("SandboxEgress.ForwardUnavailable", {
  message: Schema.String,
}) {}

// oxlint-disable-next-line ren/no-comments -- What a machine can do with the egress: send its traffic through the proxy (its provider), and send only its credential requests to the forward entry (its provider, and an image with the forwarder).
export interface MachineCan {
  readonly egress: boolean
  readonly forward: boolean
}

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Which traffic of a machine's generation goes through the egress, with its proxy login.
  readonly trafficFor: (
    machine: { readonly workload: Workload.Info; readonly organizationId: Auth.OrganizationID },
    machineCan: MachineCan,
  ) => Effect.Effect<MachineProvider.EgressTraffic, ForwardUnavailable>
  readonly retire: (workload: Pick<Workload.Info, "kind" | "id">) => Effect.Effect<void>
  readonly enabled: boolean
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SandboxEgress") {}

export const layerNone = Layer.succeed(
  Service,
  Service.of({
    trafficFor: () => Effect.succeed(MachineProvider.noEgressTraffic),
    retire: () => Effect.void,
    enabled: false,
  }),
)

// oxlint-disable-next-line ren/no-comments -- A machine, a brain's or a remote hand's, reaches the egress with a proxy login of its generation: all its traffic through the proxy, or in split mode only its credential requests through the forward entry. EGRESS_MODE decides only for a generation without a login; a generation keeps its mode for its life, so a switch never breaks a running or sleeping machine. A resume reuses the login; a replace retires it at once, so a sandbox whose destroy failed gets nothing while the next one waits.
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
    const retire = Effect.fn("SandboxEgress.retire")(function* (workload: Pick<Workload.Info, "kind" | "id">) {
      const revoked = yield* callers.revoke({ kind: workload.kind, id: workload.id })
      yield* Effect.forEach(revoked.logins, (login) => control.invalidate({ login }), { discard: true })
    })
    return Service.of({
      enabled: true,
      retire,
      trafficFor: Effect.fn("SandboxEgress.trafficFor")(function* (machine, machineCan) {
        if (!machineCan.egress) return MachineProvider.noEgressTraffic
        const kept = yield* callers.placement(machine)
        const placement = Option.isSome(kept)
          ? kept.value
          : yield* retire(machine.workload).pipe(
              Effect.andThen(
                callers.issue(machine, { egressMode: mode === "split" && machineCan.forward ? "split" : "proxy" }),
              ),
            )
        const login = { username: placement.username, password: placement.password }
        if (placement.egressMode === "proxy")
          return { _tag: "All", proxy: { address, ...login, ca } } satisfies MachineProvider.EgressTraffic
        if (!machineCan.forward || Option.isNone(forwardUrl))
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
