export * as ContextStore from "./context-store.js"

import { PullContext } from "@ren/host-api/ren-host-api"
import { Context, Effect, Layer, Option, Ref, Schema, Semaphore } from "effect"
import { BrainStorage } from "./brain-storage.js"

const key = "ren:context"
const Stored = Schema.fromJsonString(PullContext)

class StorageError extends Schema.TaggedError<StorageError>()("ContextStore.StorageError", {
  message: Schema.String,
}) {}

export interface Interface {
  readonly current: Effect.Effect<Option.Option<PullContext>>
  readonly save: (context: PullContext) => Effect.Effect<boolean, StorageError>
}

export class Service extends Context.Service<Service, Interface>()("@ren/cell/ContextStore") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const storage = yield* BrainStorage.Service
    const stored = yield* Effect.tryPromise(() => storage.get(key)).pipe(
      Effect.catch((error) => Effect.logWarning("The context could not be read", error).pipe(Effect.as(undefined))),
    )
    const current = yield* Ref.make(Schema.decodeUnknownOption(Stored)(stored))
    const writes = yield* Semaphore.make(1)
    return Service.of({
      current: Ref.get(current),
      save: Effect.fn("ContextStore.save")((context) =>
        writes.withPermit(
          Effect.gen(function* () {
            const encoded = Schema.encodeSync(Stored)(context)
            if (Option.contains(Option.map(yield* Ref.get(current), Schema.encodeSync(Stored)), encoded)) return false
            yield* Effect.tryPromise({
              try: () => storage.put(key, encoded),
              catch: () => new StorageError({ message: "The context could not be saved." }),
            })
            yield* Ref.set(current, Option.some(context))
            return true
          }),
        ),
      ),
    })
  }),
)
