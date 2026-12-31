export * as CutOffTurns from "./cut-off-turns.js"

import { ToolCallPart } from "@opencode/ai/effect"
import type { Bus } from "@opencode/core/bus"
import type { Session as OpenCodeSession } from "@opencode/core/session"
import type { SessionContext } from "@opencode/core/session/context"
import { SessionEvent } from "@opencode/core/session/event"
import type { SessionRunner } from "@opencode/core/session/runner/index"
import type { SessionStore } from "@opencode/core/session/store"
import { Money } from "@opencode/schema/money"
import type { SessionMessage } from "@opencode/schema/session-message"
import { SessionID } from "@opencode/schema/session-id"
import { Session } from "@ren/schema/session"
import { SessionNote } from "@ren/schema/session-note"
import { Effect, Option, Predicate, RcMap, Schedule, Schema, Semaphore } from "effect"
import type { SqlClient } from "effect/sql"
import type { BrainStorage } from "../../brain-storage.js"

// oxlint-disable-next-line ren/no-comments -- OpenCode's own limit. It ends such a turn with a text that names no next step, so the brain ends it first.
const maxTries = 10

const endKey = (id: string) => `ren:stopped-turn:${id}`

const stopKey = (id: string) => `ren:stop:${id}`

// oxlint-disable-next-line ren/no-comments -- The last stop of a person in a chat. It covers the turn with the claim time `claimed`, and all that the chat had at its event `seq`: only a newer message of a person starts work again. `seq` is null when the chat was not on this disk yet, and then it covers all that the restore brings. `keepsSteers`: the messages that waited to steer that turn run after it.
const Stop = Schema.fromJsonString(
  Schema.Struct({
    claimed: Schema.NullOr(Schema.Number),
    seq: Schema.NullOr(Schema.Number),
    keepsSteers: Schema.Boolean,
  }),
)

const decodeStop = Schema.decodeUnknownOption(Stop)

const encodeStop = Schema.encodeSync(Stop)

// oxlint-disable-next-line ren/no-comments -- Whether a person stopped the turn that began at `claimed`. It needs no open harness. A turn that Ren itself ended goes on elsewhere.
export const isStoppedTurn = (
  storage: BrainStorage.Service["Service"],
  turn: { readonly id: string; readonly claimed: number },
) =>
  Effect.map(
    Effect.promise(() => storage.get(stopKey(turn.id))),
    (kept) => Option.exists(decodeStop(kept), (stop) => stop.claimed === turn.claimed),
  )

// oxlint-disable-next-line ren/no-comments -- Whether the last stop of a person in this chat is not older than its turn. It needs no open harness, so it cannot see a newer message whose turn ended.
export const hasStop = (
  storage: BrainStorage.Service["Service"],
  chat: { readonly id: string; readonly claimed: number | null },
) =>
  Effect.map(
    Effect.promise(() => storage.get(stopKey(chat.id))),
    (kept) => Option.exists(decodeStop(kept), (stop) => !chat.claimed || stop.claimed === chat.claimed),
  )

const movedKey = "ren:cut-off-by-move"

const leftKey = (id: string) => `ren:left-move:${id}`

const Moved = Schema.fromJsonString(Schema.Array(Session.ID))

type Storage = BrainStorage.Service["Service"]

const allMoved = (storage: Storage) =>
  Effect.map(
    Effect.promise(() => storage.get(movedKey)),
    Schema.decodeUnknownOption(Moved),
  )

// oxlint-disable-next-line ren/no-comments -- The chats whose turn a move cut off, stored before their turns end: Ren asks again when it lost the answer, and by then no turn runs. None: no move asked yet.
export const movedTurns = Effect.fnUntraced(function* (storage: Storage) {
  const all = yield* allMoved(storage)
  if (Option.isNone(all)) return all
  return Option.some(
    yield* Effect.filter(all.value, (id) =>
      Effect.map(
        Effect.promise(() => storage.get(leftKey(id))),
        Predicate.isUndefined,
      ),
    ),
  )
})

