export * as CutOffTurns from "./cut-off-turns.js"

import { ToolCallPart } from "@opencode/ai/effect"
import type { Bus } from "@opencode/core/bus"
import type { Session } from "@opencode/core/session"
import type { SessionContext } from "@opencode/core/session/context"
import { SessionEvent } from "@opencode/core/session/event"
import type { SessionRunner } from "@opencode/core/session/runner/index"
import type { SessionStore } from "@opencode/core/session/store"
import { Money } from "@opencode/schema/money"
import type { SessionMessage } from "@opencode/schema/session-message"
import { SessionID } from "@opencode/schema/session-id"
import { SessionNote } from "@ren/schema/session-note"
import { Effect, Predicate } from "effect"
import type { SqlClient } from "effect/sql"
import type { BrainStorage } from "../../brain-storage.js"

// oxlint-disable-next-line ren/no-comments -- OpenCode's own limit. It ends such a turn with a text that names no next step, so the brain ends it first.
const maxTries = 10

const stopKey = (id: string) => `ren:stopped-turn:${id}`

const stepInterrupted = { type: "aborted", message: "Step interrupted" }

const toolInterrupted = { type: "aborted", message: "Tool execution interrupted" }

const mayHaveRun = (tool: string) => {
  const call = tool === "shell" ? "command" : "call"
  return {
    type: "aborted",
    message: `Ren restarted while the ${call} ran. The ${call} may have run. Check before you run it again.`,
  }
}

const tooManyTries = {
  text: "Your turn was interrupted too many times, so Ren stopped it. Commands may have run. Check what is there before you continue.",
  description: "This turn was interrupted too many times. Ren stopped it.",
  note: { type: "turnStopped", reason: "tooManyTries" } satisfies SessionNote.Info,
}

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
}

export const make = (
  services: {
    readonly sql: SqlClient.SqlClient
    readonly bus: Bus.Interface
    readonly sessions: Session.Interface
  },
  options?: Options,
) => {
  const claims = services.sql<{ readonly id: string; readonly claimed: number; readonly tries: number }>`
    select id, time_suspended as claimed, resume_attempts as tries from session_v2
    where time_suspended is not null
  `.pipe(Effect.orDie)

  const release = (sessionID: SessionID) =>
    services.sql`
      update session_v2 set time_suspended = null, resume_attempts = 0, doorbell = 0 where id = ${sessionID}
    `.pipe(Effect.orDie, Effect.asVoid)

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

  const stop = Effect.fnUntraced(function* (sessionID: SessionID) {
    yield* settle(sessionID)
    yield* services.bus.publish(
      SessionEvent.Execution.Interrupted,
      { sessionID, reason: "user" },
      { commit: () => release(sessionID) },
    )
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
    // oxlint-disable-next-line ren/no-comments -- Kept before the stop, because OpenCode forgets a stop when the brain dies before the turn ended.
    stopping: Effect.fn("CutOffTurns.stopping")(function* (id: string) {
      if (!options) return
      const claimed = (yield* services.sql<{
        readonly time_suspended: number | null
      }>`select time_suspended from session_v2 where id = ${id}`.pipe(Effect.orDie)).at(0)?.time_suspended
      if (claimed) yield* Effect.promise(() => options.storage.put(stopKey(id), String(claimed)))
    }),
    // oxlint-disable-next-line ren/no-comments -- Before OpenCode continues its cut-off turns: it continues each one, also one that a person stopped or whose chat is archived.
    prepare: Effect.gen(function* () {
      const archived = options ? yield* options.archived : new Set<string>()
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
          if (
            options &&
            (yield* Effect.promise(() => options.storage.get(stopKey(claim.id)))) === String(claim.claimed)
          )
            return yield* stop(sessionID)
          if (claim.tries >= maxTries && root === sessionID) return yield* giveUp(sessionID)
          yield* tellCalls(sessionID)
        }),
        { discard: true },
      )
    }).pipe(Effect.withSpan("CutOffTurns.prepare")),
  }
}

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
