export * as Stop from "./stop.js"

import type { StopReason, Stopped } from "@ren/brain-api/brain-api"
import { Session } from "@ren/schema/session"
import { Duration, Effect, Option, Ref, Schema } from "effect"
import { BrainStorage } from "./brain-storage.js"
import { Fence } from "./fence.js"
import { Harness } from "./harness/harness.js"
import { Sync } from "./sync.js"

// oxlint-disable-next-line ren/no-comments -- Ren gives a stop 60 seconds per brain; the brain keeps 5 of them to answer.
const stopWithin = Duration.seconds(55)

// oxlint-disable-next-line ren/no-comments -- A turn that does not end in this time must not keep the brain from saving the other chats.
const endWithin = Duration.seconds(20)

const key = "ren:cut-off-by-move"

const CutOff = Schema.fromJsonString(Schema.Array(Session.ID))

const refusals = {
  shutdown: "The space is shutting down. Send the message again when it has finished.",
  move: "This chat moves to another machine. Send the message again in a moment.",
} as const satisfies Record<StopReason, string>

const retired = {
  shutdown: "The space was shut down",
  move: "Ren moved the brain to another machine",
} as const satisfies Record<StopReason, string>

// oxlint-disable-next-line ren/no-comments -- Ends every turn, saves every chat, then ends this brain. Ren deletes what the brain holds after it, so `drained` is false while anything is only here. The chats that a move cut off are stored first: Ren asks again when it lost the answer, and by then no turn runs. A brain that did not open its chats names none, and Ren takes the ones that it knows to be busy.
export const stop = Effect.fn("Brain.stop")(function* (reason: StopReason) {
  const fence = yield* Fence.Service
  const harness = yield* Harness.Service
  const sync = yield* Sync.Service
  const storage = yield* BrainStorage.Service
  const known = yield* Effect.promise(() => storage.get(key)).pipe(
    Effect.map((stored) => Schema.decodeUnknownOption(CutOff)(stored)),
  )
  const cutOff = yield* Ref.make(reason === "move" ? known : Option.none())
  const drained = yield* Effect.gen(function* () {
    yield* fence.close(refusals[reason])
    const opened = yield* harness.getIfOpen
    if (Option.isSome(opened)) {
      const sessions = yield* opened.value.sessions
      if (reason === "move") {
        // oxlint-disable-next-line ren/no-comments -- Also a turn that a restart cut off and that did not continue yet. With an inbox, only a message waits.
        const inTurn = sessions
          .filter((session) => session.root && (session.active || (session.unfinished && session.inbox.length === 0)))
          .map((session) => Session.ID.make(session.id))
        const ids = [...new Set([...Option.getOrElse(known, () => []), ...inTurn])]
        yield* Effect.promise(() => storage.put(key, Schema.encodeSync(CutOff)(ids)))
        yield* Ref.set(cutOff, Option.some(ids))
      }
      const running = sessions.filter((session) => session.active)
      yield* Effect.forEach(running, (session) => session.interrupt, { discard: true })
      yield* Effect.forEach(running, (session) => session.ended, { concurrency: "unbounded", discard: true }).pipe(
        Effect.timeoutOption(endWithin),
      )
    }
    const isSaved = yield* sync.flush
    const isRunning = Option.isSome(opened) && (yield* opened.value.sessions).some((session) => session.active)
    return isSaved && !isRunning && !(yield* sync.hasAside)
  }).pipe(
    Effect.scoped,
    Effect.timeout(stopWithin),
    Effect.orElseSucceed(() => false),
  )
  yield* fence.retire(retired[reason])
  return {
    drained,
    ...Option.match(yield* Ref.get(cutOff), { onNone: () => ({}), onSome: (interrupted) => ({ interrupted }) }),
  } satisfies Stopped
})
