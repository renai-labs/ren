export * as Brains from "./brains.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { HandToken } from "@ren/hand-api/hand-token"
import { Brain } from "@ren/schema/brain"
import { Clock, Effect, Fiber, Option, Schema, Semaphore } from "effect"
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

// oxlint-disable-next-line ren/no-comments -- The brains that this hand must refuse, and the highest generation that each brain called with. The file keeps them over a restart.
export const make = Effect.fnUntraced(function* (path: string) {
  const entries = new Map<string, Entry>(
    yield* Effect.tryPromise(async () => ((await Bun.file(path).exists()) ? Bun.file(path).text() : "{}")).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(File)),
      Effect.map((stored) => Object.entries(stored)),
      Effect.catch((error) =>
        Effect.logError(`${path} is not readable; the brains refused before this start are not known`, error).pipe(
          Effect.as([]),
        ),
      ),
    ),
  )
  const calls = new Map<Brain.ID, Map<Fiber.Fiber<unknown, unknown>, number>>()
  const lock = yield* Semaphore.make(1)
  const nowSeconds = Effect.map(Clock.currentTimeMillis, (now) => Math.floor(now / 1000))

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

  return {
    // oxlint-disable-next-line ren/no-comments -- Whether the brain of a token can still work here. A newer generation of a brain refuses the older ones from its first call.
    accepts: Effect.fnUntraced(function* (claims: HandToken.Accepted) {
      const now = yield* nowSeconds
      const entry = Option.getOrUndefined(
        Option.filter(Option.fromNullishOr(entries.get(claims.brain)), (found) => found.until > now),
      )
      if (entry?.before && (claims.iat ?? 0) <= entry.before) return false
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
