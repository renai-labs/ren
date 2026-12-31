import { expect } from "bun:test"
import type { AgentMove } from "@ren/brain-api/ren-api"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { MachineTemplate } from "@ren/schema/machine-template"
import type { SessionHand } from "@ren/schema/session-hand"
import { SessionMessage } from "@ren/schema/session/message"
import { MoveRefusedError } from "@ren/brain-api/errors"
import { and, eq } from "drizzle-orm"
import { DateTime, Effect, Layer, Struct } from "effect"
import { SqlClient } from "effect/sql"
import { AgentMoves } from "../src/agent-moves.js"
import { DurableRunner } from "../src/durable-runner.js"
import { Machines } from "../src/machines.js"
import { HandChoices } from "../src/hand-choices.js"
import { SessionSync } from "../src/session-sync.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Seed } from "./lib/seed.js"
import { SyncFixture } from "./lib/sync-fixture.js"

const it = testEffect(
  Layer.mergeAll(AgentMoves.layer, SessionSync.layer).pipe(
    Layer.provideMerge(Machines.layer([Effect.map(TestProvider.make({ canColocate: true }), (made) => made.provider)])),
    Layer.provide(DurableRunner.layerMemory),
    Layer.provideMerge(Testing.layer),
  ),
)

const cloud = { placement: "colocated" } as const

const asked = SessionMessage.ID.make("msg_asked")

const saved = Effect.succeed(true)

const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const database = yield* Database.Service
  const moves = yield* AgentMoves.Service
  const owner = yield* Seed.owner()
  const ada = { organizationId: owner.organizationId, userId: owner.createdBy }
  const mac = yield* Seed.device(ada, { name: "Ada’s MacBook", spaceIds: [owner.spaceId] })
  const mini = yield* Seed.device(ada, { name: "Mac mini", spaceIds: [owner.spaceId] })
  const sessionId = yield* Seed.session(owner)
  yield* database.transaction((transaction) =>
    HandChoices.give(transaction, [sessionId], { placement: "device", deviceId: mac }),
  )
  const caller = { ...SyncFixture.caller(owner.organizationId, sessionId), spaceId: owner.spaceId }
  const sent = (id: string, seq: number, metadata: Readonly<Record<string, unknown>>) =>
    SyncFixture.message(sessionId, id, seq, { data: JSON.stringify({ text: id, metadata }) })
  const passes = { count: 10 }
  // oxlint-disable-next-line ren/no-comments -- The chat has exactly these messages afterwards. A save only adds, and one with an older number is refused.
  const sync = Effect.fnUntraced(function* (messages: ReadonlyArray<ReturnType<typeof sent>>) {
    yield* sql`delete from opencode_message where session_id = ${sessionId}`
    passes.count += 1
    yield* SyncFixture.pass(caller, SyncFixture.session(sessionId), passes.count, messages)
  })
  const fromAda = sent(asked, 1, { userID: owner.createdBy })
  const move = (
    to: SessionHand.Choice,
    reason: AgentMove["reason"],
    options: { readonly messageId?: SessionMessage.ID; readonly sync?: Effect.Effect<boolean> } = {},
  ) =>
    Effect.gen(function* () {
      const input = { to, reason, messageId: options.messageId ?? asked }
      const { claim, ...allowed } = yield* moves.check(caller, sessionId, input, options.sync ?? saved)
      yield* claims(claim)
      return allowed
    })
  // oxlint-disable-next-line ren/no-comments -- As the start of the move does it: with the hand that the chat has by then.
  const claims = (claim: AgentMoves.Allowed["claim"]) =>
    database
      .transaction((transaction) =>
        Effect.gen(function* () {
          const hands = Database.Schema.session_hand
          const current = and(eq(hands.session_id, sessionId), eq(hands.state, "current"))
          const hand = (yield* transaction.select({ id: hands.id }).from(hands).where(current)).at(0)
          if (hand) yield* claim(transaction, hand.id)
        }),
      )
      .pipe(Effect.catchIf((error) => !(error instanceof MoveRefusedError), Effect.die))
  const refused = (...input: Parameters<typeof move>) =>
    Effect.map(Effect.flip(move(...input)), (error) => error.reason)
  const goOffline = sql`update machine set phase = 'offline', offline_since = now()
    where id = (select machine_id from device where id = ${mac})`
  const copy = sql`insert into session_checkpoint (session_id, hand_id, storage_key)
    select session_id, id, 'checkpoints/a' from session_hand where session_id = ${sessionId}`
  const onDevice = (deviceId: typeof mac) => ({ placement: "device", deviceId }) as const
  return {
    sql,
    moves,
    owner,
    caller,
    sessionId,
    mac,
    mini,
    sent,
    sync,
    fromAda,
    move,
    claims,
    refused,
    goOffline,
    copy,
    onDevice,
  }
})