export const keepMovedTurns = Effect.fnUntraced(function* (storage: Storage, ids: ReadonlyArray<Session.ID>) {
  yield* Effect.forEach(ids, (id) => Effect.promise(() => storage.delete(leftKey(id))), { discard: true })
  yield* Effect.promise(() => storage.put(movedKey, Schema.encodeSync(Moved)(ids)))
})

// oxlint-disable-next-line ren/no-comments -- The brain died during a move and works again, and the turn went on here or a person stopped it. From then only what the chat does now says whether it continues elsewhere. A key of its own for each chat, because two chats can do this at once.
const leaveMove = Effect.fnUntraced(function* (storage: Storage, id: string) {
  const all = yield* allMoved(storage)
  if (Option.exists(all, (ids) => ids.some((each) => each === id)))
    yield* Effect.promise(() => storage.put(leftKey(id), "1"))
})

const stepInterrupted = { type: "aborted", message: "Step interrupted" }

const toolInterrupted = { type: "aborted", message: "Tool execution interrupted" }

const mayHaveRun = (tool: string) => {
  const call = tool === "shell" ? "command" : "call"
  return {
    type: "aborted",
    message: `Ren restarted while the ${call} ran. The ${call} may have run. Check before you run it again.`,
  }
}

const stopped = { type: "turnStopped", reason: "tooManyTries" } satisfies SessionNote.Info

const tooManyTries = { ...SessionNote.describe(stopped), note: stopped }

const errorText = (defect: unknown) => (Predicate.isError(defect) ? defect.message : String(defect))

// oxlint-disable-next-line ren/no-comments -- A question is asked again when its turn continues, and a subagent's call names the subagent that goes on.
const keptByTheTurn = new Set(["question", "subagent"])

export const unsettled = (message: SessionMessage.Info) =>
  message.type === "assistant" && !message.time.completed
    ? message.content.flatMap((part) =>
        part.type === "tool" && (part.state.status === "running" || part.state.status === "streaming") ? [part] : [],
      )
    : []

const failCall = (
  bus: Bus.Interface,
  sessionID: SessionID,
  message: SessionMessage.Assistant,
  call: ReturnType<typeof unsettled>[number],
  error: { readonly type: string; readonly message: string },
) =>
  bus.publish(SessionEvent.Tool.Failed, {
    sessionID,
    assistantMessageID: message.id,
    id: call.id,
    error,
    executed: call.executed === true,
  })

const settleMessage = (bus: Bus.Interface, sessionID: SessionID, message: SessionMessage.Assistant) =>
  Effect.forEach(unsettled(message), (call) => failCall(bus, sessionID, message, call, toolInterrupted), {
    discard: true,
  }).pipe(
    Effect.andThen(
      bus.publish(SessionEvent.Step.Failed, { sessionID, assistantMessageID: message.id, error: stepInterrupted }),
    ),
    Effect.asVoid,
  )

export interface Options {
  readonly storage: BrainStorage.Service["Service"]
  readonly archived: Effect.Effect<ReadonlySet<string>>
  // oxlint-disable-next-line ren/no-comments -- The chats that move to another hand and may not work.
  readonly held?: Effect.Effect<ReadonlySet<string>>
}

