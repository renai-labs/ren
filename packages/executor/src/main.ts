import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun"
import { HandApi } from "@ren/hand-api/hand-api"
import { PostHog } from "@ren/telemetry/posthog"
import { Config, Effect, Layer, Option } from "effect"
import { rename } from "node:fs/promises"
import { HttpRouter, HttpServer } from "effect/http"
import { Executor } from "./executor.js"
import { Server } from "./server.js"
import { ExecutorTelemetry } from "./telemetry.js"

HttpRouter.serve(Server.layer).pipe(
  Layer.tap(() =>
    Effect.gen(function* () {
      const receipt = yield* Config.option(Config.String("REN_EXECUTOR_RECEIPT"))
      if (Option.isNone(receipt)) return
      const executor = yield* Executor.Service
      const path = receipt.value
      yield* Effect.promise(async () => {
        await Bun.write(`${path}.next`, executor.hello.version)
        await rename(`${path}.next`, path)
      })
    }),
  ),
  Layer.provide(HttpServer.layerServices),
  Layer.provide(Executor.layer),
  Layer.provide(PostHog.layer),
  Layer.provide(ExecutorTelemetry.layer),
  Layer.provide(BunServices.layer),
  Layer.provide(Server.withoutHttpSpans),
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
