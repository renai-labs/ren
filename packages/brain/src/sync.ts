export * as Sync from "./sync.js"

import { OpenCodeSync } from "@ren/opencode-transcript/opencode-sync"
import { Session } from "@ren/schema/session"
import {
  Clock,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Random,
  Ref,
  Schedule,
  Schema,
  type Scope,
  Semaphore,
} from "effect"
import { FetchHttpClient } from "effect/http"
import { BrainStorage } from "./brain-storage.js"
import { CurrentToken } from "./current-token.js"
import { OpenCodeVersion } from "./harness/opencode/version.js"
import { SyncClient } from "./sync-client.js"
import { RenAddress } from "./ren-address.js"

export interface Interface {
  readonly check: Effect.Effect<boolean>
  readonly hasAside: Effect.Effect<boolean>
  readonly step: Effect.Effect<Option.Option<Duration.Duration>>
  readonly flush: Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- What the disk has, also when nothing opened its chats.
  readonly turns: Effect.Effect<ReadonlyArray<OpenCodeSync.Turn>>
  // oxlint-disable-next-line ren/no-comments -- Since when Ren does not get the rows of this brain. A chat whose rows wait for the next save of a running turn is not behind.
  readonly unsavedSince: Effect.Effect<Option.Option<DateTime.Utc>>
  readonly saveSoon: (sessionId: Session.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Saves this chat now, and tells whether Ren then holds its turn as this disk does: as ended, or as the turn that runs. It gives up after a short time.
  readonly saveTurn: (sessionId: Session.ID) => Effect.Effect<boolean>
  readonly restore: <E, R>(input: OpenCodeSync.Restore<E, R>) => Effect.Effect<void, OpenCodeSync.SyncError | E, R>
  readonly beforeMigration: Effect.Effect<void>
  readonly afterMigration: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/Sync") {}

const retryAfter = Duration.millis(250)

const backoff = { minimum: Duration.seconds(1), maximum: Duration.minutes(5) }

const alarmBudget = Duration.seconds(10)

const flushBudget = Duration.seconds(20)

const turnBudget = Duration.seconds(5)

export const make = Effect.fn("Sync.make")(function* (sync: Option.Option<OpenCodeSync.Interface>) {
  if (Option.isNone(sync))
    return Service.of({
      check: Effect.succeed(true),
      hasAside: Effect.succeed(false),
      step: Effect.succeedNone,
      flush: Effect.succeed(false),
      turns: Effect.succeed([]),
      unsavedSince: Effect.succeedNone,
      saveSoon: () => Effect.void,
      saveTurn: () => Effect.succeed(true),
      restore: () => Effect.void,
      beforeMigration: Effect.void,
      afterMigration: Effect.void,
    })
  const opened = sync.value
  const failures = yield* Ref.make({ count: 0, retryAt: 0 })
  const unsavedSince = yield* Ref.make(Option.none<DateTime.Utc>())
  const after = (step: OpenCodeSync.Step, now: number) =>
    step.throttledUntil ? Duration.millis(Math.max(0, step.throttledUntil - now)) : retryAfter

  const step = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const step = yield* opened.step({ deadline: now + Duration.toMillis(alarmBudget) }).pipe(
      Effect.tapError((error) => Effect.logWarning("The sync step failed. The alarm retries it with backoff.", error)),
      Effect.option,
    )
    if (Option.isNone(step) || step.value.failed) {
      // oxlint-disable-next-line ren/no-comments -- A chat whose restore was cut off has nothing unsaved, and nothing else failed.
      if (Option.isNone(step) || !step.value.isRestoring)
        yield* Ref.update(
          unsavedSince,
          Option.orElseSome(() => DateTime.makeUnsafe(now)),
        )
      else yield* Ref.set(unsavedSince, Option.none())
      const failedAt = yield* Clock.currentTimeMillis
      const before = yield* Ref.get(failures)
      // oxlint-disable-next-line ren/no-comments -- A change can try again before the planned time. That try does not make the delay longer, or a short outage during a turn would hold the last save back for minutes.
      if (failedAt < before.retryAt) return Option.some(Duration.millis(before.retryAt - failedAt))
      const jitter = yield* Random.nextBetween(0.8, 1.2)
      const base = Duration.toMillis(backoff.minimum) * 2 ** Math.min(before.count, 16)
      const delay = Duration.clamp(Duration.millis(base * jitter), backoff)
      yield* Ref.set(failures, { count: before.count + 1, retryAt: failedAt + Duration.toMillis(delay) })
      return Option.some(delay)
    }
    yield* Ref.set(failures, { count: 0, retryAt: 0 })
    yield* Ref.set(unsavedSince, Option.none())
    if (step.value.drained) return Option.none()
    return Option.some(after(step.value, yield* Clock.currentTimeMillis))
  }).pipe(Effect.withSpan("Sync.step"))

  const scope = yield* Effect.scope
  const saves = yield* Semaphore.make(4)
  const pending = new Map<Session.ID, { again: boolean }>()

  const flush = Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + Duration.toMillis(flushBudget)
    let step = yield* opened.step({ deadline })
    while (!step.drained && !step.failed) {
      const now = yield* Clock.currentTimeMillis
      const wait = after(step, now)
      if (now + Duration.toMillis(wait) >= deadline) return false
      yield* Effect.sleep(wait)
      step = yield* opened.step({ deadline })
    }
    return step.drained
  }).pipe(
    Effect.timeoutOrElse({ duration: flushBudget, orElse: () => Effect.succeed(false) }),
    Effect.catchTag("OpenCodeSync.SyncError", (error) =>
      Effect.logWarning("The sync flush stopped", error).pipe(Effect.as(false)),
    ),
    Effect.withSpan("Sync.flush"),
  )

  return Service.of({
    check: opened.check.pipe(
      Effect.as(true),
      Effect.catch((error) =>
        Effect.logWarning("The chats on this disk wait until Ren says which are current", error).pipe(Effect.as(false)),
      ),
    ),
    hasAside: opened.hasAside.pipe(Effect.orDie),
    turns: opened.turns.pipe(Effect.orDie),
    restore: opened.restore,
    beforeMigration: opened.beforeMigration.pipe(Effect.orDie),
    afterMigration: opened.afterMigration.pipe(Effect.orDie),
    step,
    unsavedSince: Ref.get(unsavedSince),
    saveSoon: Effect.fnUntraced(function* (sessionId) {
      const queued = pending.get(sessionId)
      if (queued) {
        queued.again = true
        return
      }
      const job = { again: true }
      pending.set(sessionId, job)
      yield* Effect.gen(function* () {
        while (job.again) {
          yield* saves.withPermit(
            Effect.suspend(() => {
              job.again = false
              return opened
                .step({ sessionId })
                .pipe(Effect.catch((error) => Effect.logWarning("The next sync step will retry the message", error)))
            }),
          )
        }
      }).pipe(
        Effect.ensuring(Effect.sync(() => pending.delete(sessionId))),
        Effect.withErrorReporting,
        Effect.forkIn(scope),
      )
    }),
    saveTurn: (sessionId) =>
      opened.step({ sessionId }).pipe(
        Effect.andThen(opened.isTurnSaved(sessionId)),
        Effect.catch((error) =>
          Effect.logWarning("The end of a stopped turn is not saved yet", error).pipe(Effect.as(false)),
        ),
        Effect.repeat({ until: (isSaved) => isSaved, schedule: Schedule.spaced(retryAfter) }),
        Effect.timeoutOrElse({ duration: turnBudget, orElse: () => Effect.succeed(false) }),
        Effect.withSpan("Sync.saveTurn"),
      ),
    flush,
  })
})

