import { describe, expect, setDefaultTimeout } from "bun:test"
import { Shared } from "@ren/brain/testing"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import type { Space } from "@ren/schema/space"
import { SessionHand } from "@ren/schema/session-hand"
import { SessionMessage } from "@ren/schema/session/message"
import { eq, isNotNull } from "drizzle-orm"
import { Deferred, Effect, Fiber, Latch, Layer, Option, Schedule, Schema, Struct } from "effect"
import { SqlClient } from "effect/sql"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BrainLifecycle } from "../src/brain-lifecycle.js"
import { Brains } from "../src/brains.js"
import { MachineProvider } from "../src/machine-provider.js"
import { Machines } from "../src/machines.js"
import { Models } from "../src/models.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"
import { ModelsStub } from "./lib/models-stub.js"
import { Seed } from "./lib/seed.js"
import { SyncFixture } from "./lib/sync-fixture.js"

setDefaultTimeout(30_000)

const it = testEffect(Testing.layer)

const configured = Shared.access({ stub: Shared.apiKey("sk-lifecycle") }, "http://127.0.0.1:9")

const models = Layer.succeed(
  Models.Service,
  ModelsStub.of({
    catalog: () => Effect.succeed(Models.catalog(configured)),
    providers: () => Effect.succeed(Models.registrations(Models.catalog(configured))),
    closed: () => Effect.succeed({}),
    baseUrls: Effect.succeed([]),
    brainAccess: () => Effect.succeed(configured),
  }),
)

// oxlint-disable-next-line ren/no-comments -- Its machines are only rows of the database: a test serves the brain of one itself.
const providerWith = (life: Partial<MachineProvider.Managed<unknown, { readonly url: string }>> = {}, id = "memory") =>
  MachineProvider.make({
    id: MachineProvider.ID.make(id),
    title: "Memory",
    description: "Machines that a test serves.",
    egress: [],
    canMount: false,
    brain: { _tag: "HasOwnHand", ownHand: () => ({ url: "http://own.test", renUrl: "http://own.test", root: "/w" }) },
    config: Schema.Struct({}),
    binding: Schema.Struct({ url: Schema.String }),
    usage: [{ _tag: "Unmetered", part: "Test", reason: "It runs in the test" }],
    keepAlive: () => Effect.void,
    life: {
      _tag: "Managed",
      create: () => Effect.succeed({ binding: { url: "http://127.0.0.1:9" }, url: "http://127.0.0.1:9" }),
      resume: (binding) => Effect.succeed({ url: binding.url }),
      destroy: () => Effect.void,
      status: () => Effect.succeed("running"),
      list: Effect.succeed([]),
      ...life,
    },
  })

const stackWith = (
  config: Record<string, string>,
  providers: ReadonlyArray<MachineProvider.Provider> = [providerWith()],
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => mkdtemp(join(tmpdir(), "ren-core-lifecycle-"))),
        (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
      )
      return Host.stack({
        port: 9,
        root,
        config,
        models,
        hands: Host.noTemplates,
        sandbox: Machines.layer(providers.map((each) => Effect.succeed(each))),
        keepBrains: true,
      })
    }),
  )

const stack = stackWith({})

// oxlint-disable-next-line ren/no-comments -- A chat in a turn on an awake brain that `fetch` serves.
const awake = Effect.fnUntraced(function* (fetch: (request: Request) => Response | Promise<Response>) {
  const server = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch })),
    (each) => Effect.promise(() => each.stop(true)),
  )
  const owner = yield* Seed.owner()
  const subject = yield* Seed.subject(owner.organizationId, owner.spaceId)
  yield* Seed.updateMachine(subject.brainId, {
    phase: "ready",
    provider: "memory",
    binding: { url: server.url.origin },
    url: server.url.origin,
    keep_alive_until: new Date(Date.now() + 600_000),
  })
  return subject
})

const archiveSpace = Effect.fnUntraced(function* (spaceId: Space.ID) {
  const database = yield* Database.Service
  const space = Database.Schema.space
  yield* database.db.update(space).set({ archived_at: new Date() }).where(eq(space.id, spaceId))
})

