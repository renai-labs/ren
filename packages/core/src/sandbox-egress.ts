export * as SandboxEgress from "./sandbox-egress.js"

import { Auth } from "@ren/schema/auth"
import type { Workload } from "@ren/schema/workload"
import { Config, Context, Effect, Layer, Option, Redacted } from "effect"
import { CredentialCallers } from "./credential-callers.js"
import { EgressControl } from "./egress-control.js"
import { Envelope } from "./envelope.js"
import { MachineProvider } from "./machine-provider.js"

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- The route of a machine's generation, with its proxy login. None: the generation's mode cannot be served (split without EGRESS_FORWARD_URL, or a provider that cannot forward), so Ren replaces the machine.
  readonly routeFor: (
    machine: { readonly workload: Workload.Info; readonly organizationId: Auth.OrganizationID },
    options: { readonly canForward: boolean },
  ) => Effect.Effect<Option.Option<MachineProvider.Route>>
  readonly retire: (workload: Pick<Workload.Info, "kind" | "id">) => Effect.Effect<void>
  readonly enabled: boolean
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SandboxEgress") {}

export const layerNone = Layer.succeed(
  Service,
  Service.of({
    routeFor: () => Effect.succeed(Option.some(MachineProvider.direct)),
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
      routeFor: Effect.fn("SandboxEgress.routeFor")(function* (machine, options) {
        const kept = yield* callers.placement(machine)
        const egressMode = mode === "split" && options.canForward ? "split" : "proxy"
        const placement = Option.isSome(kept)
          ? kept.value
          : yield* retire(machine.workload).pipe(Effect.andThen(callers.issue(machine, "ProxyLogin", { egressMode })))
        if (placement.kind !== "ProxyLogin") return Option.none()
        const login = { username: placement.username, password: placement.password }
        if (placement.egressMode === "proxy")
          return Option.some({ proxy: Option.some({ address, ...login, ca }), forward: Option.none() })
        if (!options.canForward || Option.isNone(forwardUrl)) return Option.none()
        return Option.some({ proxy: Option.none(), forward: Option.some({ url: forwardUrl.value.origin, ...login }) })
      }),
    })
  }),
)

export const layerConfig = Layer.unwrap(
  Effect.map(Config.option(Config.String("EGRESS_PROXY_ADDRESS")), (address) =>
    Option.isSome(address) ? layer : layerNone,
  ),
)