const restoringKey = "ren:restoring"

const notWholeKey = "ren:not-whole"

const Ids = Schema.fromJsonString(Schema.Array(Session.ID))

const chats = Effect.fnUntraced(function* (key: string) {
  const storage = yield* BrainStorage.Service
  const changing = yield* Semaphore.make(1)
  const current = Effect.promise(() => storage.get(key)).pipe(
    Effect.map((stored) => new Set(Schema.decodeUnknownSync(Ids)(stored ?? "[]"))),
  )
  return {
    current,
    change: (change) =>
      changing.withPermit(
        Effect.gen(function* () {
          const next = [...(yield* current).difference(new Set(change.remove)).union(new Set(change.add))]
          yield* Effect.promise(() => storage.put(key, Schema.encodeSync(Ids)(next)))
        }),
      ),
  } satisfies OpenCodeSync.Chats
})

export const layer = (
  store: Effect.Effect<OpenCodeSync.Store, never, Scope.Scope>,
  options: { readonly url: string | undefined } & Pick<OpenCodeSync.Options, "generation" | "hasOneDisk">,
) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const url = options.url
      if (!url) return yield* make(Option.none())
      const brainToken = yield* CurrentToken.Service
      const opened = yield* OpenCodeSync.make({
        remote: yield* SyncClient.make(url, brainToken.current.pipe(Effect.map(Option.getOrElse(() => "")))).pipe(
          Effect.provide(RenAddress.http.pipe(Layer.provide(FetchHttpClient.layer))),
        ),
        store: yield* store,
        version: OpenCodeVersion.installed,
        generation: options.generation,
        ...(options.hasOneDisk && { hasOneDisk: true }),
        restoring: yield* chats(restoringKey),
        notWhole: yield* chats(notWholeKey),
      })
      return yield* make(Option.some(opened))
    }),
  )
