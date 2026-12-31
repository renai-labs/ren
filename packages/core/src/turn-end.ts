export * as TurnEnd from "./turn-end.js"

import { Database } from "@ren/db/database"
import { Session } from "@ren/schema/session"
import type { Sync } from "@ren/schema/sync"
import { eq, sql } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { DurableRunner } from "./durable-runner.js"
import { OpenCodeStore } from "./session/opencode-store.js"

const turn = { sessionId: Session.ID, idle: Schema.Number }

const keyOf = (payload: { readonly sessionId: Session.ID; readonly idle: number }) =>
  `${payload.sessionId}:${payload.idle}`

export const ChannelRun = DurableRunner.make("ChannelTurn", { payload: turn, idempotencyKey: keyOf })

export const TaskRun = DurableRunner.make("TaskTurn", { payload: turn, idempotencyKey: keyOf })

// oxlint-disable-next-line ren/no-comments -- One message per turn, so a run that starts again after a crash sends the same message, and the brain takes it once.
export const reminderId = (
  about: "channel" | "task",
  payload: { readonly sessionId: Session.ID; readonly idle: number },
) => Session.MessageID.make(`msg_${about}_${payload.sessionId}_${payload.idle}`)

// oxlint-disable-next-line ren/no-comments -- Records what Ren owes for the end of a turn: the end of its channel thread and the check of its task. Call it in the transaction of the save, before the chat's row is written, so a server that stops after the save leaves the work to another one. A save that ends no turn records nothing: retention deletes old runs, and their keys would run again. Ren itself ends the turns of a lost machine; the first save after that counts.
export const record = Effect.fn("TurnEnd.record")(function* (
  transaction: Database.Transaction,
  chat: Pick<typeof Database.Schema.agent_session.$inferSelect, "id" | "parent_id" | "saved_at">,
  saved: Pick<Sync.OpenCodeSessionRow, "time_idle" | "time_suspended">,
) {
  const idle = saved.time_idle
  if (chat.parent_id || saved.time_suspended || !idle) return []
  const session = Database.Schema.agent_session
  const found = (yield* transaction
    .select({
      idle: OpenCodeStore.state.timeIdle,
      hasThread: sql<boolean>`exists (select 1 from ${Database.Schema.intake_thread} where ${Database.Schema.intake_thread.current_session_id} = ${session.id})`,
      hasTask: sql<boolean>`exists (select 1 from ${Database.Schema.task_session} where ${Database.Schema.task_session.session_id} = ${session.id})`,
    })
    .from(session)
    .leftJoin(OpenCodeStore.chat, OpenCodeStore.join)
    .where(eq(session.id, chat.id))).at(0)
  if (!found || (found.idle === idle && chat.saved_at && chat.saved_at.getTime() >= idle)) return []
  const payload = { sessionId: chat.id, idle }
  const owed = [
    ...(found.hasThread ? [DurableRunner.ensure(ChannelRun, payload)] : []),
    ...(found.hasTask ? [DurableRunner.ensure(TaskRun, payload)] : []),
  ]
  yield* Effect.all(owed, { discard: true })
  return owed
})
