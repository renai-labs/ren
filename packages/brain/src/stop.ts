export * as Stop from "./stop.js"

import type { StopReason, Stopped } from "@ren/brain-api/brain-api"
import { Session } from "@ren/schema/session"
import { Duration, Effect, Option, Ref } from "effect"
import { Brain } from "./brain.js"
import { BrainStorage } from "./brain-storage.js"
import { Fence } from "./fence.js"
import { Harness } from "./harness/harness.js"
import { CutOffTurns } from "./harness/opencode/cut-off-turns.js"
import { Sync } from "./sync.js"

// oxlint-disable-next-line ren/no-comments -- Ren gives a stop 60 seconds per brain; the brain keeps 5 of them to answer.
const stopWithin = Duration.seconds(55)

// oxlint-disable-next-line ren/no-comments -- A turn that does not end in this time must not keep the brain from saving the other chats.
const endWithin = Duration.seconds(20)

const refusals = {
  shutdown: "The space is shutting down. Send the message again when it has finished.",
  move: "This chat moves to another machine. Send the message again in a moment.",
} as const satisfies Record<StopReason, string>

// oxlint-disable-next-line ren/no-comments -- The top chats whose turn goes on elsewhere: also a turn that a restart cut off and that did not continue yet. With an inbox, only a message waits. A person's stop ends its turn for good, also when the brain died before the turn ended. A chat whose note did not reach it yet still continues with that note, unless a person stopped it.
const inTurnOf = Effect.fnUntraced(function* (opened: Option.Option<Harness.Instance>) {
  const storage = yield* BrainStorage.Service
  const sync = yield* Sync.Service
  const activity = yield* Brain.Activity
  const waiting = (yield* Ref.get(activity.notes)).flatMap((note) => (note.continues ? [note.sessionId] : []))
  const turns = yield* sync.turns
  const claims = new Map<string, number | null>(turns.map((turn) => [turn.id, turn.claimed ?? null]))
  const noted = yield* Effect.filter(waiting, (id) =>
    Effect.map(
      Option.isSome(opened)
        ? opened.value.transcript.isStopped(id)
        : CutOffTurns.hasStop(storage, { id, claimed: claims.get(id) ?? null }),
      (isStopped) => !isStopped,
    ),
  )
  if (Option.isSome(opened))
    return [
      ...noted,
      ...(yield* opened.value.sessions).flatMap((session) =>
        session.root && !session.isStopped && (session.active || (session.unfinished && session.inbox.length === 0))
          ? [Session.ID.make(session.id)]
          : [],
      ),
    ]
  const cutOff = yield* Effect.filter(
    turns.flatMap((turn) => (turn.claimed ? [{ id: turn.id, claimed: turn.claimed }] : [])),
    (turn) => Effect.map(CutOffTurns.isStoppedTurn(storage, turn), (isStopped) => !isStopped),
  )
  return [...noted, ...cutOff.map((turn) => turn.id)]
})

// oxlint-disable-next-line ren/no-comments -- Ends every turn and saves every chat. From then the brain takes no work and goes on with its saves, until Ren ends its generation or gives up the stop. Ren deletes what the brain holds once `drained` is true, so it is false while anything is only here. The chats that a move cut off are stored first: Ren asks again when it lost the answer, and by then no turn runs. A brain that has no chats yet names none, and Ren takes the ones that it knows to be busy.
export const stop = Effect.fn("Brain.stop")(function* (reason: StopReason) {
  const fence = yield* Fence.Service
  const harness = yield* Harness.Service
  const sync = yield* Sync.Service
  const storage = yield* BrainStorage.Service
  const cutOff = yield* Ref.make(Option.none<ReadonlyArray<Session.ID>>())
  const drained = yield* Effect.gen(function* () {
    yield* fence.close(refusals[reason])
    const opened = yield* harness.getIfOpen
    // oxlint-disable-next-line ren/no-comments -- One stop at a time: the interrupts of the first must not hide its turns from the second.
    if (reason === "move")
      yield* fence.dispatch(
        Effect.gen(function* () {
          const known = yield* CutOffTurns.movedTurns(storage)
          yield* Ref.set(cutOff, known)
          const inTurn = yield* inTurnOf(opened)
          if (Option.isNone(known) && Option.isNone(opened) && (yield* sync.turns).length === 0) return
          const ids = [...new Set([...Option.getOrElse(known, () => []), ...inTurn])]
          yield* CutOffTurns.keepMovedTurns(storage, ids)
          yield* Ref.set(cutOff, Option.some(ids))
        }),
      )
    const running = Option.isSome(opened) ? (yield* opened.value.sessions).filter((session) => session.active) : []
    yield* Effect.forEach(running, (session) => session.interrupt, { discard: true })
    const ended = yield* Effect.forEach(running, (session) => session.ended, {
      concurrency: "unbounded",
      discard: true,
    }).pipe(Effect.timeoutOption(endWithin))
    const isSaved = yield* sync.flush
    // oxlint-disable-next-line ren/no-comments -- A turn that ended after the save began can have written more. Ren asks again.
    return isSaved && Option.isSome(ended) && !(yield* sync.hasAside)
  }).pipe(
    Effect.scoped,
    Effect.timeout(stopWithin),
    Effect.catchCause((cause) =>
      Effect.logWarning("The brain could not confirm that it stopped and saved", cause).pipe(Effect.as(false)),
    ),
  )
  return {
    drained,
    ...Option.match(yield* Ref.get(cutOff), { onNone: () => ({}), onSome: (interrupted) => ({ interrupted }) }),
  } satisfies Stopped
})

// oxlint-disable-next-line ren/no-comments -- Whether a stop closed this brain, or cut off turns that did not go on yet. The second outlives the process, the first does not.
export const isStopped = Effect.gen(function* () {
  const fence = yield* Fence.Service
  const reasons = new Set<string>(Object.values(refusals))
  if (Option.exists(yield* fence.closed, (reason) => reasons.has(reason))) return true
  return Option.exists(yield* CutOffTurns.movedTurns(yield* BrainStorage.Service), (ids) => ids.length > 0)
})

// oxlint-disable-next-line ren/no-comments -- Ren gave up the stop, because this brain could not save its chats. They stay here, and the turns that the stop cut off go on.
export const undo = Effect.gen(function* () {
  const fence = yield* Fence.Service
  const harness = yield* Harness.Service
  const storage = yield* BrainStorage.Service
  const cutOff = Option.getOrElse(yield* CutOffTurns.movedTurns(storage), () => [])
  yield* fence.reopen
  if (cutOff.length > 0) {
    const opened = yield* harness.get
    yield* Effect.forEach(cutOff, (id) => opened.transcript.resume(id), { discard: true })
  }
  yield* CutOffTurns.forgetMove(storage)
}).pipe(Effect.scoped, Effect.withSpan("Brain.undoStop"))