it.live("an agent that a person asked moves the chat to a device of the menu, also to a computer", () =>
  Effect.gen(function* () {
    const chat = yield* setup
    yield* chat.sync([chat.fromAda])
    expect(yield* chat.move(chat.onDevice(chat.mini), "asked")).toEqual({
      to: chat.onDevice(chat.mini),
      files: "move",
      checkpoint: null,
      asker: { type: "agent", userId: chat.owner.createdBy, messageId: asked, reason: "asked" },
    })
    expect((yield* chat.moves.offers(chat.caller, chat.sessionId)).map((offer) => offer.name)).toEqual([
      "Space device",
      "Mac mini",
    ])
    expect(yield* chat.refused(chat.onDevice(chat.mac), "asked")).toBe("notInMenu")
    expect(yield* chat.refused({ placement: "remote", machineTemplateId: MachineTemplate.ID.create() }, "asked")).toBe(
      "notInMenu",
    )
    const stranger = { ...chat.caller, brainId: Brain.ID.create() }
    expect(yield* chat.moves.offers(stranger, chat.sessionId)).toEqual([])
  }),
)

it.live("while the owner's switch is off, no agent moves a chat from or to the device, for any reason", () =>
  Effect.gen(function* () {
    const chat = yield* setup
    yield* chat.sync([chat.fromAda])
    yield* chat.sql`update device set lets_agents_move = false where id = ${chat.mini}`
    expect(yield* chat.refused(chat.onDevice(chat.mini), "asked")).toBe("agentMovesOff")
    yield* chat.sql`update device set lets_agents_move = id <> ${chat.mac}`
    expect(yield* chat.refused(cloud, "asked")).toBe("agentMovesOff")
    yield* chat.goOffline
    yield* chat.copy
    expect(yield* chat.refused(cloud, "offline")).toBe("agentMovesOff")
    yield* chat.sql`update device set lets_agents_move = true`
    expect(yield* chat.move(cloud, "offline")).toMatchObject({ files: "checkpoint" })
  }),
)

it.live(
  "a turn that a schedule, a webhook, a task, a trigger or another agent started moves no chat, also after a person's message",
  () =>
    Effect.gen(function* () {
      const chat = yield* setup
      const automatic = [
        { schedule: { name: "Nightly" } },
        { webhook: { name: "Deploys" } },
        { task: { id: "tsk_1" } },
        { channel: { provider: "slack", trigger: "New message" } },
        { byAgent: true },
      ]
      yield* Effect.forEach(automatic, (origin) =>
        Effect.gen(function* () {
          yield* chat.sync([chat.fromAda, chat.sent("msg_later", 2, { userID: chat.owner.createdBy, ...origin })])
          expect(yield* chat.refused(cloud, "asked")).toBe("noPerson")
        }),
      )
      yield* chat.sync([
        chat.sent(asked, 1, { userID: chat.owner.createdBy, channel: { provider: "slack", sender: "Ada" } }),
      ])
      expect(yield* chat.move(cloud, "asked")).toMatchObject({ files: "move" })
    }),
)

it.live("a notice of Ren after the person's message starts a turn that no person started", () =>
  Effect.gen(function* () {
    const chat = yield* setup
    yield* chat.sync([
      chat.fromAda,
      SyncFixture.message(chat.sessionId, "msg_notice", 2, {
        type: "synthetic",
        data: JSON.stringify({ text: "The deployment finished", metadata: { source: "artifact" } }),
      }),
    ])
    expect(yield* chat.refused(cloud, "asked")).toBe("noPerson")
  }),
)

it.live(
  "one message of a person allows one move, which a lost answer can ask for again, also for two calls at the same time",
  () =>
    Effect.gen(function* () {
      const chat = yield* setup
      yield* chat.sync([chat.fromAda])
      const both = yield* Effect.all(
        [Effect.result(chat.move(cloud, "asked")), Effect.result(chat.move(chat.onDevice(chat.mini), "asked"))],
        { concurrency: 2 },
      )
      expect(both.map((each) => each._tag).toSorted()).toEqual(["Failure", "Success"])
      const isCloud = both[0]._tag === "Success"
      const used = isCloud ? cloud : chat.onDevice(chat.mini)
      expect(yield* chat.move(used, "asked")).toMatchObject({ to: used })
      expect(yield* chat.refused(isCloud ? chat.onDevice(chat.mini) : cloud, "asked")).toBe("noPerson")
      const again = SessionMessage.ID.make("msg_again")
      yield* chat.sync([chat.fromAda, chat.sent(again, 2, { userID: chat.owner.createdBy })])
      expect(yield* chat.move(cloud, "asked", { messageId: again })).toMatchObject({ files: "move" })
    }),
)

it.live("a message with a zero byte or half an emoji asks for a move as every other one", () =>
  Effect.gen(function* () {
    const chat = yield* setup
    yield* Effect.forEach(["\\u0000", "\\ud83d"], (broken) =>
      Effect.gen(function* () {
        const { data } = chat.fromAda
        yield* chat.sync([Struct.assign(chat.fromAda, { data: data.replace('"text":"', `"text":"${broken}`) })])
        expect(yield* chat.move(cloud, "asked")).toMatchObject({ asker: { userId: chat.owner.createdBy } })
      }),
    )
  }),
)

