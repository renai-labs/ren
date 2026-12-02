import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun"
import { HandApi } from "@ren/hand-api/hand-api"
import { HandClient } from "@ren/hand-api/hand-client"
import { PostHog } from "@ren/telemetry/posthog"
import { Config, Layer } from "effect"
import { HttpMiddleware, HttpRouter, HttpServer } from "effect/http"
import { Sandbox } from "./sandbox.js"
import { Server } from "./server.js"
import { ExecutorTelemetry } from "./telemetry.js"

HttpRouter.serve(Server.layer).pipe(
  Layer.provide(HttpServer.layerServices),
  Layer.provide(Sandbox.layer),
  Layer.provide(PostHog.layer),
  Layer.provide(ExecutorTelemetry.layer),
  Layer.provide(BunServices.layer),
  // oxlint-disable-next-line ren/no-comments -- Each Hand API call has one span, its RPC's, in the brain's trace; an HTTP span for the same request would only repeat it.
  Layer.provide(Layer.succeed(HttpMiddleware.TracerDisabledWhen)((request) => request.url.startsWith(HandClient.path))),
  Layer.provide(
    BunHttpServer.layerConfig({
      port: Config.Port("PORT").pipe(Config.withDefault(HandApi.port)),
      hostname: Config.String("EXECUTOR_HOST").pipe(Config.withDefault("0.0.0.0")),
      idleTimeout: Config.succeed(Server.idleTimeoutSeconds),
    }),
  ),
  Layer.launch,
  BunRuntime.runMain,
)
