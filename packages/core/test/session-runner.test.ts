import { describe, expect, setDefaultTimeout } from "bun:test"
import { Database } from "@ren/db/database"
import { Brain } from "@ren/schema/brain"
import { Identifier } from "@ren/schema/identifier"
import { Machine } from "@ren/schema/machine"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { Session } from "../src/session.js"
import { SessionRunner } from "../src/session/runner.js"
import { Configured } from "./lib/configured.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"
import { SyncFixture } from "./lib/sync-fixture.js"

setDefaultTimeout(60_000)

const it = testEffect(Configured.runnerLayer)

// oxlint-disable-next-line ren/no-comments -- Ren removes a hand that nothing uses when it starts, and its ID is then free.
const inUse = () => ({ keep_alive_until: new Date(Date.now() + 60 * 60_000) })

describe("SessionRunner", () => {
  it.live("a chat can only link to its space's own brain machine", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionRunner.Service
      const sql = yield* SqlClient.SqlClient
      const first = yield* Seed.owner()
      const second = yield* Seed.owner()
      yield* sql`update space set brain_scope = 'session' where id = ${second.spaceId}`
      const hand = yield* Seed.hand(first.spaceId, yield* Seed.machineTemplate(first.organizationId), inUse())
      const orphan = Machine.ID.create()
      yield* sql`insert into machine (id, kind, organization_id, space_id) values
        (${orphan}, 'brain', ${second.organizationId}, ${second.spaceId})`
      yield* Effect.forEach([hand, orphan], (id) =>
        Effect.gen(function* () {
          const sessionId = Session.ID.make(`ses_${Identifier.suffix(id)}`)
          expect(
            yield* sessions.create(second, { sessionId, harness: "opencode", interactive: true }).pipe(Effect.flip),
          ).toMatchObject({ _tag: "Primitive.Conflict" })
          expect(yield* sql`select id from brain where machine_id = ${id}`).toEqual([])
        }),
      )
    }),
  )

  it.live("assigning a chat never takes a machine or a brain from another space", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionRunner.Service
      const database = yield* Database.Service
      const first = yield* Seed.owner()
      const second = yield* Seed.owner()
      yield* database.db
        .update(Database.Schema.space)
        .set({ brain_scope: "session" })
        .where(eq(Database.Schema.space.id, second.spaceId))
      const template = yield* Seed.machineTemplate(first.organizationId)
      const hand = yield* Seed.hand(first.spaceId, template, inUse())
      const other = Brain.ID.create()
      yield* database.db.insert(Database.Schema.brain).values({
        id: other,
        organization_id: first.organizationId,
        space_id: first.spaceId,
        scope: "session",
      })
      yield* Effect.forEach([hand, other], (id) =>
        Effect.gen(function* () {
          const sessionId = Session.ID.make(`ses_${Identifier.suffix(id)}`)
          expect(
            yield* sessions.create(second, { sessionId, harness: "opencode", interactive: true }).pipe(Effect.flip),
          ).toMatchObject({ _tag: "Primitive.Conflict" })
          expect(yield* sessions.get(sessionId).pipe(Effect.flip)).toBeInstanceOf(SessionRunner.NotFound)
        }),
      )
    }),
  )

  it.live("create with the ID of a session that exists fails with AlreadyExists and keeps the session", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionRunner.Service
      const sql = yield* SqlClient.SqlClient
      const owner = yield* Seed.owner()
      const sessionId = yield* Seed.session({ ...owner, brainId: Brain.ID.create() }, { title: "First" })
      const other = yield* Seed.owner()
      yield* sql`update space set brain_scope = 'session' where id = ${other.spaceId}`
      expect(
        yield* Effect.flip(sessions.create(other, { sessionId, harness: "opencode", interactive: true })),
      ).toBeInstanceOf(SessionRunner.AlreadyExists)
      expect(yield* sessions.get(sessionId)).toMatchObject({
        organizationId: owner.organizationId,
        spaceId: owner.spaceId,
        createdBy: owner.createdBy,
      })
      expect(yield* sql`select id from brain where space_id = ${other.spaceId}`).toEqual([])
      expect(yield* sql`select id from machine where space_id = ${other.spaceId}`).toEqual([])
    }),
  )

  it.live(
    "create keeps the hand that the space has then; a later change of the space leaves it (space settings rule 4)",
    () =>
      Effect.gen(function* () {
        const sessions = yield* SessionRunner.Service
        const database = yield* Database.Service
        const owner = yield* Seed.owner()
        const handOf = (placement: "colocated" | "none") =>
          database.db
            .update(Database.Schema.space)
            .set({ hand_placement: placement })
            .where(eq(Database.Schema.space.id, owner.spaceId))
        yield* handOf("none")
        const sessionId = Session.ID.create()
        yield* sessions.create(owner, { sessionId, harness: "opencode", interactive: true })
        yield* handOf("colocated")
        const rows = yield* database.db
          .select({ startInput: Database.Schema.agent_session.start_input })
          .from(Database.Schema.agent_session)
          .where(eq(Database.Schema.agent_session.id, sessionId))
        expect(rows.at(0)?.startInput).toMatchObject({ hand: { placement: "none" } })
      }),
  )

  it.live("create with a live primary agent of the space stores it on the session", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionRunner.Service
      const database = yield* Database.Service
      const owner = yield* Seed.owner()
      const agentId = yield* Seed.agent(owner, "build", { isSubagent: false })
      const sessionId = Session.ID.create()
      yield* sessions.create(owner, { sessionId, harness: "opencode", interactive: true }, { agentId })
      const rows = yield* database.db
        .select({ agentId: Database.Schema.agent_session.agent_id })
        .from(Database.Schema.agent_session)
        .where(eq(Database.Schema.agent_session.id, sessionId))
      expect(rows).toEqual([{ agentId }])
    }),
  )

  it.live(
    "create with a subagent, an archived agent or another space's agent fails with AgentNotFound and stores no session",
    () =>
      Effect.gen(function* () {
        const sessions = yield* SessionRunner.Service
        const database = yield* Database.Service
        const owner = yield* Seed.owner()
        const elsewhere = { organizationId: owner.organizationId, spaceId: yield* Seed.space(owner.organizationId) }
        const archived = yield* Seed.agent(owner, "archived", { isSubagent: false })
        yield* database.db
          .update(Database.Schema.agent)
          .set({ archived_at: new Date() })
          .where(eq(Database.Schema.agent.id, archived))
        const agents = [
          yield* Seed.agent(owner, "reviewer", { isSubagent: true }),
          archived,
          yield* Seed.agent(elsewhere, "visiting", { isSubagent: false }),
        ]
        for (const agentId of agents) {
          const sessionId = Session.ID.create()
          expect(
            yield* Effect.flip(
              sessions.create(owner, { sessionId, harness: "opencode", interactive: true }, { agentId }),
            ),
          ).toBeInstanceOf(SessionRunner.AgentNotFound)
          expect(yield* Effect.flip(sessions.get(sessionId))).toBeInstanceOf(SessionRunner.NotFound)
        }
        const brain = Database.Schema.brain
        expect(yield* database.db.select().from(brain).where(eq(brain.space_id, owner.spaceId))).toEqual([])
      }),
  )

  it.live(
    "get shows a session as idle with no title before a pass, then its parent and the title, status and outcome of the last pass",
    () =>
      Effect.gen(function* () {
        const sessions = yield* SessionRunner.Service
        const owner = yield* Seed.owner()
        const rootId = yield* Seed.session(owner)
        const host = SyncFixture.caller(owner.organizationId, rootId)
        const childId = Session.ID.create()
        expect(yield* sessions.get(rootId)).toMatchObject({
          id: rootId,
          rootId,
          parentId: null,
          title: null,
          status: "idle",
          outcome: null,
          updatedAt: null,
        })
        yield* SyncFixture.pass(host, SyncFixture.session(rootId), 2, [])
        yield* SyncFixture.pass(
          host,
          SyncFixture.session(childId, { parent_id: rootId, title: "Explore", time_suspended: SyncFixture.now + 5 }),
          3,
          [],
        )
        expect(yield* sessions.get(childId)).toMatchObject({
          rootId,
          parentId: rootId,
          title: "Explore",
          status: "busy",
        })
        yield* SyncFixture.pass(
          host,
          SyncFixture.session(childId, {
            parent_id: rootId,
            title: "Explore",
            idle_outcome: "completed",
            time_updated: SyncFixture.now + 9,
          }),
          4,
          [],
        )
        const child = yield* sessions.get(childId)
        expect(child).toMatchObject({ status: "idle", outcome: "completed" })
        expect(child.updatedAt?.epochMilliseconds).toBe(SyncFixture.now + 9)
      }),
  )
})