it.live(
  "a switch or a device that a person changes after the check stops the move, and the message still allows one",
  () =>
    Effect.gen(function* () {
      const chat = yield* setup
      yield* chat.sync([chat.fromAda])
      const input = { to: chat.onDevice(chat.mini), reason: "asked", messageId: asked } as const
      const checked = chat.moves.check(chat.caller, chat.sessionId, input, saved)
      const claim = (yield* checked).claim
      yield* chat.sql`update device set lets_agents_move = false where id = ${chat.mini}`
      expect(yield* Effect.flip(chat.claims(claim))).toMatchObject({ reason: "agentMovesOff" })
      yield* chat.sql`update device set lets_agents_move = true`
      yield* chat.sql`update session_hand set id = 'shd_other' where session_id = ${chat.sessionId}`
      expect(yield* Effect.flip(chat.claims(claim))).toMatchObject({ reason: "running" })
      expect(yield* chat.move(cloud, "asked")).toMatchObject({ to: cloud })
    }),
)

it.live("a message whose move failed starts no second one", () =>
  Effect.gen(function* () {
    const chat = yield* setup
    yield* chat.sync([chat.fromAda])
    const allowed = yield* chat.move(cloud, "asked")
    yield* chat.sql`insert into session_move (id, session_id, from_hand_id, to_hand, files, asker, step, failure, failed_at)
      select 'smv_failed', session_id, id, ${JSON.stringify(allowed.to)}::jsonb, 'move', ${JSON.stringify(allowed.asker)}::jsonb,
        'prepare', 'Node 24 went offline.', now() from session_hand where session_id = ${chat.sessionId}`
    expect(yield* Effect.flip(chat.move(cloud, "asked"))).toMatchObject({
      reason: "noPerson",
      message: expect.stringContaining("Node 24 went offline."),
    })
  }),
)

it.live("Ren saves the chat before it reads who started the turn, and refuses when it cannot", () =>
  Effect.gen(function* () {
    const chat = yield* setup
    expect(yield* chat.refused(cloud, "asked")).toBe("noPerson")
    const context = yield* Effect.context<SessionSync.Service>()
    const saving = (messages: Parameters<typeof chat.sync>[0]) =>
      chat.sync(messages).pipe(Effect.orDie, Effect.provide(context), Effect.as(true))
    yield* chat.sync([chat.fromAda])
    const newer = chat.sent("msg_nightly", 2, { userID: chat.owner.createdBy, schedule: { name: "Nightly" } })
    expect(yield* chat.refused(cloud, "asked", { sync: saving([chat.fromAda, newer]) })).toBe("noPerson")
    yield* chat.sync([chat.fromAda])
    expect(yield* chat.refused(cloud, "asked", { sync: Effect.succeed(false) })).toBe("noPerson")
    expect(yield* chat.move(cloud, "asked", { sync: saving([chat.fromAda]) })).toMatchObject({ files: "move" })
  }),
)

it.live(
  "a copy is of no use to an agent when the owner turned copies off, removed the device or took the space away",
  () =>
    Effect.gen(function* () {
      const chat = yield* setup
      yield* chat.goOffline
      yield* chat.copy
      const undo = [
        [chat.sql`update device set keeps_checkpoints = false`, chat.sql`update device set keeps_checkpoints = true`],
        [chat.sql`update device set removed_at = now()`, chat.sql`update device set removed_at = null`],
        [chat.sql`delete from device_space where device_id = ${chat.mac}`, Effect.void],
      ] as const
      yield* Effect.forEach(undo, (each) =>
        Effect.gen(function* () {
          yield* each[0]
          expect(yield* chat.refused(cloud, "offline")).toBe("noCheckpoint")
          yield* each[1]
        }),
      )
    }),
)

it.live("without a person, a chat leaves only an offline device, with a copy of its files, to a cloud device", () =>
  Effect.gen(function* () {
    const chat = yield* setup
    yield* chat.sync([chat.fromAda])
    expect(yield* chat.refused(cloud, "offline")).toBe("deviceOnline")
    yield* chat.goOffline
    expect([yield* chat.refused(cloud, "offline"), yield* chat.refused(cloud, "asked")]).toEqual([
      "noCheckpoint",
      "noCheckpoint",
    ])
    yield* chat.copy
    expect(yield* chat.refused(chat.onDevice(chat.mini), "offline")).toBe("toDevice")
    yield* chat.sql`update session_checkpoint set taken_at = '2026-12-29T22:10:00Z', failure = 'too large'`
    expect(yield* chat.move(chat.onDevice(chat.mini), "asked")).toMatchObject({
      files: "checkpoint",
      checkpoint: { at: DateTime.makeUnsafe("2026-12-29T22:10:00Z"), failure: "too large" },
    })
    expect(yield* chat.move(cloud, "offline", { messageId: SessionMessage.ID.make("msg_later") })).toMatchObject({
      files: "checkpoint",
      asker: { reason: "offline" },
    })
  }),
)