export const make = Effect.fnUntraced(function* (
  services: {
    readonly sql: SqlClient.SqlClient
    readonly bus: Bus.Interface
    readonly sessions: OpenCodeSession.Interface
  },
  options?: Options,
) {
  // oxlint-disable-next-line ren/no-comments -- A stop and the work that it could end do not overlap: without the lock, a note could look for a stop, miss it, and start its turn after the stop.
  const locks = yield* RcMap.make({ lookup: (_id: string) => Semaphore.make(1) })
  const alone = <A, E>(id: string, work: Effect.Effect<A, E>) =>
    Effect.scoped(Effect.flatMap(RcMap.get(locks, id), (lock) => lock.withPermit(work)))

  const stopOf = (id: string) =>
    options
      ? Effect.map(
          Effect.promise(() => options.storage.get(stopKey(id))),
          decodeStop,
        )
      : Effect.succeed(Option.none<typeof Stop.Type>())

  const keepStop = (id: string, stop: typeof Stop.Type) =>
    options ? Effect.promise(() => options.storage.put(stopKey(id), encodeStop(stop))) : Effect.void

  const positionOf = Effect.fnUntraced(function* (id: string) {
    const row = (yield* services.sql<{ readonly claimed: number | null; readonly seq: number | null }>`
      select s.time_suspended as claimed, e.seq from session_v2 s
      left join event_sequence e on e.aggregate_id = s.id where s.id = ${id}
    `.pipe(Effect.orDie)).at(0)
    return { claimed: row?.claimed ?? null, seq: row?.seq ?? null }
  })

  const isStopped = Effect.fnUntraced(function* (id: string) {
    const stop = yield* stopOf(id)
    if (Option.isNone(stop)) return false
    const seq = stop.value.seq
    if (Predicate.isNull(seq)) return true
    const newer = yield* services.sql`
      select 1 from session_message where session_id = ${id} and type = 'user' and seq > ${seq}
      union all select 1 from session_inbox where session_id = ${id} and type = 'user' and enqueued_seq > ${seq}
      limit 1
    `.pipe(Effect.orDie)
    return newer.length === 0
  })

  const isAnswered = (id: string, turn: string) =>
    services.sql`
      select 1 from session_message newer
      join session_message asked on asked.session_id = newer.session_id and asked.id = ${turn}
      where newer.session_id = ${id} and newer.type = 'user' and newer.seq > asked.seq limit 1
    `.pipe(
      Effect.orDie,
      Effect.map((rows) => rows.length > 0),
    )

  const claims = services.sql<{ readonly id: string; readonly claimed: number; readonly tries: number }>`
    select id, time_suspended as claimed, resume_attempts as tries from session_v2
    where time_suspended is not null
  `.pipe(Effect.orDie)

  // oxlint-disable-next-line ren/no-comments -- What still runs after a stopped turn: the messages that waited to steer it when `keepsSteers`, and each message that a person wrote after the stop at the event `seq`.
  const release = (sessionID: SessionID, options?: { readonly keepsSteers: boolean; readonly seq?: number | null }) =>
    services.sql`
      update session_v2 set time_suspended = null, resume_attempts = 0,
        doorbell = exists (
          select 1 from session_inbox where session_id = ${sessionID} and (
            (${options?.keepsSteers ? 1 : 0} and delivery = 'steer')
            or (type = 'user' and enqueued_seq > ${options?.seq ?? Number.MAX_SAFE_INTEGER})
          )
        )
      where id = ${sessionID}
    `.pipe(Effect.orDie, Effect.asVoid)

  const endOf = Effect.fnUntraced(function* (claim: { readonly id: string; readonly claimed: number }) {
    if (!options) return Option.none<{ readonly keepsSteers: boolean; readonly seq?: number | null }>()
    const stop = yield* stopOf(claim.id)
    if (Option.isSome(stop) && stop.value.claimed === claim.claimed) return stop
    const ending = yield* Effect.promise(() => options.storage.get(endKey(claim.id)))
    return ending === String(claim.claimed) ? Option.some({ keepsSteers: false }) : Option.none()
  })

  const rootOf = (sessionID: SessionID): Effect.Effect<SessionID> =>
    services.sessions.get(sessionID).pipe(
      Effect.flatMap((session) => (session.parentID ? rootOf(session.parentID) : Effect.succeed(sessionID))),
      Effect.orElseSucceed(() => sessionID),
    )

  const incomplete = (sessionID: SessionID) =>
    services.sessions.messages({ sessionID, type: "assistant", order: "desc", limit: 20 }).pipe(
      Effect.orDie,
      Effect.map((messages) =>
        messages.filter((message) => message.type === "assistant").filter((message) => !message.time.completed),
      ),
    )

  const settle = Effect.fnUntraced(function* (sessionID: SessionID) {
    yield* Effect.forEach(yield* incomplete(sessionID), (message) => settleMessage(services.bus, sessionID, message), {
      discard: true,
    })
  })

  const stop = Effect.fnUntraced(function* (sessionID: SessionID, options?: Parameters<typeof release>[1]) {
    yield* settle(sessionID)
    yield* services.bus.publish(
      SessionEvent.Execution.Interrupted,
      { sessionID, reason: "user" },
      { commit: () => release(sessionID, options) },
    )
  })

  // oxlint-disable-next-line ren/no-comments -- The recovery and a stop can both find the same cut-off turn. The first one ends it.
  const stopClaim = Effect.fnUntraced(function* (
    claim: { readonly id: string; readonly claimed: number },
    options: Parameters<typeof release>[1],
  ) {
    if ((yield* positionOf(claim.id)).claimed === claim.claimed) yield* stop(SessionID.make(claim.id), options)
  })

  // oxlint-disable-next-line ren/no-comments -- The note and the end of the turn are one write, so a brain that dies here adds no second note.
  const giveUp = Effect.fnUntraced(function* (sessionID: SessionID) {
    yield* settle(sessionID)
    yield* services.bus.publishAll([
      [
        SessionEvent.Synthetic,
        {
          sessionID,
          text: tooManyTries.text,
          description: tooManyTries.description,
          metadata: { source: SessionNote.source, note: tooManyTries.note },
        },
      ],
      [
        SessionEvent.Execution.Failed,
        { sessionID, error: { type: "aborted", message: tooManyTries.description } },
        { commit: () => release(sessionID) },
      ],
    ])
  })

  const tellCalls = Effect.fnUntraced(function* (sessionID: SessionID) {
    yield* Effect.forEach(
      yield* incomplete(sessionID),
      (message) =>
        Effect.forEach(
          unsettled(message).filter((call) => call.state.status === "running" && !keptByTheTurn.has(call.name)),
          (call) => failCall(services.bus, sessionID, message, call, mayHaveRun(call.name)),
          { discard: true },
        ),
      { discard: true },
    )
  })

  return {
    leaveMove: (id: string) => (options ? leaveMove(options.storage, id) : Effect.void),
    // oxlint-disable-next-line ren/no-comments -- Ren ends the turn that runs now, such as at a shutdown. Kept before the end, because OpenCode forgets it when the brain dies before the turn ended. It says nothing about later work, and a person's stop does.
    ending: Effect.fn("CutOffTurns.ending")(function* (id: string) {
      const claimed = (yield* positionOf(id)).claimed
      if (options && claimed) yield* Effect.promise(() => options.storage.put(endKey(id), String(claimed)))
    }),
    // oxlint-disable-next-line ren/no-comments -- A person stops the chat. The stop is kept before `interrupt` runs, for the same reason. OpenCode can answer before the turn ended: the result tells whether it did, and a command that does not end holds that back only for a short time.
    stopping: <A, E>(id: string, stopOptions: { readonly keepsSteers: boolean }, interrupt: Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        const claimed = yield* alone(
          id,
          Effect.gen(function* () {
            const position = yield* positionOf(id)
            yield* keepStop(id, { ...position, ...stopOptions })
            // oxlint-disable-next-line ren/no-comments -- A turn that an earlier process left does not run here, so nothing else ends it before the recovery. It ends before `interrupt`, because OpenCode would start the messages that waited to steer it as this same turn.
            if (position.claimed && !(yield* services.sessions.active).has(SessionID.make(id)))
              yield* stopClaim({ id, claimed: position.claimed }, { ...position, ...stopOptions })
            yield* interrupt
            return position.claimed
          }),
        )
        if (!claimed) return true
        return Option.isSome(
          yield* positionOf(id).pipe(
            Effect.repeat({ while: (now) => now.claimed === claimed, schedule: Schedule.spaced("50 millis") }),
            Effect.timeoutOption("5 seconds"),
          ),
        )
      }).pipe(Effect.withSpan("CutOffTurns.stopping")),
    // oxlint-disable-next-line ren/no-comments -- A person stops a chat that this disk does not have yet, before its restore starts.
    stoppingAbsent: (id: string) => alone(id, keepStop(id, { claimed: null, seq: null, keepsSteers: false })),
    // oxlint-disable-next-line ren/no-comments -- Work that continues a turn: it may start one only when no person stopped the chat after that turn, and no person wrote after `turn`, the message that the turn answered.
    continuing: <A, E>(id: string, turn: Option.Option<string>, work: (mayStart: boolean) => Effect.Effect<A, E>) =>
      alone(
        id,
        Effect.gen(function* () {
          if (yield* isStopped(id)) return yield* work(false)
          return yield* work(Option.isNone(turn) || !(yield* isAnswered(id, turn.value)))
        }),
      ),
    // oxlint-disable-next-line ren/no-comments -- Whether a person stopped the chat and wrote nothing since.
    isStopped,
    // oxlint-disable-next-line ren/no-comments -- Brings a chat back, or the rest of it. A stop that came first covers what comes back, so it moves to the last event of the chat. The events of a chat that was not here begin again, so a stop from an earlier copy says nothing.
    restoring: <A, E>(
      id: string,
      { isHere }: { readonly isHere: boolean },
      work: (mayStart: boolean) => Effect.Effect<A, E>,
    ) =>
      alone(
        id,
        Effect.gen(function* () {
          const isOfEarlierCopy = !isHere && Option.exists(yield* stopOf(id), (stop) => Predicate.isNotNull(stop.seq))
          if (options && isOfEarlierCopy) yield* Effect.promise(() => options.storage.delete(stopKey(id)))
          const wasStopped = yield* isStopped(id)
          const done = yield* work(!wasStopped)
          if (wasStopped) yield* keepStop(id, { claimed: null, seq: (yield* positionOf(id)).seq, keepsSteers: false })
          return done
        }),
      ),
    // oxlint-disable-next-line ren/no-comments -- The chats that a person stopped and whose turn did not end yet.
    stoppedTurns: Effect.gen(function* () {
      if (!options) return new Set<string>()
      const found = yield* Effect.filter(yield* claims, (claim) => isStoppedTurn(options.storage, claim))
      return new Set(found.map((claim) => claim.id))
    }),
    // oxlint-disable-next-line ren/no-comments -- Before OpenCode continues its cut-off turns: it continues each one, also one that a person stopped or whose chat is archived.
    prepare: Effect.gen(function* () {
      const archived = options
        ? new Set([...(yield* options.archived), ...(options.held ? yield* options.held : [])])
        : new Set<string>()
      const running = yield* services.sessions.active
      // oxlint-disable-next-line ren/no-comments -- OpenCode 2.6.7 still transfers old inbox wakes to the doorbell at restart. Silence both in an archived tree without removing its messages.
      if (archived.size > 0) {
        const waiting = yield* services.sql<{ readonly id: string }>`
          select id from session_v2 where doorbell = 1
          union select session_id from session_inbox where wake_on_restart = 1
        `.pipe(Effect.orDie)
        for (const row of waiting) {
          const id = SessionID.make(row.id)
          if (!archived.has(yield* rootOf(id))) continue
          yield* services.sql`update session_inbox set wake_on_restart = 0 where session_id = ${id} and wake_on_restart = 1`.pipe(
            Effect.orDie,
          )
          yield* services.sessions.interrupt(id)
        }
      }
      // oxlint-disable-next-line ren/no-comments -- A person stopped the chat while a message waited for its turn, and the brain died before OpenCode did it. When anything happened in the chat since, that is newer than the stop.
      const ringing = yield* services.sql<{ readonly id: string }>`
        select id from session_v2 where doorbell = 1 and time_suspended is null
      `.pipe(Effect.orDie)
      for (const row of ringing) {
        const stop = yield* stopOf(row.id)
        if (Option.isNone(stop) || stop.value.claimed || stop.value.seq !== (yield* positionOf(row.id)).seq) continue
        yield* services.sessions.interrupt(SessionID.make(row.id), { resume: stop.value.keepsSteers })
      }
      yield* Effect.forEach(
        yield* claims,
        Effect.fnUntraced(function* (claim) {
          const sessionID = SessionID.make(claim.id)
          if (running.has(sessionID)) return
          const root = yield* rootOf(sessionID)
          if (archived.has(root)) {
            yield* services.sql`
              delete from job where status = 'running' and (session_id = ${sessionID} or child_session_id = ${sessionID})
            `.pipe(Effect.orDie)
            return yield* stop(sessionID)
          }
          const end = yield* endOf(claim)
          if (Option.isSome(end)) return yield* alone(claim.id, stopClaim(claim, end.value))
          if (options) yield* leaveMove(options.storage, claim.id)
          if (claim.tries >= maxTries && root === sessionID) return yield* giveUp(sessionID)
          yield* tellCalls(sessionID)
        }),
        { discard: true },
      )
    }).pipe(Effect.withSpan("CutOffTurns.prepare")),
  }
})

