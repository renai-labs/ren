export * as ModelListsTest from "./model-lists.js"

import { PgClient } from "@effect/sql-pg"
import { Effect, Layer, Queue } from "effect"
import type { SqlError } from "effect/sql/SqlError"
import { BrainPush } from "../../src/brain-push.js"
import { InferenceBackend } from "../../src/inference-backend.js"
import { Billing } from "../../src/billing.js"
import { ModelLists } from "../../src/model-lists.js"

export const listening = Effect.gen(function* () {
  const pg = yield* PgClient.PgClient
  const notifications = yield* pg.listen(BrainPush.channel)
  const until = (seen: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<string>, SqlError> =>
    Queue.take(notifications).pipe(
      Effect.flatMap((next) => (next.payload === "barrier" ? Effect.succeed(seen) : until([...seen, next.payload]))),
    )
  const awaitPayload = (payload: string): Effect.Effect<void, SqlError> =>
    Queue.take(notifications).pipe(
      Effect.flatMap((next) => (next.payload === payload ? Effect.void : awaitPayload(payload))),
    )
  return {
    collect: pg.notify(BrainPush.channel, "barrier").pipe(Effect.andThen(until([])), Effect.orDie),
    awaitPayload: (payload: string) => awaitPayload(payload).pipe(Effect.orDie),
  }
})

export const layer = (backend: InferenceBackend.Backend) =>
  ModelLists.layer.pipe(
    Layer.provideMerge(InferenceBackend.layer([Effect.succeed(backend)])),
    Layer.provide(Billing.layerNone),
  )
