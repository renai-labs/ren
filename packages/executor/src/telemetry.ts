export * as ExecutorTelemetry from "./telemetry.js"

import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { Machine } from "@ren/schema/machine"
import { Observability } from "@ren/schema/observability"
import { Telemetry } from "@ren/telemetry/telemetry"
import { Config, Effect, Layer, Option } from "effect"
import { FetchHttpClient } from "effect/http"
import manifest from "../package.json"

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const machineId = yield* Config.schema(Machine.ID, ExecutorVariables.machineId)
    return Telemetry.layer({
      ...(yield* Telemetry.targets),
      metrics: Option.none(),
      resource: {
        serviceName: "ren-executor",
        serviceVersion: manifest.version,
        attributes: { ...(yield* Telemetry.attributes), "ren.environment.id": machineId },
      },
      continueTraces: true,
    }).pipe(Layer.provideMerge(Observability.layer("Info")), Layer.provide(FetchHttpClient.layer))
  }),
)
