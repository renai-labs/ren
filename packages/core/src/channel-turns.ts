export * as ChannelTurns from "./channel-turns.js"

import { Database } from "@ren/db/database"
import { Channel } from "@ren/schema/channel"
import type { Session } from "@ren/schema/session"
import type { SessionError } from "@ren/schema/session/error"
import { eq } from "drizzle-orm"
import { DateTime, Effect, Layer, Option } from "effect"
import { Brains } from "./brains.js"
import { ChannelNotice } from "./channel-notice.js"
import { ChannelProvider } from "./channel-provider.js"
import { ChannelThreads } from "./channel-threads.js"
import { DurableRunner } from "./durable-runner.js"
import { OpenCodeStore } from "./session/opencode-store.js"
import { SessionRunner } from "./session/runner.js"
import { TranscriptCodec } from "./transcript-codec.js"
import { TurnEnd } from "./turn-end.js"

const reminder = {
  description: "Reminder: reply in the thread",
  source: "channel",
  text: (provider: Channel.Provider, tool: string) =>
    `You have not answered in the ${Channel.titles[provider]} thread. Text in this chat is not sent there: answer the person with ${tool}.`,
}

const reasons: Partial<Record<SessionError.Code, Channel.FailureReason>> = {
  rate_limited: "model_busy",
  provider_down: "model_busy",
  seat_unavailable: "model_busy",
  ren_models_down: "model_busy",
  ren_unreachable: "model_busy",
  context_too_long: "context_too_long",
  out_of_credits: "out_of_credits",
  free_limit: "out_of_credits",
  subscription_limit: "provider_setup",
  provider_credits: "provider_setup",
  usage_limit: "provider_setup",
  plan_excluded: "provider_setup",
  provider_not_connected: "provider_setup",
  model_off: "provider_setup",
  auth_lost: "provider_setup",
  subscription_signed_out: "provider_setup",
  provider_blocked: "provider_setup",
  no_access: "provider_setup",
  subscription_inactive: "provider_setup",
  subscription_unsupported: "provider_setup",
  model_unavailable: "model_unavailable",
}

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const database = yield* Database.Service
    const registry = yield* ChannelProvider.Registry
    const notices = yield* ChannelNotice.Service
    const runner = yield* SessionRunner.Service
    const brains = yield* Brains.Service
    const codecs = yield* TranscriptCodec.Registry
    const session = Database.Schema.agent_session
    const reminded = new Map<Session.ID, { readonly latest: string; readonly idle: number }>()

    const isReminded = (turn: typeof TurnEnd.ChannelRun.payloadSchema.Type, latest: string) => {
      const last = reminded.get(turn.sessionId)
      return last?.latest === latest && last.idle !== turn.idle
    }

    const lastErrorCode = Effect.fnUntraced(function* (sessionId: Session.ID) {
      const last = yield* OpenCodeStore.latestReply(database.db, sessionId)
      if (Option.isNone(last)) return
      const message = (yield* codecs.get(last.value.harness).messages([last.value.row], last.value.harnessVersion)).at(
        0,
      )
      return message?.type === "assistant" ? message.error?.code : undefined
    })

    const end = Effect.fnUntraced(function* (
      payload: typeof TurnEnd.ChannelRun.payloadSchema.Type,
      found: {
        readonly outcome: string | null
        readonly createdBy: Session.Sender["userId"]
        readonly latest: string
        readonly thread: ChannelThreads.Thread
        readonly provider: ChannelProvider.Provider
      },
    ) {
      const target = ChannelThreads.targetOf(found.thread)
      const failed = found.outcome === "failed"
      yield* found.provider
        .progress(target, failed ? "failed" : "done")
        .pipe(Effect.catchCause((cause) => Effect.logWarning("A channel progress could not be sent", cause)))
      if (failed) {
        const code = yield* lastErrorCode(payload.sessionId)
        return yield* notices.notice({
          provider: found.provider.id,
          target,
          reason: (code && reasons[code]) ?? "unknown",
          sessionId: payload.sessionId,
        })
      }
      const sent = found.thread.state.lastReplyAt
      const asked = found.thread.state.lastMessageAt
      const tool = found.provider.replyTool
      if (
        tool &&
        found.outcome === "succeeded" &&
        !(sent && asked && DateTime.isGreaterThanOrEqualTo(sent, asked)) &&
        !isReminded(payload, found.latest)
      ) {
        reminded.set(payload.sessionId, { latest: found.latest, idle: payload.idle })
        yield* runner.send({
          sessionId: payload.sessionId,
          messageId: TurnEnd.reminderId("channel", payload),
          prompt: { text: reminder.text(found.provider.id, tool) },
          delivery: "queue",
          sender: { userId: found.createdBy },
          synthetic: { description: reminder.description, source: reminder.source },
        })
      }
    })

    const run = Effect.fnUntraced(function* (payload: typeof TurnEnd.ChannelRun.payloadSchema.Type) {
      const sessionId = payload.sessionId
      const row = (yield* database.db
        .select({ outcome: OpenCodeStore.state.outcome, createdBy: session.created_by })
        .from(session)
        .innerJoin(OpenCodeStore.chat, OpenCodeStore.join)
        .where(eq(session.id, sessionId))
        .pipe(Effect.orDie)).at(0)
      const latest = yield* OpenCodeStore.latestMessage(database.db, sessionId, "user")
      const current = yield* ChannelThreads.latest(database, sessionId)
      const provider = Option.flatMap(current, (found) => registry.get(found.origin))
      if (row && Option.isSome(current) && Option.isSome(provider) && Option.isSome(latest) && latest.value.fromChannel)
        yield* end(payload, {
          outcome: row.outcome,
          createdBy: row.createdBy,
          latest: latest.value.id,
          thread: current.value,
          provider: provider.value,
        })
    })

    const tellStart = Effect.fnUntraced(function* (sessionId: Session.ID, reason: "brain_waits" | "brain_failed") {
      const current = yield* ChannelThreads.latest(database, sessionId)
      const provider = Option.flatMap(current, (found) => registry.get(found.origin))
      if (Option.isNone(current) || Option.isNone(provider)) return
      const target = ChannelThreads.targetOf(current.value)
      if (reason === "brain_failed")
        yield* provider.value
          .progress(target, "failed")
          .pipe(Effect.catchCause((cause) => Effect.logWarning("A channel progress could not be sent", cause)))
      yield* notices.notice({ provider: provider.value.id, target, reason, sessionId })
    })
    yield* brains.onStartWaits((sessionId) => tellStart(sessionId, "brain_waits"))
    yield* brains.onStartRejected((sessionId) => tellStart(sessionId, "brain_failed"))

    yield* DurableRunner.register(TurnEnd.ChannelRun, (payload) =>
      DurableRunner.supervise(`channel-turn:${payload.sessionId}:${payload.idle}`, run(payload)),
    )
  }),
)
