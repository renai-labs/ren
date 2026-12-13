import { describe, expect } from "bun:test"
import { PgClient } from "@effect/sql-pg"
import type { SqlError } from "effect/sql/SqlError"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { AgentMembership } from "@ren/schema/agent-membership"
import { Brain } from "@ren/schema/brain"
import { ChannelInstall } from "@ren/schema/channel-install"
import { ChannelMapping } from "@ren/schema/channel-mapping"
import { eq } from "drizzle-orm"
import { Context, Effect, Layer, Queue, Ref, Schedule } from "effect"
import { ModelLists } from "../src/model-lists.js"
import { ModelListsTest } from "./lib/model-lists.js"
import { TestInferenceBackend } from "./lib/inference-backend.js"
import { BrainHost } from "../src/brain-host.js"
import { BrainPush } from "../src/brain-push.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(Testing.layer)

const barrier = "barrier"

// oxlint-disable-next-line ren/no-comments -- Postgres delivers notifications in commit order, so the scopes before the barrier are all that the writes sent.
const listening = Effect.gen(function* () {
  const pg = yield* PgClient.PgClient
  const notifications = yield* pg.listen(BrainPush.channel)
  const until = (seen: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<string>, SqlError> =>
    Queue.take(notifications).pipe(
      Effect.flatMap((next) => (next.payload === barrier ? Effect.succeed(seen) : until([...seen, next.payload]))),
    )
  const collect = pg.notify(BrainPush.channel, barrier).pipe(Effect.andThen(until([])), Effect.orDie)
  return { collect }
})

describe("ren_notify_brains (HR10, HR23)", () => {
  it.live("only a commit notifies, with the scope of the row", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const listener = yield* listening
      const owner = yield* Seed.owner()
      yield* listener.collect
      yield* database.db.insert(Database.Schema.settings).values({ space_id: owner.spaceId, settings: {} })
      yield* database
        .transaction((transaction) =>
          transaction
            .insert(Database.Schema.settings)
            .values({ organization_id: owner.organizationId, settings: {} })
            .pipe(Effect.andThen(Effect.fail("roll back"))),
        )
        .pipe(Effect.ignore)
      yield* database.db
        .update(Database.Schema.settings)
        .set({ settings: { instructions: "Ren" } })
        .where(eq(Database.Schema.settings.owner_id, Database.Schema.renOwner))
      yield* database.db.insert(Database.Schema.settings).values({ settings: {} }).onConflictDoNothing()
      expect(yield* listener.collect).toEqual([`space:${owner.spaceId}`, "all"])
    }),
  )

  it.live("a channel install notifies its organization; a mapping its space, and a moved mapping both spaces", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const listener = yield* listening
      const owner = yield* Seed.owner()
      const other = yield* Seed.space(owner.organizationId)
      const installId = ChannelInstall.ID.create()
      yield* listener.collect
      yield* database.db.insert(Database.Schema.channel_install).values({
        id: installId,
        organization_id: owner.organizationId,
        provider: "slack",
        workspace: `T${crypto.randomUUID().slice(0, 8)}`,
        name: "Acme",
      })
      expect(yield* listener.collect).toEqual([`org:${owner.organizationId}`])
      const mappingId = ChannelMapping.ID.create()
      yield* database.db.insert(Database.Schema.channel_mapping).values({
        id: mappingId,
        install_id: installId,
        place: "C07",
        place_name: "eng",
        space_id: owner.spaceId,
        fallback: true,
        created_by: owner.createdBy,
      })
      expect(yield* listener.collect).toEqual([`space:${owner.spaceId}`])
      yield* database.db
        .update(Database.Schema.channel_mapping)
        .set({ space_id: other })
        .where(eq(Database.Schema.channel_mapping.id, mappingId))
      expect(yield* listener.collect).toEqual([`space:${owner.spaceId}`, `space:${other}`])
    }),
  )

  it.live(
    "sync writes to a chat send nothing; archive, agent change, delete and a cascading space delete each send one",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const listener = yield* listening
        const owner = yield* Seed.owner()
        const chat = yield* Seed.session(owner)
        const agent = yield* Seed.agent(owner, "build", { isSubagent: false })
        yield* listener.collect
        const chats = Database.Schema.agent_session
        yield* database.db.update(chats).set({ sync_seq: 7, harness_version: "2.0.27" }).where(eq(chats.id, chat))
        expect(yield* listener.collect).toEqual([])
        const scope = `space:${owner.spaceId}`
        yield* database.db.update(chats).set({ archived_at: new Date() }).where(eq(chats.id, chat))
        expect(yield* listener.collect).toEqual([scope])
        yield* database.db.update(chats).set({ agent_id: agent }).where(eq(chats.id, chat))
        expect(yield* listener.collect).toEqual([scope])
        yield* database.db.update(chats).set({ agent_id: agent }).where(eq(chats.id, chat))
        expect(yield* listener.collect).toEqual([])
        yield* database.db.delete(chats).where(eq(chats.id, chat))
        expect(yield* listener.collect).toEqual([scope])
        yield* Seed.session(owner)
        yield* listener.collect
        yield* database.db.delete(Database.Schema.space).where(eq(Database.Schema.space.id, owner.spaceId))
        expect((yield* listener.collect).filter((each) => each === scope).length).toBeGreaterThan(0)
      }),
  )

  it.live("a change to a template's networking notifies its organization; another change sends nothing", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const listener = yield* listening
      const owner = yield* Seed.owner()
      const templateId = yield* Seed.environmentTemplate(owner.organizationId)
      yield* listener.collect
      const templates = Database.Schema.environment_template
      yield* database.db.update(templates).set({ name: "Renamed" }).where(eq(templates.id, templateId))
      expect(yield* listener.collect).toEqual([])
      yield* database.db
        .update(templates)
        .set({
          networking: {
            type: "limited",
            allowPackageManagers: false,
            allowMcpServers: false,
            allowedHosts: ["a.test"],
          },
        })
        .where(eq(templates.id, templateId))
      expect(yield* listener.collect).toEqual([`org:${owner.organizationId}`])
    }),
  )

  it.live("one transaction that writes several rows of one space sends one notification", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const listener = yield* listening
      const owner = yield* Seed.owner()
      const agents = yield* Effect.forEach(
        Array.from({ length: 3 }, (_, index) => index),
        (index) => Seed.agent(owner, `agent-${index}`, { isSubagent: true }),
      )
      yield* listener.collect
      yield* database.transaction((transaction) =>
        transaction
          .insert(Database.Schema.agent_membership)
          .values(
            agents.map((agentId) => ({ id: AgentMembership.ID.create(), space_id: owner.spaceId, agent_id: agentId })),
          ),
      )
      expect(yield* listener.collect).toEqual([`space:${owner.spaceId}`])
    }),
  )
})

