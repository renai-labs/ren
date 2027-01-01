import { describe, expect } from "bun:test"
import { Seed, testEffect } from "@ren/core/testing"
import { Database } from "@ren/db/database"
import { Brain } from "@ren/schema/brain"
import type { Machine } from "@ren/schema/machine"
import type { MachineTemplate } from "@ren/schema/machine-template"
import { SessionHand } from "@ren/schema/session-hand"
import type { Session } from "@ren/schema/session"
import { eq } from "drizzle-orm"
import { DateTime, Effect, Schema } from "effect"
import { ApiFixture } from "./lib/api-fixture.js"

const it = testEffect(ApiFixture.layer)

const minute = 60_000

const remoteChat = Effect.fnUntraced(function* () {
  const owner = yield* ApiFixture.owner()
  const id = yield* Seed.session(owner)
  const template = yield* Seed.machineTemplate(owner.organizationId, { provider: "docker" })
  const database = yield* Database.Service
  yield* database.db
    .update(Database.Schema.brain)
    .set({ hand: { placement: "remote", version: Seed.version(template) } })
    .where(eq(Database.Schema.brain.id, Brain.ofSession(id)))
  return { owner, id, template }
})

const take = Effect.fnUntraced(function* (
  chat: { readonly id: Session.ID; readonly template: MachineTemplate.ID },
  machineId: Machine.ID,
  reservedUntil: Date,
) {
  const database = yield* Database.Service
  yield* Seed.bind({ sessionId: chat.id }, chat.template)
  yield* database.db
    .update(Database.Schema.session_hand)
    .set({ machine_id: machineId, reserved_until: reservedUntil })
    .where(eq(Database.Schema.session_hand.session_id, chat.id))
})

describe("chat.state", () => {
  it.live("tells each state of a chat's device from Ren's rows, without the provider's text, and wakes nothing", () =>
    Effect.gen(function* () {
      const chat = yield* remoteChat()
      const database = yield* Database.Service
      const table = Database.Schema.machine
      const state = Effect.gen(function* () {
        const response = yield* chat.owner.request("GET", `/sessions/${chat.id}/state`)
        expect(response.status).toBe(200)
        return yield* Effect.promise(() => response.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.toCodecJson(SessionHand.Info))),
        )
      })
      expect(yield* state).toEqual({
        hand: { placement: "remote", machineTemplateId: chat.template },
        name: "Sandbox",
        folder: null,
        state: { status: "asleep" },
        move: null,
        failedMove: null,
        checkpoint: null,
      })
      const later = new Date(Date.now() + 10 * minute)
      const machineId = yield* Seed.hand(chat.owner.spaceId, chat.template)
      yield* take(chat, machineId, later)
      const seen = Effect.fnUntraced(function* (values: Partial<typeof table.$inferInsert>) {
        yield* database.db.update(table).set(values).where(eq(table.id, machineId))
        const row = (yield* database.db.select().from(table).where(eq(table.id, machineId))).at(0)
        const answer = yield* state
        expect((yield* database.db.select().from(table).where(eq(table.id, machineId))).at(0)).toEqual(row)
        return { row, state: answer.state }
      })
      expect((yield* seen({ phase: "creating", last_active_at: new Date(0) })).state).toEqual({ status: "asleep" })
      for (const busy of [{ phase: "updating" }, { phase: "creating", failures: 1 }] as const)
        expect((yield* seen({ ...busy, last_active_at: new Date(0) })).state.status).toBe("starting")
      const starting = yield* seen({ phase: "booting", failures: 0, last_active_at: new Date() })
      expect(starting.state).toEqual({ status: "starting", since: DateTime.makeUnsafe(starting.row?.phase_since ?? 0) })
      expect((yield* seen({ phase: "capacity", retry_at: later })).state).toEqual({
        status: "capacity",
        retryAt: DateTime.makeUnsafe(later),
      })
      expect(
        (yield* seen({ phase: "failed", failures: 3, failure: "https://example.invalid?key=private", retry_at: later }))
          .state,
      ).toEqual({ status: "failed", reason: "it failed 3 times in a row", retryAt: DateTime.makeUnsafe(later) })
      expect((yield* seen({ phase: "ready", keep_alive_until: later })).state).toEqual({ status: "ready" })
      expect((yield* seen({ phase: "ready", keep_alive_until: new Date(0) })).state).toEqual({ status: "asleep" })
      yield* database.db.update(Database.Schema.machine_template).set({ archived_at: new Date() })
      // oxlint-disable-next-line ren/no-comments -- The chat gets the default of its space. The brains of this test have no machine, so that is no device.
      expect(yield* state).toMatchObject({
        replacedName: "Sandbox",
        hand: { placement: "none" },
        state: { status: "ready" },
      })
    }),
  )

  it.live(
    "Retry starts only a failed device: one that waits for capacity starts by itself at its time, and a person outside the space sees neither",
    () =>
      Effect.gen(function* () {
        const chat = yield* remoteChat()
        const database = yield* Database.Service
        const table = Database.Schema.machine
        const machineId = yield* Seed.hand(chat.owner.spaceId, chat.template)
        yield* take(chat, machineId, new Date(Date.now() + 10 * minute))
        const retried = Effect.fnUntraced(function* (values: Partial<typeof table.$inferInsert>) {
          yield* database.db
            .update(table)
            .set({ ...values, run_epoch: 0 })
            .where(eq(table.id, machineId))
          const answer = yield* chat.owner.request("POST", `/sessions/${chat.id}/hand/retry`)
          const row = (yield* database.db.select().from(table).where(eq(table.id, machineId))).at(0)
          return [answer.status, row?.run_epoch, row?.phase]
        })
        expect(yield* retried({ phase: "ready", keep_alive_until: new Date(0) })).toEqual([204, 0, "ready"])
        const later = new Date(Date.now() + 10 * minute)
        expect(yield* retried({ phase: "capacity", retry_at: later })).toEqual([204, 0, "capacity"])
        expect((yield* retried({ phase: "failed", failures: 3 })).slice(0, 2)).toEqual([204, 1])
        const stranger = yield* ApiFixture.owner()
        expect((yield* stranger.request("GET", `/sessions/${chat.id}/state`)).status).toBe(404)
        expect((yield* stranger.request("POST", `/sessions/${chat.id}/hand/retry`)).status).toBe(404)
      }),
  )
})
