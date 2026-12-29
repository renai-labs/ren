export * as ModelStore from "./model-store.js"

import { BrainToken } from "@ren/brain-api/brain-token"
import { Models } from "@ren/schema/models"
import { Context, Effect, Layer, Option, SynchronizedRef } from "effect"
import { KeyValueStore } from "effect/persistence"
import { BrainStorage } from "./brain-storage.js"

const accessKey = "ren:models"
const brainTokenKey = "ren:host-token"

export interface Interface {
  readonly read: Effect.Effect<Option.Option<Models.Access>>
  readonly readBrainToken: Effect.Effect<Option.Option<string>>
  readonly write: (access: Models.Access, brainToken: string | undefined) => Effect.Effect<void>
  readonly writeIfUnchanged: (
    sent: string,
    access: Models.Access,
    brainToken: string | undefined,
  ) => Effect.Effect<boolean>
  readonly writeBrainTokenIfUnchanged: (sent: string, brainToken: string) => Effect.Effect<boolean>
  readonly keepBrainToken: (brainToken: string) => Effect.Effect<void>
  readonly removeBrainTokenIfUnchanged: (sent: string) => Effect.Effect<void>
  readonly remove: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/ModelStore") {}

const expiry = (token: string) => Option.getOrElse(BrainToken.expiry(token), () => Number.NEGATIVE_INFINITY)

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const storage = yield* BrainStorage.Service
    const keys = [accessKey, brainTokenKey]
    const get = (key: string) => Effect.promise(() => storage.get(key))
    const remove = (key: string) => Effect.promise(() => storage.delete(key)).pipe(Effect.asVoid)
    const stored = Effect.filter(keys, (key) => Effect.map(get(key), Boolean))
    const store = KeyValueStore.makeStringOnly({
      get,
      set: (key, value) => Effect.promise(() => storage.put(key, value)),
      remove,
      clear: Effect.forEach(keys, remove, { discard: true }),
      size: Effect.map(stored, (found) => found.length),
      keys: stored,
    })
    const access = KeyValueStore.toSchemaStore(store, Models.Access)
    const storedBrainToken = yield* SynchronizedRef.make(
      yield* store.get(brainTokenKey).pipe(Effect.map(Option.fromNullishOr), Effect.orDie),
    )
    const put = (next: Models.Access, brainToken: string | undefined) =>
      access
        .set(accessKey, next)
        .pipe(
          Effect.andThen(brainToken ? store.set(brainTokenKey, brainToken) : store.remove(brainTokenKey)),
          Effect.orDie,
          Effect.as(Option.fromNullishOr(brainToken)),
        )
    return Service.of({
      read: access.get(accessKey).pipe(Effect.orDie, Effect.withSpan("ModelStore.read")),
      readBrainToken: SynchronizedRef.get(storedBrainToken).pipe(Effect.withSpan("ModelStore.readBrainToken")),
      write: Effect.fn("ModelStore.write")(function* (next: Models.Access, brainToken: string | undefined) {
        yield* SynchronizedRef.updateEffect(storedBrainToken, () => put(next, brainToken))
      }),
      writeIfUnchanged: Effect.fn("ModelStore.writeIfUnchanged")(function* (
        sent: string,
        next: Models.Access,
        brainToken: string | undefined,
      ) {
        return yield* SynchronizedRef.modifyEffect(storedBrainToken, (stored) =>
          Option.contains(stored, sent)
            ? put(next, brainToken).pipe(Effect.map((saved) => [true, saved] as const))
            : Effect.succeed([false, stored] as const),
        )
      }),
      writeBrainTokenIfUnchanged: Effect.fn("ModelStore.writeBrainTokenIfUnchanged")(function* (
        sent: string,
        brainToken: string,
      ) {
        return yield* SynchronizedRef.modifyEffect(storedBrainToken, (stored) =>
          Option.contains(stored, sent)
            ? store
                .set(brainTokenKey, brainToken)
                .pipe(Effect.orDie, Effect.as([true, Option.some(brainToken)] as const))
            : Effect.succeed([false, stored] as const),
        )
      }),
      keepBrainToken: Effect.fn("ModelStore.keepBrainToken")(function* (brainToken: string) {
        yield* SynchronizedRef.updateEffect(storedBrainToken, (stored) =>
          Option.exists(stored, (current) => expiry(current) >= expiry(brainToken))
            ? Effect.succeed(stored)
            : store.set(brainTokenKey, brainToken).pipe(Effect.orDie, Effect.as(Option.some(brainToken))),
        )
      }),
      removeBrainTokenIfUnchanged: Effect.fn("ModelStore.removeBrainTokenIfUnchanged")(function* (sent: string) {
        yield* SynchronizedRef.updateEffect(storedBrainToken, (stored) =>
          Option.contains(stored, sent)
            ? store.remove(brainTokenKey).pipe(Effect.orDie, Effect.as(Option.none()))
            : Effect.succeed(stored),
        )
      }),
      remove: SynchronizedRef.updateEffect(storedBrainToken, () =>
        store.clear.pipe(Effect.orDie, Effect.as(Option.none())),
      ).pipe(Effect.withSpan("ModelStore.remove")),
    })
  }),
)