describe("BrainPush (HR10, HR12)", () => {
  it.live(
    "a notified scope reaches each of its brains and sends their machines their host lists, and the listener listens again after a lost connection",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const notified = yield* Queue.unbounded<Brain.ID>()
        const refreshed = yield* Queue.unbounded<Brain.ID>()
        const host = Layer.succeed(
          BrainHost.Service,
          BrainHost.Service.of({
            isManaged: false,
            notify: (brainId) => Queue.offer(notified, brainId).pipe(Effect.asVoid),
            target: () => Effect.die(new Error("a push reads no target")),
            access: () => Effect.die(new Error("a push never resumes a brain")),
            ensure: () => Effect.die(new Error("a push never resumes a brain")),
            observe: () => Effect.void,
            hand: () => Effect.succeedNone,
            refreshNetwork: (brainId) => Queue.offer(refreshed, brainId).pipe(Effect.asVoid),
            stop: () => Effect.die(new Error("a push never stops a brain")),
            unavailable: () => Effect.void,
            retry: () => Effect.void,
            onInterrupted: () => Effect.void,
          }),
        )
        const owner = yield* Seed.owner()
        const space = Brain.ID.create()
        yield* Seed.session({ ...owner, brainId: space })
        const brains = [space, Brain.ofSession(yield* Seed.session(owner))]
        const other = yield* Seed.owner()
        yield* Seed.session(other)
        const backend = yield* TestInferenceBackend.make({ providers: [TestInferenceBackend.provider("ren")] })
        const services = yield* Layer.build(
          BrainPush.layer.pipe(
            Layer.provideMerge(ModelListsTest.layer(backend.backend)),
            Layer.provide([host, Host.noTemplates]),
          ),
        )
        const lists = Context.get(services, ModelLists.Service)
        const write = (instructions: string) =>
          database.db
            .insert(Database.Schema.settings)
            .values({ space_id: owner.spaceId, settings: { instructions } })
            .onConflictDoUpdate({ target: Database.Schema.settings.owner_id, set: { settings: { instructions } } })
        const allOf = (queue: Queue.Queue<Brain.ID>) =>
          Effect.gen(function* () {
            const seen = new Set<Brain.ID>()
            while (seen.size < brains.length) seen.add(yield* Queue.take(queue))
            return [...seen].toSorted()
          })
        const pg = yield* PgClient.PgClient
        // oxlint-disable-next-line ren/no-comments -- pg_stat_activity lists every database on the server; other test runs and servers listen there too, so the test sees and ends only its own database's listener.
        const listeners =
          pg`select pid from pg_stat_activity where query like 'LISTEN %' and datname = current_database()`.pipe(
            Effect.orDie,
          )
        yield* listeners.pipe(
          Effect.repeat({ until: (rows) => rows.length > 0, schedule: Schedule.spaced("20 millis") }),
        )
        yield* backend.setModels("ren", { revision: "1", models: [TestInferenceBackend.model("old")] })
        yield* lists.list(owner.organizationId)
        yield* backend.setModels("ren", { revision: "2", models: [TestInferenceBackend.model("new")] })
        yield* pg.notify(BrainPush.channel, `org:${owner.organizationId}`)
        expect(yield* allOf(notified)).toEqual(brains.toSorted())
        expect(yield* allOf(refreshed)).toEqual(brains.toSorted())
        expect((yield* lists.list(owner.organizationId)).at(0)?.models.at(0)?.id).toBe("new")
        yield* write("first")
        expect(yield* allOf(notified)).toEqual(brains.toSorted())
        expect(yield* allOf(refreshed)).toEqual(brains.toSorted())
        const terminated = yield* Ref.make(0)
        yield* pg`select pg_terminate_backend(pid) from pg_stat_activity where query like 'LISTEN %' and datname = current_database()`.pipe(
          Effect.orDie,
          Effect.tap((rows) => Ref.set(terminated, rows.length)),
        )
        expect(yield* Ref.get(terminated)).toBeGreaterThan(0)
        yield* write("second").pipe(
          Effect.andThen(Queue.take(notified).pipe(Effect.timeoutOption("200 millis"))),
          Effect.repeat({ until: (pushed) => pushed._tag === "Some", schedule: Schedule.spaced("100 millis") }),
          Effect.timeout("10 seconds"),
        )
      }),
  )
})