const withoutMachine = {
  phase: "creating",
  phase_since: new Date(),
  provider: null,
  binding: null,
  url: null,
  keep_alive_until: null,
} as const

const stateOf = Effect.fnUntraced(function* (subject: Effect.Success<ReturnType<typeof awake>>) {
  const database = yield* Database.Service
  const schema = Database.Schema
  return (yield* database.db
    .select({
      generation: schema.machine.generation,
      keepAliveUntil: schema.machine.keep_alive_until,
      lastProgressAt: schema.machine.last_progress_at,
      progress: schema.brain.progress,
      pulledAt: schema.brain.last_pulled_at,
      keyIds: schema.brain.key_ids,
      features: schema.brain.features,
      reservedUntil: schema.session_hand.reserved_until,
    })
    .from(schema.brain)
    .innerJoin(schema.machine, eq(schema.machine.id, schema.brain.machine_id))
    .innerJoin(schema.session_hand, eq(schema.session_hand.session_id, subject.sessionId))
    .where(eq(schema.brain.id, subject.brainId))).at(0)
})

const rowOf = Effect.fnUntraced(function* (brainId: Brain.ID) {
  const database = yield* Database.Service
  const machine = Database.Schema.machine
  const found = (yield* database.db
    .select()
    .from(machine)
    .where(eq(machine.id, Machine.ofBrain(brainId)))).at(0)
  return yield* Effect.fromNullishOr(found)
})

