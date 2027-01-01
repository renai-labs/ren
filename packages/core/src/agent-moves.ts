export * as AgentMoves from "./agent-moves.js"

import { MoveRefusedError } from "@ren/brain-api/errors"
import type { AgentMove, CallingBrain } from "@ren/brain-api/ren-api"
import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import type { Session } from "@ren/schema/session"
import { SessionHand } from "@ren/schema/session-hand"
import type { SessionMessage } from "@ren/schema/session/message"
import { and, asc, eq, gte, inArray, isNull, ne, sql, isNotNull } from "drizzle-orm"
import { Context, DateTime, Effect, Equal, Layer, Option, Schema } from "effect"
import { Checkpoints } from "./checkpoints.js"
import { SessionHands } from "./session-hands.js"
import type { SessionMoves } from "./session-moves.js"

export interface Allowed {
  readonly to: SessionHand.Choice
  readonly files: SessionHand.Files
  // oxlint-disable-next-line ren/no-comments -- The copy that moves, so the agent knows its age.
  readonly checkpoint: SessionHand.Checkpoint | null
  readonly asker: {
    readonly type: "agent"
    readonly userId: Auth.UserID
    readonly messageId: SessionMessage.ID
    readonly reason: AgentMove["reason"]
  }
  // oxlint-disable-next-line ren/no-comments -- Uses up the message, in the transaction that starts the move. It fails when a person changed the device or a switch since the check, and then the message still allows a move.
  readonly claim: SessionMoves.Claim
}

export interface Interface {
  readonly offers: (
    caller: CallingBrain["Service"],
    sessionId: Session.ID,
  ) => Effect.Effect<ReadonlyArray<SessionHand.Offer>>
  // oxlint-disable-next-line ren/no-comments -- Whether an agent may move its chat there now. Its `claim` uses up the message: it allows no second move. `sync` asks the brain to save the chat first, because Ren's copy can miss what started this turn. False: it did not answer.
  readonly check: (
    caller: CallingBrain["Service"],
    sessionId: Session.ID,
    move: AgentMove,
    sync: Effect.Effect<boolean>,
  ) => Effect.Effect<Allowed, MoveRefusedError>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/AgentMoves") {}

const chats = Database.Schema.agent_session
const hands = Database.Schema.session_hand
const devices = Database.Schema.device
const machines = Database.Schema.machine
const checkpoints = Database.Schema.session_checkpoint
const messages = Database.Schema.opencode_message
const used = Database.Schema.session_agent_move
const moves = Database.Schema.session_move

// oxlint-disable-next-line ren/no-comments -- Read in code: Postgres cannot turn every text of a message into jsonb, such as one with a zero byte or half an emoji. A message that does not fit counts as one of a program.
const decodeMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ metadata: Schema.optional(Schema.Record(Schema.String, Schema.Json)) })),
)

const programs = ["schedule", "webhook", "task", "byAgent"]

const isOfTrigger = Schema.is(Schema.Struct({ trigger: Schema.Json }))

const encodeChoice = Schema.encodeSync(SessionHand.Choice)

const decodeUser = Schema.decodeUnknownOption(Auth.UserID)