// oxlint-disable-next-line ren/no-comments -- The turn waited for a person when the brain died. The agent gets nothing until the answer: the question is asked again as the same call, and its answer is the result of that call. OpenCode itself would fail the call and go on without the person.
export const askAgain =
  (services: {
    readonly activated: Effect.Effect<void>
    readonly context: SessionContext.Interface
    readonly store: SessionStore.Interface
    readonly bus: Bus.Interface
  }) =>
  (input: Parameters<SessionRunner.Interface["drain"]>[0]) =>
    Effect.gen(function* () {
      if (input.at?._tag !== "Continue") return
      const last = (yield* services.store.messages({
        sessionID: input.sessionID,
        type: "assistant",
        order: "desc",
        limit: 1,
      })).at(0)
      if (last?.type !== "assistant") return
      const calls = unsettled(last)
      const questions = calls.flatMap((call) =>
        call.name === "question" && call.state.status === "running" ? [{ id: call.id, input: call.state.input }] : [],
      )
      if (questions.length === 0) return
      yield* services.activated
      const selection = yield* services.context.select(input.sessionID)
      const event = { sessionID: input.sessionID, assistantMessageID: last.id }
      yield* Effect.forEach(
        questions,
        (question) =>
          selection.tools
            .execute({
              sessionID: input.sessionID,
              agent: selection.agent.id,
              messageID: last.id,
              call: ToolCallPart.make({ id: question.id, name: "question", input: question.input }),
            })
            .pipe(
              Effect.catchDefect((defect) => Effect.fail({ message: errorText(defect) })),
              Effect.matchEffect({
                onSuccess: (answer) => {
                  const first = answer.content.at(0)
                  return services.bus.publish(SessionEvent.Tool.Success, {
                    ...event,
                    id: question.id,
                    content: first
                      ? [first, ...answer.content.slice(1)]
                      : [{ type: "text", text: "The user gave no answer." }],
                    ...(answer.metadata && { metadata: answer.metadata }),
                    executed: false,
                  })
                },
                onFailure: (error) =>
                  services.bus.publish(SessionEvent.Tool.Failed, {
                    ...event,
                    id: question.id,
                    error: { type: "tool.execution", message: error.message },
                    executed: false,
                  }),
              }),
            ),
        { discard: true },
      ).pipe(
        Effect.onInterrupt(() =>
          input.interruption?.() === "user" ? settleMessage(services.bus, input.sessionID, last) : Effect.void,
        ),
      )
      if (calls.length === questions.length)
        yield* services.bus.publish(SessionEvent.Step.Ended, {
          ...event,
          finish: "tool-calls",
          cost: Money.USD.zero,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        })
    })
