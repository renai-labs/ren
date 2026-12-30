export * as Brains from "./brains.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { HandToken } from "@ren/hand-api/hand-token"
import { Brain } from "@ren/schema/brain"
import { Clock, Effect, Fiber, Option, Result, Schema, Semaphore } from "effect"
import { mkdir, rename } from "node:fs/promises"
import { dirname } from "node:path"

// oxlint-disable-next-line ren/no-comments -- One minute longer than a hand token lives: then every token that an entry refuses has expired.
const keptForSeconds = HandToken.lifetimeSeconds.hand + 60

const Entry = Schema.Struct({
  before: Schema.optionalKey(Schema.Int),
  generation: Schema.optionalKey(Schema.Int),
  until: Schema.Int,
})
type Entry = typeof Entry.Type

const File = Schema.fromJsonString(Schema.Record(Schema.String, Entry))

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

// oxlint-disable-next-line ren/no-comments -- The entry that counts for every brain.
const everyBrain = "*"

// oxlint-disable-next-line ren/no-comments -- The brains that this hand must refuse, and the highest generation that each brain called with. The file keeps them over a restart.
export const make = Effect.fnUntraced(function* (path: string) {
  const nowSeconds = Effect.map(Clock.currentTimeMillis, (now) => Math.floor(now / 1000))
  const stored = yield* Effect.tryPromise(async () =>
    (await Bun.file(path).exists()) ? Bun.file(path).text() : "{}",
  ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(File)), Effect.result)
  const entries = new Map<string, Entry>(Result.isSuccess(stored) ? Object.entries(stored.success) : [])
  const calls = new Map<Brain.ID, Map<Fiber.Fiber<unknown, unknown>, number>>()
  const lock = yield* Semaphore.make(1)

  const write = Effect.gen(function* () {
    const now = yield* nowSeconds
    for (const [brain, entry] of entries) if (entry.until <= now) entries.delete(brain)
    const content = Schema.encodeSync(File)(Object.fromEntries(entries))
    yield* Effect.tryPromise({
      try: async () => {
        await mkdir(dirname(path), { recursive: true })
        await Bun.write(`${path}.next`, content)
        await rename(`${path}.next`, path)
      },
      catch: (cause) => new HandApi.FileSystemError({ path, message: message(cause) }),
    })
  }).pipe(lock.withPermits(1), Effect.uninterruptible)

  // oxlint-disable-next-line ren/no-comments -- Then nobody knows which brains were refused. Ren gives a new token only to a brain that can still work here, so each token from before this start is refused.
  if (Result.isFailure(stored)) {
    const now = yield* nowSeconds
    entries.set(everyBrain, { before: now - 1, until: now + keptForSeconds })
    yield* Effect.logError(`${path} is not readable; each brain needs a new token`, stored.failure)
    yield* write.pipe(
      Effect.catch((error) => Effect.logWarning("The refusal of the older tokens was not stored", error)),
    )
  }

  return {
    isIdle: Effect.sync(() => calls.size === 0),
    // oxlint-disable-next-line ren/no-comments -- Whether the brain of a token can still work here. A newer generation of a brain refuses the older ones from its first call.
    accepts: Effect.fnUntraced(function* (claims: HandToken.Accepted) {
      const now = yield* nowSeconds
      const open = (key: string) =>
        Option.getOrUndefined(Option.filter(Option.fromNullishOr(entries.get(key)), (found) => found.until > now))
      const entry = open(claims.brain)
      const before = Math.max(...[claims.brain, everyBrain].map((key) => open(key)?.before ?? 0))
      if (before && (claims.iat ?? 0) <= before) return false
      if (!claims.brainGeneration) return true
      const newest = entry?.generation ?? 0
      if (claims.brainGeneration < newest) return false
      if (claims.brainGeneration > newest) {
        entries.set(claims.brain, {
          ...entry,
          generation: claims.brainGeneration,
          until: Math.max(entry?.until ?? 0, now + keptForSeconds),
        })
        yield* write.pipe(Effect.catch((error) => Effect.logWarning("The generation of a brain was not stored", error)))
      }
      return true
    }),
    // oxlint-disable-next-line ren/no-comments -- Runs a call of the brain so that a refusal of its token can stop it.
    running: <A, E, R>(caller: HandApi.Caller["Service"], call: Effect.Effect<A, E, R>) =>
      Effect.withFiber<A, E, R>((fiber) => {
        const running = calls.get(caller.brain) ?? new Map<Fiber.Fiber<unknown, unknown>, number>()
        calls.set(caller.brain, running)
        running.set(fiber, caller.iat)
        return Effect.ensuring(
          call,
          Effect.sync(() => {
            running.delete(fiber)
            if (running.size === 0) calls.delete(caller.brain)
          }),
        )
      }),
    // oxlint-disable-next-line ren/no-comments -- After it, no call of the brain with a token up to `before` starts or runs. The refusal counts from its first line, also when the file cannot be written; then Ren sends it again.
    refuse: Effect.fnUntraced(function* (input: HandApi.RefuseInput) {
      const entry = entries.get(input.brain)
      entries.set(input.brain, {
        ...entry,
        before: Math.max(entry?.before ?? 0, input.before),
        until: Math.max(entry?.until ?? 0, input.before + keptForSeconds),
      })
      yield* Fiber.interruptAll(
        [...(calls.get(input.brain) ?? [])].flatMap(([fiber, iat]) => (iat <= input.before ? [fiber] : [])),
      )
      yield* write
    }),
  }
})