const refuse = (reason: MoveRefusedError["reason"], message: string) =>
  Effect.fail(new MoveRefusedError({ reason, message }))

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const sessionHands = yield* SessionHands.Service

    const chatOf = Effect.fnUntraced(function* (caller: CallingBrain["Service"], sessionId: Session.ID) {
      return Option.fromUndefinedOr(
        (yield* database.db
          .select({
            createdBy: chats.created_by,
            handId: hands.id,
            placement: hands.placement,
            templateId: hands.template_id,
            deviceId: hands.device_id,
            deviceName: devices.name,
            letsAgentsMove: devices.lets_agents_move,
            phase: machines.phase,
            copy: checkpoints.storage_key,
            copiedAt: checkpoints.taken_at,
            copyFailure: checkpoints.failure,
          })
          .from(chats)
          .innerJoin(hands, and(eq(hands.session_id, chats.id), eq(hands.state, "current")))
          .leftJoin(devices, eq(devices.id, hands.device_id))
          .leftJoin(machines, eq(machines.id, devices.machine_id))
          .leftJoin(checkpoints, and(eq(checkpoints.hand_id, hands.id), Checkpoints.isAllowed))
          .where(and(eq(chats.id, sessionId), eq(chats.brain_id, caller.brainId)))
          .pipe(Effect.orDie)).at(0),
      )
    })
    type Chat = Option.Option.Value<Effect.Success<ReturnType<typeof chatOf>>>

    const isCurrent = (chat: Chat, hand: SessionHand.Choice) => {
      if (hand.placement !== chat.placement) return false
      if (hand.placement === "remote") return hand.machineTemplateId === chat.templateId
      return hand.placement !== "device" || hand.deviceId === chat.deviceId
    }

    const offersOf = Effect.fnUntraced(function* (caller: CallingBrain["Service"], chat: Chat) {
      const actor = { userId: chat.createdBy, organizationId: caller.organizationId, roles: [] }
      const offers = yield* sessionHands.offers(actor, caller.spaceId)
      return offers.filter((offer) => offer.group !== "none" && !isCurrent(chat, offer.hand))
    })

    // oxlint-disable-next-line ren/no-comments -- The person who sent the message, if nothing after it comes from a program. A schedule, a webhook, a task, a trigger of a channel and an agent send in the name of a person, and a notice of Ren starts a turn of its own.
    const senderOf = Effect.fnUntraced(function* (sessionId: Session.ID, messageId: SessionMessage.ID) {
      const isOfChat = and(eq(messages.session_id, sessionId), isNull(messages.removed_at))
      const since = database.db
        .select({ seq: messages.seq })
        .from(messages)
        .where(and(isOfChat, eq(messages.id, messageId), eq(messages.type, "user")))
      const found = yield* database.db
        .select({ type: messages.type, data: messages.data })
        .from(messages)
        .where(and(isOfChat, inArray(messages.type, ["user", "synthetic"]), gte(messages.seq, since)))
        .orderBy(asc(messages.seq))
        .pipe(Effect.orDie)
      const read = found.map((message) => {
        const decoded = decodeMessage(message.data)
        const metadata = Option.getOrUndefined(decoded)?.metadata ?? {}
        const isAutomatic =
          message.type === "synthetic" ||
          Option.isNone(decoded) ||
          programs.some((name) => name in metadata) ||
          isOfTrigger(metadata.channel)
        return { userId: metadata.userID, isAutomatic }
      })
      return read.some((message) => message.isAutomatic) ? Option.none<Auth.UserID>() : decodeUser(read.at(0)?.userId)
    })

    // oxlint-disable-next-line ren/no-comments -- One write decides between two calls with the same message. A call that comes again while its move runs gets that move, and does not come here.
    const useUp = (transaction: Database.Transaction, sessionId: Session.ID, move: AgentMove) => {
      const use = { message_id: move.messageId, to_hand: encodeChoice(move.to) }
      return transaction
        .insert(used)
        .values({ session_id: sessionId, ...use })
        .onConflictDoUpdate({
          target: used.session_id,
          set: use,
          setWhere: ne(used.message_id, use.message_id),
        })
        .returning({ id: used.session_id })
        .pipe(Effect.map((rows) => rows.length > 0))
    }

    const isOffline = (chat: Chat) => chat.placement === "device" && chat.phase === "offline"

    // oxlint-disable-next-line ren/no-comments -- The first rule that the move breaks. Their order is the order in which an agent can do something about them.
    const brokenRule = (
      chat: Chat,
      target: SessionHand.Offer | undefined,
      move: AgentMove,
      turn: { readonly isAsked: boolean; readonly hasSender: boolean },
    ) => {
      const device = chat.deviceName ?? "The device of this chat"
      const rules: ReadonlyArray<{
        readonly isBroken: boolean
        readonly reason: MoveRefusedError["reason"]
        readonly message: string
      }> = [
        {
          isBroken: turn.isAsked && !turn.hasSender,
          reason: "noPerson",
          message: "No person started this turn, so you cannot move the chat. A person can use the device menu.",
        },
        {
          isBroken: !target?.isOnline,
          reason: "notInMenu",
          message: "This chat cannot move to that device now. Call list_devices for the ones that are online.",
        },
        {
          isBroken: !turn.isAsked && !isOffline(chat),
          reason: "deviceOnline",
          message: `${device} is not offline. Move the chat only if a person asks for it.`,
        },
        {
          isBroken: isOffline(chat) && !chat.copy,
          reason: "noCheckpoint",
          message: `${device} is offline, and Ren has no copy of its files, so they would stay there. The person can decide that in the device menu.`,
        },
        {
          isBroken: !turn.isAsked && move.to.placement === "device",
          reason: "toDevice",
          message: "Without a person who asks for it, a chat moves only to a cloud device.",
        },
      ]
      return rules.find((rule) => rule.isBroken)
    }

    const checkSwitches = Effect.fnUntraced(function* (
      client: Pick<Database.Transaction, "select">,
      chat: Chat,
      target: SessionHand.Offer | undefined,
    ) {
      const ids = [chat.deviceId, target?.hand.placement === "device" ? target.hand.deviceId : null].flatMap((id) =>
        id ? [id] : [],
      )
      if (ids.length === 0) return
      const off = (yield* client
        .select({ name: devices.name })
        .from(devices)
        .where(and(inArray(devices.id, ids), eq(devices.lets_agents_move, false)))
        .limit(1)
        .pipe(Effect.orDie)).at(0)
      if (off)
        return yield* refuse(
          "agentMovesOff",
          `Moves by agents are off for ${off.name}. The person can use the device menu.`,
        )
    })

    return Service.of({
      offers: Effect.fn("AgentMoves.offers")(function* (caller, sessionId) {
        const chat = yield* chatOf(caller, sessionId)
        return Option.isSome(chat) ? yield* offersOf(caller, chat.value) : []
      }),
      check: Effect.fn("AgentMoves.check")(function* (caller, sessionId, move, sync) {
        const found = yield* chatOf(caller, sessionId)
        if (Option.isNone(found)) return yield* refuse("notInMenu", "This chat has no device that can change.")
        const chat = found.value
        const target = (yield* offersOf(caller, chat)).find((offer) => Equal.equals(offer.hand, move.to))
        yield* checkSwitches(database.db, chat, target)
        const isAsked = move.reason === "asked"
        const sender = !isAsked || (yield* sync) ? yield* senderOf(sessionId, move.messageId) : Option.none()
        const broken = brokenRule(chat, target, move, { isAsked, hasSender: Option.isSome(sender) })
        if (broken) return yield* refuse(broken.reason, broken.message)
        const claim: SessionMoves.Claim = Effect.fnUntraced(function* (transaction, fromHandId) {
          if (fromHandId !== chat.handId)
            return yield* refuse("running", "The device of this chat has just changed. Call list_devices again.")
          yield* checkSwitches(transaction, chat, target)
          // oxlint-disable-next-line ren/no-comments -- The end of a failed move lets the agent go on with the same message. Without this it could start the move again for ever.
          const failed = yield* transaction
            .select({ failure: moves.failure })
            .from(moves)
            .where(
              and(
                eq(moves.session_id, sessionId),
                isNotNull(moves.failed_at),
                sql`${moves.asker} ->> 'messageId' = ${move.messageId}`,
              ),
            )
          if (failed.length > 0)
            return yield* refuse(
              "noPerson",
              `The move for this message failed: ${failed.at(0)?.failure} A person can ask again, or use the device menu.`,
            )
          if (!(yield* useUp(transaction, sessionId, move)))
            return yield* refuse(
              "noPerson",
              "This message started a move already, and that one has ended. A person can ask again, or use the device menu.",
            )
        })
        return {
          claim,
          to: move.to,
          files: isOffline(chat) ? "checkpoint" : "move",
          checkpoint: isOffline(chat)
            ? { at: chat.copiedAt && DateTime.makeUnsafe(chat.copiedAt), failure: chat.copyFailure }
            : null,
          asker: {
            type: "agent",
            userId: Option.getOrElse(sender, () => chat.createdBy),
            messageId: move.messageId,
            reason: move.reason,
          },
        }
      }),
    })
  }),
).pipe(Layer.provide(SessionHands.layer))
