import { describe, expect } from "bun:test"
import { Seed, testEffect } from "@ren/core/testing"
import { Database } from "@ren/db/database"
import { SessionFiles } from "@ren/schema/session-files"
import { SessionHand } from "@ren/schema/session-hand"
import { SessionMessage } from "@ren/schema/session/message"
import { eq } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { ApiFixture } from "./lib/api-fixture.js"
import { call } from "./lib/app.js"

const it = testEffect(ApiFixture.layer)

const read = (response: Response) =>
  Effect.promise(() => response.json()).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.toCodecJson(SessionHand.Info))),
  )

describe("chat.setHand", () => {
  it.live("a person moves their chat and ends the move, and nobody else can", () =>
    Effect.gen(function* () {
      const api = yield* ApiFixture.Service
      const owner = yield* ApiFixture.owner()
      const stranger = yield* ApiFixture.owner()
      const id = yield* Seed.session(owner)
      const database = yield* Database.Service
      const said = { type: "user", seq: 1, data: JSON.stringify({ text: "hello" }) }
      yield* database.db
        .insert(Database.Schema.opencode_message)
        .values({ id: SessionMessage.ID.create(), session_id: id, ...said })
      const post = (cookie: string, path: string, body: unknown) =>
        Effect.promise(() => call(api, cookie, "POST", `/sessions/${id}/hand${path}`, body))
      const machineTemplateId = yield* Seed.machineTemplate(owner.organizationId, { provider: "docker" })
      const to = { placement: "remote", machineTemplateId } as const
      expect((yield* post(stranger.cookie, "", { hand: to })).status).toBe(404)
      expect((yield* post(owner.cookie, "", { hand: { placement: "none" } })).status).toBe(400)
      expect((yield* post(owner.cookie, "", { hand: to, whenDeviceIsBack: true })).status).toBe(409)
      expect(yield* database.db.select().from(Database.Schema.session_move)).toEqual([])
      const asked = yield* read(yield* post(owner.cookie, "", { hand: to }))
      expect((asked.move ?? asked.failedMove)?.to).toEqual(to)
      expect(asked.hand).not.toEqual(to)

      const moves = Database.Schema.session_move
      const hands = Database.Schema.session_hand
      const [from] = yield* database.db.select({ id: hands.id }).from(hands).where(eq(hands.session_id, id))
      if (!from) return yield* Effect.die(new Error("The chat has no hand"))
      const moveId = SessionFiles.MoveID.create()
      yield* database.db.delete(moves).where(eq(moves.session_id, id))
      yield* database.db.insert(moves).values({
        id: moveId,
        session_id: id,
        from_hand_id: from.id,
        to_hand: to,
        files: "move",
        asker: { type: "person", userId: owner.createdBy },
      })
      expect((yield* post(stranger.cookie, "/cancel", { moveId })).status).toBe(404)
      expect(yield* read(yield* post(owner.cookie, "/cancel", { moveId }))).toMatchObject({
        hand: asked.hand,
        move: null,
        failedMove: null,
      })
      expect((yield* post(owner.cookie, "/cancel", { moveId })).status).toBe(409)
    }),
  )
})
