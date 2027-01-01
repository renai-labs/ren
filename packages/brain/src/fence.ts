export * as Fence from "./fence.js"

import { Context, Deferred, Effect, Layer, Option, Ref, Semaphore } from "effect"

export interface Interface {
  readonly dispatch: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  readonly retired: Deferred.Deferred<string>
  readonly retire: (reason: string) => Effect.Effect<void>
  readonly isRetired: Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- A shutdown of the space: the brain takes no new turn and no Chat API change from then, and still syncs.
  readonly close: (reason: string) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Ren gave up the stop, so the brain takes work again. A retired one stays closed.
  readonly reopen: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Why the brain takes no new work: it is closed for a shutdown, or Ren retired its generation.
  readonly closed: Effect.Effect<Option.Option<string>>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/Fence") {}

export const make = Effect.gen(function* () {
  const retired = yield* Deferred.make<string>()
  const closing = yield* Ref.make(Option.none<string>())
  const dispatch = yield* Semaphore.make(1)
  return Service.of({
    dispatch: dispatch.withPermits(1),
    retired,
    retire: (reason) =>
      Effect.logError("Ren retired this brain's generation; the brain fences itself").pipe(
        Effect.annotateLogs({ reason }),
        Effect.andThen(Ref.update(closing, (found) => (Option.isSome(found) ? found : Option.some(reason)))),
        Effect.andThen(Deferred.succeed(retired, reason)),
        Effect.asVoid,
        (retire) =>
          Effect.flatMap(Ref.get(closing), (closed) => (Option.isSome(closed) ? retire : dispatch.withPermit(retire))),
      ),
    isRetired: Deferred.isDone(retired),
    close: (reason) => Ref.set(closing, Option.some(reason)).pipe(Effect.andThen(dispatch.withPermit(Effect.void))),
    reopen: Effect.flatMap(Deferred.isDone(retired), (isRetired) =>
      isRetired ? Effect.void : Ref.set(closing, Option.none()),
    ),
    closed: Ref.get(closing),
  })
})

export const layer = Layer.effect(Service, make)