const reaches = (brainId: Brain.ID, phase: Machine.Phase) =>
  rowOf(brainId).pipe(
    Effect.repeat({ until: (row) => row.phase === phase, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )

// oxlint-disable-next-line ren/no-comments -- A brain on no machine yet. The provider's next machine is one that `awake` serves, so its first check succeeds.
const startable = Effect.fnUntraced(function* () {
  const current: { brainId?: Brain.ID } = {}
  const subject = yield* awake(() =>
    Response.json({
      brain: current.brainId,
      generation: 1,
      version: "test",
      isOpen: true,
      holders: 0,
      waitingSince: null,
      nextReconcileAt: null,
    }),
  )
  current.brainId = subject.brainId
  return subject
})

const continueLater = Effect.fnUntraced(function* (sessionId: Session.ID) {
  const database = yield* Database.Service
  yield* database.db.insert(Database.Schema.session_note).values({
    id: SessionMessage.ID.create(),
    session_id: sessionId,
    note: { type: "brainReplaced", stoppedSubagents: [], isFilesLost: true },
    continues: true,
  })
})

const continuing = Effect.gen(function* () {
  const database = yield* Database.Service
  const notes = Database.Schema.session_note
  return yield* database.db.select({ sessionId: notes.session_id }).from(notes).where(eq(notes.continues, true))
})

describe("the run of a brain", () => {
  it.live("goes on by itself after the database refused its writes for a while", () =>
    Effect.gen(function* () {
      const subject = yield* startable()
      const sql = yield* SqlClient.SqlClient
      yield* sql`create sequence failed_writes`
      yield* sql`create function fail_ready() returns trigger language plpgsql as $$
        begin
          if nextval('failed_writes') <= 2 then raise exception 'the database is not ready'; end if;
          return new;
        end $$`
      yield* sql`create trigger fail_ready before update on machine for each row
        when (old.phase = 'booting' and (new.phase = 'ready' or new.run_epoch > old.run_epoch))
        execute function fail_ready()`
      yield* Seed.updateMachine(subject.brainId, { phase: "booting" })
      const lifecycle = yield* BrainLifecycle.Service
      yield* lifecycle.ensure(subject.brainId)
      expect(yield* reaches(subject.brainId, "ready")).toMatchObject({ generation: 1 })
    }).pipe(Effect.provide(stack)),
  )

  it.live("that ended without its last write is followed by a new one at the next access", () =>
    Effect.gen(function* () {
      const subject = yield* startable()
      const lifecycle = yield* BrainLifecycle.Service
      yield* lifecycle.ensure(subject.brainId)
      const ended = yield* rowOf(subject.brainId).pipe(
        Effect.repeat({ until: (row) => row.run_epoch === 1, schedule: Schedule.spaced("20 millis") }),
        Effect.timeout("10 seconds"),
      )
      yield* Seed.updateMachine(subject.brainId, { phase: "booting", run_epoch: ended.run_epoch - 1 })
      yield* lifecycle
        .access(subject.brainId)
        .pipe(
          Effect.repeat({ until: (access) => access._tag === "Ready", schedule: Schedule.spaced("50 millis") }),
          Effect.timeout("10 seconds"),
        )
    }).pipe(Effect.provide(stack)),
  )
})

describe("a stopped brain", () => {
  it.live("starts again only after the shutdown of its space ended", () =>
    Effect.gen(function* () {
      const subject = yield* startable()
      yield* Seed.updateMachine(subject.brainId, { ...withoutMachine, phase: "stopped" })
      const database = yield* Database.Service
      const space = Database.Schema.space
      const shutdown = (state: "running" | null) =>
        database.db.update(space).set({ shutdown_state: state }).where(eq(space.id, subject.spaceId))
      const lifecycle = yield* BrainLifecycle.Service
      yield* shutdown("running")
      yield* lifecycle.retry(subject.brainId)
      expect((yield* rowOf(subject.brainId)).phase).toBe("stopped")
      yield* shutdown(null)
      yield* lifecycle.retry(subject.brainId)
      expect((yield* rowOf(subject.brainId)).phase).not.toBe("stopped")
    }).pipe(Effect.provide(stack)),
  )
})

describe("the provider of a brain", () => {
  it.live("stays the one where its create began, also when another one comes first after a restart", () =>
    Effect.gen(function* () {
      const asked: Array<string> = []
      const entered = yield* Deferred.make<void>()
      const named = (id: string, create: () => Effect.Effect<void>) =>
        providerWith(
          {
            create: () =>
              Effect.sync(() => void asked.push(id)).pipe(
                Effect.andThen(create()),
                Effect.as({ binding: { url: "http://127.0.0.1:9" }, url: "http://127.0.0.1:9" }),
              ),
          },
          id,
        )
      const subject = yield* startable()
      yield* Seed.updateMachine(subject.brainId, withoutMachine)
      const access = BrainLifecycle.Service.use((lifecycle) => lifecycle.access(subject.brainId))
      yield* Effect.andThen(access, Deferred.await(entered)).pipe(
        Effect.provide(
          stackWith({}, [
            named("first", () => Effect.andThen(Deferred.succeed(entered, undefined), Effect.never)),
            named("second", () => Effect.void),
          ]),
        ),
      )
      yield* Effect.andThen(access, reaches(subject.brainId, "booting")).pipe(
        Effect.provide(stackWith({}, [named("second", () => Effect.void), named("first", () => Effect.void)])),
      )
      expect(asked).toEqual(["first", "first"])
    }),
  )

  it.live("is the only one whose machine the cleanup keeps", () =>
    Effect.gen(function* () {
      const destroyed: Array<string> = []
      const subject = yield* startable()
      const named = (id: string) =>
        providerWith(
          {
            list: Effect.succeed([
              { kind: "brain", id: subject.brainId, generation: 1, binding: { url: `http://${id}.test` } },
            ]),
            destroy: (binding) => Effect.sync(() => void destroyed.push(binding.url)),
          },
          id,
        )
      yield* BrainLifecycle.Service.use((lifecycle) => lifecycle.cleanup).pipe(
        Effect.provide(stackWith({}, [named("other"), named("memory")])),
      )
      expect([...new Set(destroyed)]).toEqual(["http://other.test"])
    }),
  )
})

describe("the cleanup of an archived space", () => {
  it.live("ends a brain whose machine is being made, and destroys that machine when it comes", () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const destroyed: Array<string> = []
      const slow = providerWith({
        create: () =>
          Deferred.succeed(entered, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.as({ binding: { url: "http://late.test" }, url: "http://late.test" }),
          ),
        destroy: (binding) => Effect.sync(() => void destroyed.push(binding.url)),
      })
      yield* Effect.gen(function* () {
        const subject = yield* startable()
        yield* Seed.updateMachine(subject.brainId, withoutMachine)
        const lifecycle = yield* BrainLifecycle.Service
        yield* lifecycle.access(subject.brainId)
        yield* Deferred.await(entered)
        yield* archiveSpace(subject.spaceId)
        yield* lifecycle.cleanup
        yield* Deferred.succeed(release, undefined)
        yield* Effect.sync(() => destroyed).pipe(
          Effect.repeat({ until: (urls) => urls.includes("http://late.test"), schedule: Schedule.spaced("20 millis") }),
          Effect.timeout("10 seconds"),
        )
        expect(yield* rowOf(subject.brainId)).toMatchObject({ phase: "creating", generation: 2, binding: null })
      }).pipe(Effect.provide(stackWith({}, [slow])))
    }),
  )
})

