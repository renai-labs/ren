export * as DeviceRelayRoutes from "./device-relay-routes.js"

import { Deployment } from "@ren/core/deployment"
import { DeviceRelay } from "@ren/core/device-relay"
import { DeviceLine } from "@ren/core/device/line"
import { Signer } from "@ren/core/signer"
import { Presence } from "@ren/relay/presence"
import { Relay } from "@ren/relay/relay"
import { RelayServer } from "@ren/relay/server"
import { Effect, Layer, Option } from "effect"

const keys = Layer.effect(
  Relay.Keys,
  Effect.flatMap(Signer.Service, (signer) => signer.publicKeys("hand").pipe(Effect.orDie)),
)

const presence = Layer.effect(
  Presence.Service,
  Effect.map(DeviceLine.Service, (line) =>
    Presence.Service.of({
      report: (report) =>
        line.report(report.token, report).pipe(
          Effect.as("accepted" as const),
          Effect.catchTag("DeviceLine.ReportRefused", () => Effect.succeed("refused" as const)),
          Effect.catchDefect(() => Effect.fail(new Presence.Unanswered({ message: "The report was not saved" }))),
        ),
    }),
  ),
)

const relay = RelayServer.relay.pipe(
  Layer.provide([keys, presence]),
  Layer.provide(DeviceLine.layer),
  Layer.provide(DeviceRelay.layer),
)

const inThisServer = <A, E, R>(layer: Layer.Layer<A, E, R>) =>
  Layer.unwrap(Effect.map(Deployment.deviceRelay, (kind) => (Option.contains(kind, "server") ? layer : Layer.empty)))

const forgetLines = Layer.effectDiscard(Effect.flatMap(DeviceLine.Service, (line) => line.forgetLines))

export const layer = Layer.unwrap(
  Effect.map(
    Deployment.deviceRelay,
    Option.match({
      onNone: () => Layer.empty,
      onSome: (kind) =>
        kind === "server" ? RelayServer.layer.pipe(Layer.provide(relay), Layer.provide(forgetLines)) : forgetLines,
    }),
  ),
)

// oxlint-disable-next-line ren/no-comments -- Build it after the HTTP server.
export const reconnectBeforeStop = inThisServer(RelayServer.reconnectBeforeStop.pipe(Layer.provide(relay)))
