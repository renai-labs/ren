export * as CutOffTurns from "./cut-off-turns.js"

import { ToolCallPart } from "@opencode/ai/effect"
import type { Bus } from "@opencode/core/bus"
import { CodeModeAgents } from "@opencode/core/codemode/agents"
import type { Job } from "@opencode/core/job"
import type { Session } from "@opencode/core/session"
import type { SessionContext } from "@opencode/core/session/context"
import { SessionEvent } from "@opencode/core/session/event"
import type { SessionRunner } from "@opencode/core/session/runner/index"
import type { SessionStore } from "@opencode/core/session/store"
import { Money } from "@opencode/schema/money"
import type { SessionMessage } from "@opencode/schema/session-message"
import { SessionID } from "@opencode/schema/session-id"
import { SessionNote } from "@ren/schema/session-note"
import { Clock, Effect, Fiber, Option, Predicate, RcMap, Schedule, Schema, Semaphore } from "effect"
import type { SqlClient } from "effect/sql"
import type { BrainStorage } from "../../brain-storage.js"

const maxTries = 10

const endKey = (id: string) => `ren:stopped-turn:${id}`

const stopKey = (id: string) => `ren:stop:${id}`

const Stop = Schema.fromJsonString(
  Schema.Struct({
    claimed: Schema.NullOr(Schema.Number),
    seq: Schema.NullOr(Schema.Number),
    keepsSteers: Schema.Boolean,
    at: Schema.optionalKey(Schema.Number),
  }),
)

const decodeStop = Schema.decodeUnknownOption(Stop)

const encodeStop = Schema.encodeSync(Stop)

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
}