describe("a chat of an archived space that waits to continue", () => {
  it.live("starts no brain", () =>
    Effect.gen(function* () {
      const archived = yield* startable()
      const used = yield* startable()
      yield* Effect.forEach([archived, used], (subject) =>
        Effect.andThen(Seed.updateMachine(subject.brainId, withoutMachine), continueLater(subject.sessionId)),
      )
      yield* archiveSpace(archived.spaceId)
      yield* rowOf(used.brainId).pipe(
        Effect.repeat({ until: (row) => row.phase !== "creating", schedule: Schedule.spaced("20 millis") }),
        Effect.timeout("10 seconds"),
      )
      expect(yield* rowOf(archived.brainId)).toMatchObject({ phase: "creating", run_epoch: 0, last_active_at: null })
    }).pipe(Effect.provide(stackWith({ BRAIN_PULL_TIMEOUT: "300 millis" }))),
  )

  it.live("ends with a brain whose replace a crash left half done", () =>
    Effect.gen(function* () {
      const subject = yield* startable()
      yield* Seed.updateMachine(subject.brainId, { phase: "replacing" })
      yield* continueLater(subject.sessionId)
      yield* archiveSpace(subject.spaceId)
      const lifecycle = yield* BrainLifecycle.Service
      yield* lifecycle.cleanup
      expect(yield* rowOf(subject.brainId)).toMatchObject({ phase: "creating", generation: 2, binding: null })
      expect(yield* continuing).toEqual([])
    }).pipe(Effect.provide(stack)),
  )
})

describe("the chats of a brain that stops", () => {
  it.live("the late answer of a move does not continue a chat that a shutdown ended meanwhile", () =>
    Effect.gen(function* () {
      const asked = yield* Deferred.make<void>()
      const late = Promise.withResolvers<Response>()
      const reasons: Array<string | null> = []
      const subject = yield* awake((request) => {
        const url = new URL(request.url)
        if (url.pathname !== "/ren/stop") return new Response(null, { status: 404 })
        reasons.push(url.searchParams.get("reason"))
        if (url.searchParams.get("reason") === "shutdown") return Response.json({ drained: true })
        Deferred.doneUnsafe(asked, Effect.void)
        return late.promise
      })
      const lifecycle = yield* BrainLifecycle.Service
      const move = yield* lifecycle.stop(subject.brainId, "move").pipe(Effect.forkChild)
      yield* Deferred.await(asked)
      expect(yield* lifecycle.stop(subject.brainId, "shutdown")).toEqual([])
      late.resolve(Response.json({ drained: true, interrupted: [subject.sessionId] }))
      yield* Fiber.join(move)
      expect(reasons).toContain("shutdown")
      expect(yield* continuing).toEqual([])
    }).pipe(Effect.provide(stack)),
  )
})

