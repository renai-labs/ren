export * as OpenCodeUndone from "./undone.js"

import type { RelativePath } from "@opencode/core/schema"
import type { Session } from "@opencode/core/session"
import type { Snapshot } from "@opencode/core/snapshot"
import { SessionID } from "@opencode/schema/session-id"
import type { SessionMessage } from "@opencode/schema/session-message"
import type { Revert } from "@opencode/schema/session-revert"
import { DateTime, Effect, Option, Order, Schema } from "effect"

const Call = Schema.Struct({ sessionID: SessionID })

const callOf = Schema.decodeUnknownOption(Call)

const assistants = (messages: ReadonlyArray<SessionMessage.Info>) =>
  messages.filter((message) => message.type === "assistant")

const byTime = Order.mapInput(DateTime.Order, (step: SessionMessage.Assistant) => step.time.created)

// oxlint-disable-next-line ren/no-comments -- The subagents that these steps of a chat started or told more, with all that the subagents did since, also through their own subagents.
const withSubagents = (
  sessions: Session.Interface,
  sessionID: SessionID,
  steps: ReadonlyArray<SessionMessage.Assistant>,
): Effect.Effect<Undone> =>
  Effect.gen(function* () {
    const first = steps.at(0)
    if (!first) return { subagents: [], steps }
    const isSince = (each: { readonly time: { readonly created: DateTime.Utc } }) =>
      DateTime.isGreaterThanOrEqualTo(each.time.created, first.time.created)
    const called = steps.flatMap((step) =>
      step.content.flatMap((part) =>
        part.type === "tool" && part.name === "subagent" && part.state.status !== "streaming"
          ? Option.toArray(callOf(part.state.metadata)).map((call) => call.sessionID)
          : [],
      ),
    )
    const made = (yield* sessions.list({ parentID: sessionID, limit: Number.MAX_SAFE_INTEGER }).pipe(Effect.orDie)).data
      .filter(isSince)
      .map((child) => child.id)
    const subagents = [...new Set([...called, ...made])]
    const below = yield* Effect.forEach(subagents, (id) =>
      sessions.messages({ sessionID: id, type: "assistant", order: "asc" }).pipe(
        Effect.catchTag("Session.NotFoundError", () => Effect.succeed([])),
        Effect.orDie,
        Effect.flatMap((messages) => withSubagents(sessions, id, assistants(messages).filter(isSince))),
      ),
    )
    return {
      subagents: [...subagents, ...below.flatMap((each) => each.subagents)],
      steps: [...steps, ...below.flatMap((each) => each.steps)],
    }
  })

export interface Undone {
  readonly subagents: ReadonlyArray<SessionID>
  readonly steps: ReadonlyArray<SessionMessage.Assistant>
}

// oxlint-disable-next-line ren/no-comments -- What an undo back to this message takes back. OpenCode itself takes only the steps of the chat.
export const since = (sessions: Session.Interface, sessionID: SessionID, messageID: SessionMessage.ID) =>
  sessions.messages({ sessionID, order: "asc" }).pipe(
    Effect.flatMap((messages) => {
      const at = messages.findIndex((message) => message.id === messageID)
      return withSubagents(sessions, sessionID, at < 0 ? [] : assistants(messages.slice(at)))
    }),
  )

// oxlint-disable-next-line ren/no-comments -- The files of a staged undo that a redo cannot bring back.
export const lostFiles = (revert: Revert | undefined) =>
  revert && !revert.snapshot ? (revert.files ?? []).filter((diff) => diff.patch !== "") : []

// oxlint-disable-next-line ren/no-comments -- Each file as it was before the first of these steps that changed it.
export const filesBefore = (steps: Undone["steps"]): ReadonlyMap<RelativePath, Snapshot.ID> =>
  new Map(
    steps
      .toSorted(byTime)
      .toReversed()
      .flatMap((step) => {
        const start = step.snapshot?.start
        return start ? (step.snapshot.files ?? []).map((file) => [file, start] as const) : []
      }),
  )