export const make = Effect.fnUntraced(function* (
  services: {
    readonly sql: SqlClient.SqlClient
    readonly bus: Bus.Interface
    readonly sessions: Session.Interface
    readonly jobs: Job.Interface
  },
  options?: Options,
) {
  const scope = yield* Effect.scope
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

  const keepStop = Effect.fnUntraced(function* (id: string, stop: Omit<typeof Stop.Type, "at">) {
    const at = yield* Clock.currentTimeMillis
    if (options) yield* Effect.promise(() => options.storage.put(stopKey(id), encodeStop({ ...stop, at })))
  })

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

  const rootOf = (sessionID: SessionID): Effect.Effect<SessionID> =>
    services.sessions.get(sessionID).pipe(
      Effect.flatMap((session) => (session.parentID ? rootOf(session.parentID) : Effect.succeed(sessionID))),
      Effect.orElseSucceed(() => sessionID),
    )

  const stoppedAbove = (sessionID: SessionID): Effect.Effect<number> =>
    services.sessions.get(sessionID).pipe(
      Effect.flatMap((session) => {
        const parentID = session.parentID
        if (!parentID) return Effect.succeed(0)
        return Effect.zipWith(stopOf(parentID), stoppedAbove(parentID), (stop, above) =>
          Math.max(above, Option.getOrUndefined(stop)?.at ?? 0),
        )
      }),
      Effect.orElseSucceed(() => 0),
    )

  const endOf = Effect.fnUntraced(function* (claim: { readonly id: string; readonly claimed: number }) {
    if (!options) return Option.none<{ readonly keepsSteers: boolean; readonly seq?: number | null }>()
    const stop = yield* stopOf(claim.id)
    if (Option.isSome(stop) && stop.value.claimed === claim.claimed) return stop
    const ending = yield* Effect.promise(() => options.storage.get(endKey(claim.id)))
    if (ending === String(claim.claimed)) return Option.some({ keepsSteers: false })
    const stoppedAt = yield* stoppedAbove(SessionID.make(claim.id))
    if (claim.claimed > stoppedAt) return Option.none()
    const waited = yield* services.sql<{ readonly seq: number }>`
      select enqueued_seq as seq from session_inbox where session_id = ${claim.id} and time_created <= ${stoppedAt}
    `.pipe(Effect.orDie)
    return Option.some({ keepsSteers: false, seq: Math.max(0, ...waited.map((row) => row.seq)) })
  })

  const stopSubagents = (parentID: SessionID): Effect.Effect<void> =>
    services.sessions.list({ parentID, limit: 1000 }).pipe(
      Effect.orDie,
      Effect.flatMap((children) =>
        Effect.forEach(
          children.data,
          (child) =>
            Effect.acquireUseRelease(
              Effect.sync(() => CodeModeAgents.markStopping(child.id)),
              () =>
                services.jobs
                  .cancelSession(child.id, { quiet: true })
                  .pipe(
                    Effect.andThen(services.sessions.interrupt(child.id)),
                    Effect.andThen(stopSubagents(child.id)),
                    Effect.andThen(services.sessions.wait(child.id).pipe(Effect.ignore)),
                  ),
              () => Effect.sync(() => CodeModeAgents.unmarkStopping(child.id)),
            ),
          { concurrency: "unbounded", discard: true },
        ),
      ),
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

  const stopClaim = Effect.fnUntraced(function* (
    claim: { readonly id: string; readonly claimed: number },
    options: Parameters<typeof release>[1],
  ) {
    if ((yield* positionOf(claim.id)).claimed === claim.claimed) yield* stop(SessionID.make(claim.id), options)
  })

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
    ending: Effect.fn("CutOffTurns.ending")(function* (id: string) {
      const claimed = (yield* positionOf(id)).claimed
      if (options && claimed) yield* Effect.promise(() => options.storage.put(endKey(id), String(claimed)))
    }),
    stopping: <A, E>(
      id: string,
      input: { readonly keepsSteers: boolean },
      interrupt: (options: { readonly resume: boolean }) => Effect.Effect<A, E>,
    ) =>
      Effect.gen(function* () {
        const turn = yield* alone(
          id,
          Effect.gen(function* () {
            const position = yield* positionOf(id)
            const steers = yield* services.sql`
              select 1 from session_inbox where session_id = ${id} and delivery = 'steer' and type <> 'synthetic' limit 1
            `.pipe(Effect.orDie)
            const stopOptions = { keepsSteers: input.keepsSteers && steers.length > 0 }
            yield* keepStop(id, { ...position, ...stopOptions })
            if (position.claimed && !(yield* services.sessions.active).has(SessionID.make(id)))
              yield* stopClaim({ id, claimed: position.claimed }, { ...position, ...stopOptions })
            yield* interrupt({ resume: stopOptions.keepsSteers })
            const subagents = yield* stopSubagents(SessionID.make(id)).pipe(
              Effect.withErrorReporting,
              Effect.forkIn(scope, { startImmediately: true }),
            )
            return { claimed: position.claimed, subagents }
          }),
        )
        return Option.isSome(
          yield* positionOf(id).pipe(
            Effect.repeat({
              while: (now) => Predicate.isNotNull(now.claimed) && now.claimed === turn.claimed,
              schedule: Schedule.spaced("50 millis"),
            }),
            Effect.andThen(Fiber.join(turn.subagents)),
            Effect.timeoutOption("5 seconds"),
          ),
        )
      }).pipe(Effect.withSpan("CutOffTurns.stopping")),
    stoppingAbsent: (id: string) => alone(id, keepStop(id, { claimed: null, seq: null, keepsSteers: false })),
    continuing: <A, E>(id: string, turn: Option.Option<string>, work: (mayStart: boolean) => Effect.Effect<A, E>) =>
      alone(
        id,
        Effect.gen(function* () {
          if (yield* isStopped(id)) return yield* work(false)
          return yield* work(Option.isNone(turn) || !(yield* isAnswered(id, turn.value)))
        }),
      ),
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
    prepare: Effect.gen(function* () {
      const archived = options ? yield* options.archived : new Set<string>()
      const running = yield* services.sessions.active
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
      const ringing = yield* services.sql<{ readonly id: string; readonly latest: number }>`
        select id, coalesce((select max(time_created) from session_inbox where session_id = session_v2.id), 0) as latest
        from session_v2 where doorbell = 1 and time_suspended is null
      `.pipe(Effect.orDie)
      for (const row of ringing) {
        if (row.latest < (yield* stoppedAbove(SessionID.make(row.id)))) {
          yield* services.sessions.interrupt(SessionID.make(row.id))
          continue
        }
        const stop = yield* stopOf(row.id)
        if (Option.isNone(stop) || stop.value.claimed || stop.value.seq !== (yield* positionOf(row.id)).seq) continue
        yield* services.sessions.interrupt(SessionID.make(row.id), { resume: stop.value.keepsSteers })
      }
      const jobs = yield* services.sql<{ readonly id: string; readonly owner: string; readonly started: number }>`
        select notification_id as id, coalesce(child_session_id, session_id) as owner, time_created as started from job
      `.pipe(Effect.orDie)
      for (const job of jobs)
        if (job.started <= (yield* stoppedAbove(SessionID.make(job.owner))))
          yield* services.sql`delete from job where notification_id = ${job.id}`.pipe(Effect.orDie)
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
          if (claim.tries >= maxTries && root === sessionID) return yield* giveUp(sessionID)
          yield* tellCalls(sessionID)
        }),
        { discard: true },
      )
    }).pipe(Effect.withSpan("CutOffTurns.prepare")),
  }
})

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