describe("the daily cleanup", () => {
  it.live("keeps the machine of a brain that a person began to use while it destroyed another one", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const chats = Database.Schema.agent_session
      const machine = Database.Schema.machine
      const unanswered = () => new Response(null, { status: 404 })
      yield* Effect.all([awake(unanswered), awake(unanswered)])
      const isUp = yield* Latch.make()
      const provider = providerWith({
        destroy: () => database.db.update(chats).set({ archived_at: null }).pipe(Effect.orDie, Effect.asVoid),
        list: Effect.as(isUp.open, []),
      })
      yield* Effect.gen(function* () {
        const lifecycle = yield* BrainLifecycle.Service
        // oxlint-disable-next-line ren/no-comments -- The cleanup that the start of Ren runs lists the machines after its destroys, so it does not touch the chats below.
        yield* isUp.await
        yield* database.db.update(chats).set({ archived_at: new Date() })
        yield* lifecycle.cleanup
      }).pipe(Effect.provide(stackWith({}, [provider])))
      const kept = yield* database.db
        .select({ generation: machine.generation })
        .from(machine)
        .where(isNotNull(machine.binding))
      expect(kept).toContainEqual({ generation: 1 })
    }),
  )
})

describe("a Retry", () => {
  it.live("starts no stopped brain while its space shuts down, and starts it after that", () =>
    Effect.gen(function* () {
      const owner = yield* Seed.owner()
      const subject = yield* Seed.subject(owner.organizationId, owner.spaceId)
      const database = yield* Database.Service
      const machine = Database.Schema.machine
      const spaces = Database.Schema.space
      const brains = yield* Brains.Service
      const retryDuring = Effect.fnUntraced(function* (shutdown: "running" | null) {
        yield* database.db.update(spaces).set({ shutdown_state: shutdown }).where(eq(spaces.id, subject.spaceId))
        yield* brains.retry(subject.sessionId)
        return (yield* database.db
          .select({ phase: machine.phase })
          .from(machine)
          .where(eq(machine.id, Machine.ofBrain(subject.brainId)))).at(0)?.phase
      })
      yield* Seed.updateMachine(subject.brainId, { phase: "stopped" })
      expect(yield* retryDuring("running")).toBe("stopped")
      expect(yield* retryDuring(null)).not.toBe("stopped")
    }).pipe(Effect.provide(stack)),
  )
})

describe("a stop of a brain", () => {
  it.live("waits for a save that runs, without the row that the save needs next", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const subject = yield* awake(() => Response.json({ drained: true }))
      const lifecycle = yield* BrainLifecycle.Service
      const saving = yield* Latch.make()
      const save = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`select id from brain where id = ${subject.brainId} for share`
          yield* saving.open
          yield* sql<{ readonly waits: boolean }>`select exists(select 1 from pg_locks
            where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))) as waits`.pipe(
            Effect.repeat({ until: (rows) => rows.at(0)?.waits === true }),
          )
          return yield* sql`select generation from machine where id = ${Machine.ofBrain(subject.brainId)} for share nowait`
        }),
      )
      const ended = yield* Effect.all(
        [save, saving.await.pipe(Effect.andThen(lifecycle.stop(subject.brainId, "shutdown")))],
        { concurrency: 2 },
      )
      expect(ended).toEqual([[{ generation: 1 }], []])
    }).pipe(Effect.provide(stack)),
  )
})

describe("a brain that lost an answer", () => {
  it.live("is asked again although it pulls, so its next answer ends the silence", () =>
    Effect.gen(function* () {
      const subject = yield* awake(() =>
        Response.json({
          brain: Brain.ID.create(),
          generation: 1,
          version: "test",
          isOpen: true,
          holders: 0,
          waitingSince: null,
          nextReconcileAt: null,
        }),
      )
      const database = yield* Database.Service
      yield* database.db.update(Database.Schema.brain).set({ last_pulled_at: new Date(Date.now() + 3_600_000) })
      yield* Seed.updateMachine(subject.brainId, { unanswered_since: new Date(Date.now() - 60_000) })
      const machine = Database.Schema.machine
      const since = yield* database.db
        .select({ at: machine.unanswered_since })
        .from(machine)
        .where(eq(machine.id, Machine.ofBrain(subject.brainId)))
        .pipe(
          Effect.repeat({ until: (rows) => !rows.at(0)?.at, schedule: Schedule.spaced("50 millis") }),
          Effect.timeoutOption("5 seconds"),
        )
      expect(Option.isSome(since)).toBe(true)
    }).pipe(Effect.provide(stackWith({ BRAIN_PULL_TIMEOUT: "300 millis" }))),
  )
})

describe("a brain that paused in a turn", () => {
  it.live("wakes by itself when Ren was away meanwhile, and stays asleep when its turn was stuck", () =>
    Effect.gen(function* () {
      const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)
      const database = yield* Database.Service
      const sql = yield* SqlClient.SqlClient
      // oxlint-disable-next-line ren/no-comments -- The daily cleanup also asks each brain in a turn, so it goes first.
      yield* sql`select id from cluster_messages where entity_type = 'Workflow/BrainCleanup' and processed`.pipe(
        Effect.repeat({ until: (rows) => rows.length > 0, schedule: Schedule.spaced("20 millis") }),
        Effect.timeout("10 seconds"),
      )
      const paused = Effect.fnUntraced(function* (pulledAt: Date) {
        const subject = yield* awake(() => new Response(null, { status: 502 }))
        yield* Seed.updateMachine(subject.brainId, { keep_alive_until: ago(10) })
        yield* database.db
          .update(Database.Schema.brain)
          .set({ last_pulled_at: pulledAt })
          .where(eq(Database.Schema.brain.id, subject.brainId))
        yield* database.db.insert(Database.Schema.opencode_session).values({
          ...Struct.omit(SyncFixture.session(subject.sessionId, { time_suspended: SyncFixture.now }), ["id"]),
          session_id: subject.sessionId,
        })
        return subject.brainId
      })
      const stuck = yield* paused(ago(10))
      const cutOff = yield* paused(ago(30))
      yield* rowOf(cutOff).pipe(
        Effect.repeat({ until: (row) => row.phase !== "ready", schedule: Schedule.spaced("20 millis") }),
        Effect.timeout("10 seconds"),
      )
      expect(yield* rowOf(stuck)).toMatchObject({ phase: "ready", attempt: 0 })
    }).pipe(
      Effect.provide(
        stackWith({ BRAIN_PULL_TIMEOUT: "300 millis" }, [providerWith({ status: () => Effect.succeed("paused") })]),
      ),
    ),
  )
})

describe("a pull of a brain", () => {
  const report = (sessionId: Session.ID, progress: string, options: { readonly seq?: number } = {}) => ({
    version: "test",
    keyIds: [`key-${progress}`],
    features: [`feature-${progress}`],
    sessions: [{ id: sessionId, busy: true, background: true, progress, ...options }],
  })

  for (const seq of [undefined, 7])
    it.live(
      `that Ren admitted before it replaced the machine changes nothing of the next one, ${seq ? "with" : "without"} a changed save`,
      () =>
        Effect.gen(function* () {
          const subject = yield* awake(() => new Response(null, { status: 404 }))
          const database = yield* Database.Service
          const template = yield* Seed.machineTemplate(subject.organizationId)
          yield* database.db.insert(Database.Schema.session_hand).values({
            id: SessionHand.ID.create(),
            session_id: subject.sessionId,
            template_id: template,
            target: Machine.versionOf(Seed.version(template)),
            machine_id: yield* Seed.hand(subject.spaceId, template),
            reserved_until: new Date(Date.now() + 3_600_000),
          })
          yield* database.db
            .update(Database.Schema.brain)
            .set({ hand: { placement: "remote", version: Seed.version(template) } })
            .where(eq(Database.Schema.brain.id, subject.brainId))
          yield* Seed.updateMachine(subject.brainId, {
            generation: 2,
            keep_alive_until: new Date(Date.now() + 60_000),
          })
          const brains = yield* Brains.Service
          const current = yield* stateOf(subject)
          expect(current).toMatchObject({ generation: 2, pulledAt: null, progress: null })
          const late = yield* brains
            .pull(subject, report(subject.sessionId, "old", seq ? { seq } : {}))
            .pipe(Effect.flip)
          expect(late._tag).toBe("GenerationRetiredError")
          expect(yield* stateOf(subject)).toEqual(current)
          yield* brains.pull({ ...subject, generation: 2 }, report(subject.sessionId, "new"))
          expect(yield* stateOf(subject)).toMatchObject({
            generation: 2,
            progress: { [subject.sessionId]: "new" },
            keyIds: ["key-new"],
            features: ["feature-new"],
          })
        }).pipe(Effect.provide(stack)),
    )
})
