import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { Machines } from "../src/machines.js"
import { Database } from "@ren/db/database"
import { eq, inArray } from "drizzle-orm"
import { SqlClient } from "effect/sql"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Bundle } from "@ren/schema/bundle"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { Space } from "@ren/schema/space"
import { DateTime, Duration, Effect, Exit, Option, Schedule, Schema, Scope, Struct, Tracer } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Brains } from "../src/brains.js"
import { BrainClient } from "../src/brain-client.js"
import { BrainHost } from "../src/brain-host.js"
import { BrainLifecycle } from "../src/brain-lifecycle.js"
import { E2BSandbox } from "../src/machine-provider/e2b.js"
import { MachineProvider } from "../src/machine-provider.js"
import { BrainRuns } from "./lib/brain-runs.js"
import { TestBundles } from "./lib/bundles.js"
import { ChannelFixture } from "./lib/channel-fixture.js"
import { Host } from "./lib/host.js"
import { Seed } from "./lib/seed.js"

setDefaultTimeout(120_000)

const runs = await BrainRuns.make()

const pause = (binding: Schema.Json) =>
  Effect.flatMap(Machines.defaultBrain.pipe(Effect.flatMap(MachineProvider.managed)), (provider) =>
    (provider.keepAlive?.(binding, Duration.millis(1)) ?? Effect.void).pipe(
      Effect.orDie,
      Effect.andThen(
        provider.life
          .status(binding)
          .pipe(
            Effect.orDie,
            Effect.repeat({ until: (status) => status === "paused", schedule: Schedule.spaced("20 millis") }),
          ),
      ),
    ),
  )

beforeAll(() => runs.setup())

afterEach(() => runs.stopAll())

afterAll(() => runs.dispose())

describe("brain runs", () => {
  test("a failed progress write leaves the next pull able to record that progress", async () => {
    const found = await runs.seeded()
    const current = await runs.ren()
    const observe = BrainLifecycle.Service.use((lifecycle) =>
      lifecycle.observe({ ...found, generation: 1 }, [{ id: found.sessionId, busy: true, progress: "one" }]),
    )
    await runs.database.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`alter table machine add constraint reject_progress check (last_progress_at is null) not valid`,
      ),
    )
    const failure = await current.runPromiseExit(observe)
    await runs.database.runPromise(
      SqlClient.SqlClient.use((sql) => sql`alter table machine drop constraint reject_progress`),
    )
    const before = await runs.row(found.brainId)
    await current.runPromise(observe)
    const after = await runs.row(found.brainId)
    await current.dispose()
    expect(Exit.isFailure(failure)).toBe(true)
    expect(before.progress).toBeNull()
    expect(after.last_progress_at).not.toBeNull()
  })

  test("cleanup destroys a provider sandbox whose brain row does not exist", async () => {
    const current = await runs.ren()
    const created = await current.runPromise(
      Machines.defaultBrain.pipe(
        Effect.flatMap(MachineProvider.managed),
        Effect.flatMap((provider) =>
          provider.life.create({
            labels: {
              kind: "brain",
              id: Brain.ID.create(),
              generation: 1,
              organizationId: Auth.OrganizationID.create(),
              spaceId: Space.ID.create(),
            },
            config: {},
            variables: {},
            image: Option.none(),
            network: MachineProvider.unrestricted,
          }),
        ),
      ),
    )
    const pid = BrainRuns.pidOf(created.binding)
    expect(BrainRuns.isAlive(pid)).toBe(true)
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.cleanup))
    expect(BrainRuns.isAlive(pid)).toBe(false)
    await current.dispose()
  })

  test("a machine made for a deleted brain is destroyed, and the brain of another space with its ID gets its own", async () => {
    const entered = Promise.withResolvers<void>()
    const made = Promise.withResolvers<void>()
    const bindings: Array<{ readonly spaceId: Space.ID; readonly binding: Schema.Json }> = []
    const sandbox = Machines.layer([
      Effect.gen(function* () {
        const provider = yield* Host.local({ root: runs.root }).pipe(Effect.flatMap(MachineProvider.managed))
        const life = provider.life
        return {
          ...provider,
          life: {
            ...life,
            create: (input) =>
              Effect.gen(function* () {
                const created = yield* life.create(input)
                bindings.push({ spaceId: input.labels.spaceId, binding: created.binding })
                if (bindings.length > 1) return created
                entered.resolve()
                yield* Effect.promise(() => made.promise)
                return created
              }),
          },
        } satisfies MachineProvider.Provider
      }),
    ])
    const first = await runs.seeded()
    const current = await runs.ren({ sandbox })
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(first.brainId)))
    await entered.promise
    const second = await runs.database.runPromise(
      Effect.gen(function* () {
        const db = yield* Database.Service
        yield* db.db
          .delete(Database.Schema.organization)
          .where(eq(Database.Schema.organization.id, first.organizationId))
        const owner = yield* Seed.owner()
        yield* Seed.brain({ ...owner, brainId: first.brainId, scope: "session" })
        return owner
      }),
    )
    made.resolve()
    const row = await runs.reaches(first.brainId, "ready")
    expect(bindings.map((each) => each.spaceId)).toEqual([first.spaceId, second.spaceId])
    expect(bindings.at(1)).toEqual({ spaceId: second.spaceId, binding: row.binding })
    expect(BrainRuns.isAlive(BrainRuns.pidOf(bindings[0]?.binding))).toBe(false)
    await current.dispose()
  })

  test("a start gives up when its creator can no longer see the space, and the brain does not start", async () => {
    const found = await runs.seeded()
    const current = await runs.ren()
    await runs.database.runPromise(
      Effect.gen(function* () {
        const db = yield* Database.Service
        yield* db.db
          .delete(Database.Schema.member)
          .where(eq(Database.Schema.member.organizationId, found.organizationId))
      }),
    )
    const input = {
      sessionId: found.sessionId,
      harness: "opencode" as const,
      interactive: false,
    }
    const placement = { organizationId: found.organizationId, spaceId: found.spaceId, brainId: found.brainId }
    await current.runPromise(Brains.Service.use((host) => host.start(input, placement)))
    await current.runPromise(
      Brains.StartRun.poll(await Effect.runPromise(Brains.StartRun.executionId({ input, placement, epoch: 0 }))).pipe(
        Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced("100 millis") }),
        Effect.timeoutOrElse({
          duration: "20 seconds",
          orElse: () => Effect.die(new Error("The start did not give up")),
        }),
      ),
    )
    expect((await runs.row(found.brainId)).binding).toBeNull()
    await current.dispose()
  })

  test("a run that Ren stopped while the brain booted continues after Ren starts again, on the same sandbox", async () => {
    const brainId = await runs.newBrain()
    const first = await runs.ren({ keepBrains: true })
    await first.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(brainId)))
    const booting = await runs.reaches(brainId, "booting")
    await first.dispose()
    const second = await runs.ren()
    await second.runPromise(Effect.void)
    const ready = await runs.reaches(brainId, "ready")
    expect(ready.binding).toEqual(booting.binding)
    const sandboxes = await second.runPromise(
      Machines.defaultBrain.pipe(
        Effect.flatMap(MachineProvider.managed),
        Effect.flatMap((provider) => provider.life.list),
      ),
    )
    expect(sandboxes.filter((each) => each.id === brainId)).toHaveLength(1)
    await second.dispose()
  })

  test("a sandbox that is gone marks its brain's busy chats interrupted, and the brain is replaced with no access", async () => {
    const found = await runs.seeded()
    const current = await runs.ren({ lostEvery: "50 millis" })
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
    const ready = await runs.reaches(found.brainId, "ready")
    await runs.busy(found.sessionId)
    process.kill(-BrainRuns.pidOf(ready.binding), "SIGKILL")
    const replaced = await runs.replaced(found.brainId)
    expect([replaced.generation, await runs.outcome(found.sessionId)]).toEqual([2, "interrupted"])
    await current.dispose()
  })

  test("a brain that stops pulling while nobody uses it is checked, and its frozen sandbox is replaced with no access", async () => {
    const found = await runs.seeded()
    const current = await runs.ren({ lostEvery: "1 hour", config: { BRAIN_PULL_TIMEOUT: "3 seconds" } })
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
    const ready = await runs.reaches(found.brainId, "ready")
    await runs.busy(found.sessionId)
    process.kill(-BrainRuns.pidOf(ready.binding), "SIGSTOP")
    const replaced = await runs.replaced(found.brainId)
    expect([replaced.generation, await runs.outcome(found.sessionId)]).toEqual([2, "interrupted"])
    await current.dispose()
  })

  test("a failed brain whose retry time passed starts again with no access when a chat waits to continue", async () => {
    const found = await runs.seeded()
    const current = await runs.ren({ lostEvery: "1 hour", config: { BRAIN_PULL_TIMEOUT: "3 seconds" } })
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
    const ready = await runs.reaches(found.brainId, "ready")
    process.kill(-BrainRuns.pidOf(ready.binding), "SIGKILL")
    await runs.continueLater(found.sessionId)
    await runs.update(found.brainId, { phase: "failed", failures: 3, retry_at: new Date(Date.now() - 1000) })
    expect(await runs.reaches(found.brainId, "ready", { generation: 2 })).toMatchObject({ retries: 0, retry_at: null })
    await current.dispose()
  })

  test("a second lost sandbox within 30 minutes fails its brain's busy chats instead of interrupting them", async () => {
    const found = await runs.seeded()
    const current = await runs.ren({ lostEvery: "1 hour", config: { BRAIN_PULL_TIMEOUT: "3 seconds" } })
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
    const ready = await runs.reaches(found.brainId, "ready")
    await runs.busy(found.sessionId)
    await runs.update(found.brainId, { lost_at: new Date(Date.now() - 60_000) })
    process.kill(-BrainRuns.pidOf(ready.binding), "SIGSTOP")
    // oxlint-disable-next-line ren/no-comments -- No chat continues on it, so Ren makes no next machine.
    await runs.reaches(found.brainId, "creating", { generation: 2 })
    expect(await runs.outcome(found.sessionId)).toBe("failed")
    await current.dispose()
  })

  test("a call that finds its brain's sandbox gone ends its generation, for providers without lost events", async () => {
    const found = await runs.seeded()
    const current = await runs.ren({ lostEvery: "1 hour" })
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
    const ready = await runs.reaches(found.brainId, "ready")
    process.kill(-BrainRuns.pidOf(ready.binding), "SIGKILL")
    const failed = await current.runPromise(
      Brains.Service.use((host) =>
        host.send({
          sessionId: found.sessionId,
          messageId: Session.MessageID.create(),
          prompt: { text: "hello" },
          delivery: "steer",
          sender: { userId: "user_1" },
        }),
      ).pipe(Effect.flip, ChannelFixture.quickly),
    )
    expect(failed._tag).toBe("BrainUnavailable")
    expect((await runs.row(found.brainId)).generation).toBe(2)
    await current.dispose()
  })

  test("cleanup destroys the sandbox of a brain with all chats archived or its space archived, and keeps the others", async () => {
    const current = await runs.ren()
    const brains = await Promise.all([runs.seeded(), runs.seeded(), runs.seeded()])
    await Promise.all(
      brains.map((found) =>
        current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId))),
      ),
    )
    const pids = await Promise.all(
      brains.map((found) => runs.reaches(found.brainId, "ready").then((ready) => BrainRuns.pidOf(ready.binding))),
    )
    const archivedChats = brains[0]
    const archivedSpace = brains[1]
    await runs.busy(archivedChats.sessionId)
    await runs.archive("session", archivedChats)
    await runs.archive("space", archivedSpace)
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.cleanup))
    expect(pids.map(BrainRuns.isAlive)).toEqual([false, false, true])
    expect((await runs.row(archivedChats.brainId)).binding).toBeNull()
    expect(await runs.continuing(archivedChats.sessionId)).toEqual([])
    expect((await runs.row(archivedSpace.brainId)).binding).toBeNull()
    await current.dispose()
  })

  test("a chat that comes while the cleanup ends the machine of its brain gets the next one", async () => {
    const current = await runs.ren()
    const found = await runs.seeded()
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
    await runs.reaches(found.brainId, "ready")
    await runs.archive("session", found)
    const cleaning = Promise.withResolvers<void>()
    await runs.database.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`select id from machine where id = ${Machine.ofBrain(found.brainId)} for update`
            void current
              .runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.cleanup))
              .then(cleaning.resolve, cleaning.reject)
            yield* sql<{ readonly waiting: number }>`
              select count(*)::int as waiting from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'
            `.pipe(
              Effect.repeat({
                until: (rows) => (rows.at(0)?.waiting ?? 0) >= 1,
                schedule: Schedule.spaced("5 millis"),
              }),
            )
            yield* sql`update agent_session set archived_at = null where id = ${found.sessionId}`
          }),
        )
      }),
    )
    await cleaning.promise
    expect((await runs.reaches(found.brainId, "ready")).generation).toBe(2)
    await current.dispose()
  })

  test("a start for a failed brain gives up, and Retry with the first message starts the chat", async () => {
    const found = await runs.seeded()
    const current = await runs.ren()
    await runs.update(found.brainId, {
      phase: "failed",
      failures: 3,
      failure: "the template is broken",
      run_epoch: 1,
    })
    const script = BrainRuns.stub.script({ reply: "started" })
    const input = {
      sessionId: found.sessionId,
      harness: "opencode" as const,
      interactive: false,
      initialMessage: {
        messageId: Session.MessageID.create(),
        prompt: { text: `${script.marker} hello` },
        sender: { userId: "user_1" },
      },
    }
    const placement = { organizationId: found.organizationId, spaceId: found.spaceId, brainId: found.brainId }
    await current.runPromise(Brains.Service.use((host) => host.start(input, placement)))
    await current.runPromise(
      Brains.StartRun.poll(await Effect.runPromise(Brains.StartRun.executionId({ input, placement, epoch: 1 }))).pipe(
        Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced("100 millis") }),
        Effect.timeoutOrElse({
          duration: "20 seconds",
          orElse: () => Effect.die(new Error("The start did not give up")),
        }),
      ),
    )
    await current.runPromise(Brains.Service.use((host) => host.retry(found.sessionId)))
    await current.runPromise(Brains.Service.use((host) => host.start(input, placement)))
    await script.called(1)
    await current.dispose()
  })

  test("an open chat whose brain failed starts at the retry time without a Retry, and its first message runs once", async () => {
    const found = await runs.seeded()
    const current = await runs.ren()
    const script = BrainRuns.stub.script({ reply: "started" })
    const input = {
      sessionId: found.sessionId,
      harness: "opencode" as const,
      interactive: true,
      initialMessage: {
        messageId: Session.MessageID.create(),
        prompt: { text: `${script.marker} hello` },
        sender: { userId: found.creatorId },
      },
    }
    await runs.database.runPromise(
      Effect.flatMap(Database.Service, (database) =>
        database.db
          .update(Database.Schema.agent_session)
          .set({ start_input: Schema.encodeSync(Session.StartInput)(input) })
          .where(eq(Database.Schema.agent_session.id, found.sessionId)),
      ),
    )
    await runs.update(found.brainId, {
      phase: "failed",
      failures: 3,
      failure: "the provider is down",
      retry_at: new Date(Date.now() + 60 * 60_000),
      run_epoch: 1,
    })
    const placement = { organizationId: found.organizationId, spaceId: found.spaceId, brainId: found.brainId }
    const access = Effect.flatMap(Brains.Service, (host) =>
      host.access(found.sessionId, { userId: found.creatorId, memberId: Auth.MemberID.create() }),
    )
    await current.runPromise(Brains.Service.use((host) => host.start(input, placement)))
    await current.runPromise(
      Brains.StartRun.poll(await Effect.runPromise(Brains.StartRun.executionId({ input, placement, epoch: 1 }))).pipe(
        Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced("100 millis") }),
        Effect.timeout("20 seconds"),
      ),
    )
    expect(await current.runPromise(access)).toMatchObject({ status: "failed" })
    await runs.update(found.brainId, { retry_at: new Date(Date.now() - 1000) })
    await current.runPromise(
      access.pipe(
        Effect.repeat({ until: (answer) => answer.status === "ready", schedule: Schedule.spaced("200 millis") }),
        Effect.timeout("60 seconds"),
      ),
    )
    await script.called(1)
    await current.runPromise(access)
    expect(script.calls).toHaveLength(1)
    await current.dispose()
  })

  test("a brain waits for capacity without counting a failure, and starts once a sandbox stops", async () => {
    const first = await runs.seeded()
    const second = await runs.seeded()
    const own = await mkdtemp(join(tmpdir(), "ren-core-brains-"))
    const current = await runs.ren({ maxRunning: 1, root: own })
    const lifecycle = (use: (lifecycle: BrainLifecycle.Interface) => Effect.Effect<unknown, unknown>) =>
      current.runPromise(BrainLifecycle.Service.use(use))
    await lifecycle((each) => each.ensure(first.brainId))
    const running = await runs.reaches(first.brainId, "ready")
    const waiting = await lifecycle((each) =>
      each.access(second.brainId).pipe(
        Effect.repeat({
          until: (access) => access._tag === "Capacity",
          schedule: Schedule.spaced("50 millis"),
        }),
        Effect.timeout("20 seconds"),
      ),
    )
    expect(waiting).toMatchObject({ _tag: "Capacity" })
    expect((await runs.row(second.brainId)).failures).toBe(0)
    process.kill(-BrainRuns.pidOf(running.binding), "SIGKILL")
    await runs.reaches(second.brainId, "ready")
    await current.dispose()
    await rm(own, { recursive: true, force: true })
  })

  test("a replace at a wake does not continue an idle chat whose inbox holds only Ren's notice", async () => {
    const found = await runs.seeded()
    await runs.notice(found.sessionId)
    const runtime = await runs.ren({ systemImage: "t2", config: { BRAIN_PULL_TIMEOUT: "1 hour" } })
    await runtime.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
    await runs.reaches(found.brainId, "ready")
    await runs.update(found.brainId, { image: "t1", keep_alive_until: new Date(Date.now() - 1000) })
    await runtime.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.access(found.brainId)))
    await runs.reaches(found.brainId, "ready", { generation: 2 })
    expect(await runs.continuing(found.sessionId)).toEqual([])
    await runtime.dispose()
  })

  test("a paused brain on an older build is replaced with the provider's build at its next access; a running one keeps its build", async () => {
    const paused = await runs.newBrain()
    const running = await runs.newBrain()
    const runtime = await runs.ren({ systemImage: "t2" })
    await runtime.runPromise(
      BrainLifecycle.Service.use((lifecycle) =>
        Effect.all([lifecycle.ensure(paused), lifecycle.ensure(running)], { discard: true }),
      ),
    )
    await Promise.all([runs.reaches(paused, "ready"), runs.reaches(running, "ready")])
    await runs.update(paused, { image: "t1", keep_alive_until: new Date(Date.now() - 1000) })
    await runs.update(running, { image: "t1" })
    await runtime.runPromise(
      BrainLifecycle.Service.use((lifecycle) =>
        Effect.all([lifecycle.access(paused), lifecycle.access(running)], { discard: true }),
      ),
    )
    const replaced = await Effect.runPromise(
      Effect.promise(() => runs.row(paused)).pipe(
        Effect.repeat({
          until: (found) => found.generation === 2 && found.phase === "ready",
          schedule: Schedule.spaced("100 millis"),
        }),
        Effect.timeoutOrElse({
          duration: "60 seconds",
          orElse: () => Effect.die(new Error("The brain was not replaced")),
        }),
      ),
    )
    expect([replaced.image, (await runs.row(running)).generation, (await runs.row(running)).image]).toEqual([
      "t2",
      1,
      "t1",
    ])
    await runtime.dispose()
  })

  test("a replaced brain takes the files of its chats along from its old machine, which then goes", async () => {
    const { brainId, sessionId } = await runs.seeded()
    // oxlint-disable-next-line ren/no-comments -- As at a real provider, the address that the brain uses for its own machine means nothing to Ren.
    const local = Effect.map(Host.local({ root: runs.root, systemImage: "t2" }), (provider) => {
      const brain = provider.brain
      if (brain?._tag !== "HasOwnHand") return provider
      const ownHand = (binding: Schema.Json) => Struct.assign(brain.ownHand(binding), { url: "http://127.0.0.1:9" })
      return Struct.assign(provider, { brain: { _tag: "HasOwnHand" as const, ownHand } })
    })
    const runtime = await runs.ren({ sandbox: Machines.layer([local]) })
    await runtime.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(brainId)))
    await runs.reaches(brainId, "ready")
    const folderOf = (generation: number) => join(runs.root, `${brainId}-${generation}`, "workspace", sessionId)
    await Bun.write(join(folderOf(1), "notes.md"), "the plan")
    await runs.update(brainId, { image: "t1", keep_alive_until: new Date(Date.now() - 1000) })
    await runtime.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.access(brainId)))
    await runs.reaches(brainId, "ready", { generation: 2 })
    await Effect.runPromise(
      Effect.promise(() => runs.row(brainId)).pipe(
        Effect.repeat({ until: (row) => !row.previous, schedule: Schedule.spaced("100 millis") }),
        Effect.timeout("60 seconds"),
      ),
    )
    expect(await Bun.file(join(folderOf(2), "notes.md")).text()).toBe("the plan")
    expect(await Bun.file(join(folderOf(1), "notes.md")).exists()).toBe(false)
    const notes = await runs.database.runPromise(
      Database.Service.use((database) =>
        database.db
          .select({ note: Database.Schema.session_note.note })
          .from(Database.Schema.session_note)
          .where(eq(Database.Schema.session_note.session_id, sessionId)),
      ),
    )
    expect(notes).toEqual([{ note: { type: "handReplaced", work: "moved" } }])
    await runtime.dispose()
  })

  test("an access after the app could not reach its brain asks the provider: a gone sandbox is replaced, a paused one wakes without a replace, a running one stays ready", async () => {
    const spans: Array<Tracer.NativeSpan> = []
    const counts = () =>
      ["new", "resume", "replace"].map(
        (kind) =>
          spans.filter((span) => span.name === "brain.run" && span.attributes.get("ren.brain.start_kind") === kind)
            .length,
      )
    // oxlint-disable-next-line ren/no-comments -- A run names its kind just after it writes ready, so the count can lag the row by a moment.
    const starts = (expected: ReadonlyArray<number>) =>
      Effect.runPromise(
        Effect.sync(counts).pipe(
          Effect.repeat({
            until: (found) => found.join() === expected.join(),
            schedule: Schedule.spaced("50 millis"),
          }),
          Effect.timeoutOrElse({ duration: "10 seconds", orElse: () => Effect.sync(counts) }),
        ),
      )
    const chats = await Promise.all([runs.seeded(), runs.seeded(), runs.seeded()])
    await runs.database.runPromise(
      Effect.gen(function* () {
        const db = yield* Database.Service
        yield* db.db
          .update(Database.Schema.agent_session)
          .set({ started_at: new Date() })
          .where(
            inArray(
              Database.Schema.agent_session.id,
              chats.map((chat) => chat.sessionId),
            ),
          )
      }),
    )
    const runtime = await runs.ren({
      lostEvery: "1 hour",
      tracer: Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options)
          spans.push(span)
          return span
        },
      }),
    })
    await runtime.runPromise(
      BrainLifecycle.Service.use((lifecycle) => Effect.forEach(chats, (chat) => lifecycle.ensure(chat.brainId))),
    )
    await Promise.all(chats.map((chat) => runs.reaches(chat.brainId, "ready")))
    const gone = chats[0]
    const asleep = chats[1]
    const running = chats[2]
    const started = await starts([3, 0, 0])
    process.kill(-BrainRuns.pidOf((await runs.row(gone.brainId)).binding), "SIGKILL")
    await runtime.runPromise(pause((await runs.row(asleep.brainId)).binding))
    const answers = await runtime.runPromise(
      Brains.Service.use((brains) =>
        Effect.forEach([gone, asleep, running], (chat) =>
          brains.access(
            chat.sessionId,
            { userId: chat.creatorId, memberId: Auth.MemberID.create() },
            { unreachable: true },
          ),
        ),
      ),
    )
    expect(answers.map((answer) => (answer.status === "starting" ? answer.phase : answer.status))).toEqual([
      "creating",
      "resuming",
      "ready",
    ])
    const woke = await runs.reaches(asleep.brainId, "ready")
    await runs.reaches(gone.brainId, "ready")
    expect([woke.generation, (await runs.row(running.brainId)).generation]).toEqual([1, 1])
    expect(started).toEqual([3, 0, 0])
    expect(await starts([3, 1, 1])).toEqual([3, 1, 1])
    await runtime.dispose()
  })

  test("an access after the app could not reach its brain asks the machine: a frozen one is replaced, one that runs keeps its brain that does not answer", async () => {
    const chats = await Promise.all([runs.seeded(), runs.seeded()])
    await runs.database.runPromise(
      Effect.gen(function* () {
        const db = yield* Database.Service
        yield* db.db
          .update(Database.Schema.agent_session)
          .set({ started_at: new Date() })
          .where(
            inArray(
              Database.Schema.agent_session.id,
              chats.map((chat) => chat.sessionId),
            ),
          )
      }),
    )
    const runtime = await runs.ren({ lostEvery: "1 hour" })
    await runtime.runPromise(
      BrainLifecycle.Service.use((lifecycle) => Effect.forEach(chats, (chat) => lifecycle.ensure(chat.brainId))),
    )
    await Promise.all(chats.map((chat) => runs.reaches(chat.brainId, "ready")))
    const frozen = chats[0]
    const stuck = chats[1]
    process.kill(-BrainRuns.pidOf((await runs.row(frozen.brainId)).binding), "SIGSTOP")
    const brain = BrainRuns.brainOf((await runs.row(stuck.brainId)).binding)
    process.kill(brain, "SIGSTOP")
    const answers = await runtime.runPromise(
      Brains.Service.use((brains) =>
        Effect.forEach(
          [frozen, stuck],
          (chat) =>
            brains.access(
              chat.sessionId,
              { userId: chat.creatorId, memberId: Auth.MemberID.create() },
              { unreachable: true },
            ),
          { concurrency: "unbounded" },
        ),
      ),
    )
    expect(answers.map((answer) => (answer.status === "starting" ? answer.phase : answer.status))).toEqual([
      "creating",
      "ready",
    ])
    const replaced = await Effect.runPromise(
      Effect.promise(() => runs.row(frozen.brainId)).pipe(
        Effect.repeat({
          until: (found) => found.phase === "ready" && found.generation === 2,
          schedule: Schedule.spaced("100 millis"),
        }),
        Effect.timeout("60 seconds"),
      ),
    )
    process.kill(brain, "SIGCONT")
    expect([replaced.generation, (await runs.row(stuck.brainId)).generation]).toEqual([2, 1])
    await runtime.dispose()
  })

  test("a push makes an awake brain pull without extending its keep-alive, leaves a paused one paused, and a down one costs at most 2 s (HR12)", async () => {
    const chats = await Promise.all([runs.seeded(), runs.seeded(), runs.seeded()])
    const runtime = await runs.ren({ lostEvery: "1 hour" })
    await runtime.runPromise(
      BrainLifecycle.Service.use((lifecycle) => Effect.forEach(chats, (chat) => lifecycle.ensure(chat.brainId))),
    )
    await Promise.all(chats.map((chat) => runs.reaches(chat.brainId, "ready")))
    const awake = chats[0]
    const asleep = chats[1]
    const down = chats[2]
    const pausedBinding = (await runs.row(asleep.brainId)).binding
    await runtime.runPromise(pause(pausedBinding))
    await runs.update(asleep.brainId, { keep_alive_until: new Date(Date.now() - 1000) })
    process.kill(-BrainRuns.pidOf((await runs.row(down.brainId)).binding), "SIGSTOP")
    const pulledAt = (brainId: Brain.ID) =>
      Effect.promise(() => runs.row(brainId)).pipe(
        Effect.flatMap((found) =>
          BrainClient.Service.use((client) =>
            client.brain({
              brainId,
              generation: found.generation,
              organizationId: found.organization_id,
              url: found.url ?? "",
              keyIds: found.key_ids,
              egress: found.egress,
            }),
          ),
        ),
        Effect.flatMap((client) => client.brain["brain.state"]()),
        Effect.map((state) => (state.pulledAt ? DateTime.toEpochMillis(state.pulledAt) : 0)),
        Effect.orDie,
      )
    const first = await runtime.runPromise(pulledAt(awake.brainId))
    const before = await runs.row(awake.brainId)
    const started = Date.now()
    await runtime.runPromise(
      BrainHost.Service.use((host) =>
        Effect.forEach([awake, asleep, down], (chat) => host.notify(chat.brainId), { concurrency: "unbounded" }),
      ),
    )
    expect(Date.now() - started).toBeLessThan(2500)
    await runtime.runPromise(
      pulledAt(awake.brainId).pipe(
        Effect.repeat({ until: (at) => at > first, schedule: Schedule.spaced("50 millis") }),
        Effect.timeout("5 seconds"),
      ),
    )
    expect((await runs.row(awake.brainId)).keep_alive_until).toEqual(before.keep_alive_until)
    expect(
      await runtime.runPromise(
        Machines.defaultBrain.pipe(
          Effect.flatMap(MachineProvider.managed),
          Effect.flatMap((provider) => Effect.orDie(provider.life.status(pausedBinding))),
        ),
      ),
    ).toBe("paused")
    await runtime.dispose()
  })

  test("Ren started at a new address tells each running brain, and the brain's next pull reaches it without a replace", async () => {
    const brainId = await runs.newBrain()
    const first = await runs.ren({ keepBrains: true })
    await first.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(brainId)))
    await runs.reaches(brainId, "ready")
    await first.dispose()
    const moved = await Effect.runPromise(Host.freePort)
    const pulled = Promise.withResolvers<void>()
    const second = await runs.ren({
      port: moved,
      around: (endpoint, effect) =>
        endpoint === "pull" ? effect.pipe(Effect.ensuring(Effect.sync(() => pulled.resolve()))) : effect,
    })
    await second.runPromise(BrainLifecycle.Service.use(() => Effect.void))
    await pulled.promise
    expect((await runs.row(brainId)).generation).toBe(1)
    await second.dispose()
  })

  test("a wake that is not confirmed in time leaves a brain that still answers ready, and does not replace it", async () => {
    const brainId = await runs.newBrain()
    const first = await runs.ren({ keepBrains: true })
    await first.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(brainId)))
    await runs.reaches(brainId, "ready")
    await first.dispose()
    await runs.update(brainId, { keep_alive_until: new Date(Date.now() - 1000) })
    const stalled = await runs.ren({
      config: { BRAIN_WAKE_TIMEOUT: "2 seconds" },
      around: (endpoint, effect) => (endpoint === "pull" ? Effect.never : effect),
    })
    await stalled.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.access(brainId)))
    await runs.reaches(brainId, "waking")
    const ready = await runs.reaches(brainId, "ready")
    expect(ready.generation).toBe(1)
    await stalled.dispose()
  })

  test("a booted brain that cannot reach Ren is not ready: it fails with a reason that names Ren, not ready forever", async () => {
    const brainId = await runs.newBrain()
    const cut = await runs.ren({
      config: { BRAIN_BOOT_TIMEOUT: "3 seconds" },
      around: (endpoint, effect) => (endpoint === "pull" ? Effect.never : effect),
    })
    await cut.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(brainId)))
    expect(await runs.reaches(brainId, "failed")).toMatchObject({
      failures: 3,
      failure: expect.stringContaining("did not reach Ren"),
    })
    await cut.dispose()
  })

  test("a brain created behind an egress that this Ren no longer runs is replaced at its resume, not left without keys", async () => {
    const brainId = await runs.newBrain()
    const current = await runs.ren()
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(brainId)))
    expect(await runs.reaches(brainId, "ready")).toMatchObject({ generation: 1, egress: false })
    await runs.update(brainId, { egress: true, phase: "resuming" })
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(brainId)))
    const replaced = await Effect.runPromise(
      Effect.promise(() => runs.row(brainId)).pipe(
        Effect.repeat({
          until: (found) => found.phase === "ready" && found.generation === 2,
          schedule: Schedule.spaced("100 millis"),
        }),
        Effect.timeout("60 seconds"),
      ),
    )
    expect(replaced).toMatchObject({ generation: 2, egress: false })
    await current.dispose()
  })

  test("a shutdown of an awake brain retires its generation, destroys its machine, and leaves it stopped until new work", async () => {
    const found = await runs.seeded()
    const current = await runs.ren()
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
    await runs.reaches(found.brainId, "ready")
    const problems = await current.runPromise(
      BrainLifecycle.Service.use((lifecycle) => lifecycle.stop(found.brainId, "shutdown")),
    )
    const listed = await current.runPromise(
      Machines.defaultBrain.pipe(
        Effect.flatMap(MachineProvider.managed),
        Effect.flatMap((provider) => provider.life.list.pipe(Effect.orDie)),
      ),
    )
    const access = await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.access(found.brainId)))
    expect({
      problems,
      row: await runs.row(found.brainId),
      listed: listed.filter((each) => each.id === found.brainId),
      access: access._tag,
    }).toMatchObject({
      problems: [],
      row: { generation: 2, phase: "stopped", binding: null },
      listed: [],
      access: "Stopped",
    })
    await current.dispose()
  })

  test("a brain that an older Ren made without an executor is replaced at its resume, and the new one can be the hand of a chat", async () => {
    const found = await runs.seeded()
    const current = await runs.ren()
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
    expect(await runs.reaches(found.brainId, "ready")).toMatchObject({ generation: 1, hand_placement: "colocated" })
    await runs.database.runPromise(
      Effect.flatMap(Database.Service, (db) =>
        db.db
          .update(Database.Schema.brain)
          .set({ hand_placement: "remote" })
          .where(eq(Database.Schema.brain.id, found.brainId)),
      ),
    )
    await runs.update(found.brainId, { phase: "resuming" })
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
    expect(await runs.reaches(found.brainId, "ready", { generation: 2 })).toMatchObject({
      generation: 2,
      hand_placement: "colocated",
    })
    await current.dispose()
  })

  test("a brain boots on its space's brain template: its image and its config", async () => {
    const found = await runs.seeded()
    const brainTemplate = await runs.database.runPromise(
      Effect.gen(function* () {
        const db = yield* Database.Service
        const id = yield* Seed.machineTemplate(found.organizationId, { provider: "local" })
        yield* db.db
          .update(Database.Schema.machine_template)
          .set({ image: "brain-image", image_config: { label: "brain" }, build_status: "ready" })
          .where(eq(Database.Schema.machine_template.id, id))
        yield* db.db
          .update(Database.Schema.space)
          .set({
            hand_placement: "remote",
            hand_template_id: yield* Seed.machineTemplate(found.organizationId),
            brain_template_id: id,
          })
          .where(eq(Database.Schema.space.id, found.spaceId))
        return id
      }),
    )
    const scope = await Effect.runPromise(Scope.make())
    const bucket = await Effect.runPromise(TestBundles.bucket.pipe(Scope.provide(scope)))
    const parts = Bundle.kinds.map((kind) => ({ kind, version: "1".repeat(16), sha256: "a".repeat(64) }))
    const bundles = Bundle.legacy.map((kind) => ({ kind, version: "2".repeat(16), sha256: "b".repeat(64) }))
    await Effect.runPromise(bucket.put(Bundle.manifestKey, JSON.stringify({ parts, bundles })))
    const current = await runs.ren({ systemImage: "base:new", config: bucket.config })
    try {
      await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
      expect(await runs.reaches(found.brainId, "ready")).toMatchObject({
        hand_placement: "colocated",
        image: "brain-image",
        template_id: brainTemplate,
        image_template: { machineTemplateId: brainTemplate, config: { label: "brain" } },
        bundles: { brain: "2".repeat(16), executor: "2".repeat(16), dependencies: "2".repeat(16) },
      })
    } finally {
      await current.dispose()
      await Effect.runPromise(Scope.close(scope, Exit.void))
    }
  })

  test("a brain made before Ren served bundles is replaced once at its wake, with no update it cannot take, and the new one runs the current bundles", async () => {
    const spans: Array<Tracer.NativeSpan> = []
    const brainId = await runs.newBrain()
    const scope = await Effect.runPromise(Scope.make())
    const bucket = await Effect.runPromise(TestBundles.bucket.pipe(Scope.provide(scope)))
    const original = await runs.ren({ keepBrains: true })
    await original.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(brainId)))
    expect(await runs.reaches(brainId, "ready")).toMatchObject({ generation: 1, bundles: null })
    await original.dispose()
    const current = await runs.ren({
      config: bucket.config,
      tracer: Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options)
          spans.push(span)
          return span
        },
      }),
    })
    const versions = {
      starter: "4444444444444444",
      dependencies: "1111111111111111",
      claude: "5555555555555555",
      brain: "2222222222222222",
      executor: "3333333333333333",
    }
    await Effect.runPromise(
      bucket.publish(Bundle.kinds.map((kind) => ({ kind, version: versions[kind], sha256: "a".repeat(64) }))),
    )
    await runs.update(brainId, { phase: "resuming" })
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(brainId)))
    expect(await runs.reaches(brainId, "ready", { generation: 2 })).toMatchObject({ bundles: versions })
    await runs.update(brainId, { phase: "resuming" })
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(brainId)))
    expect(await runs.reaches(brainId, "ready")).toMatchObject({ generation: 2 })
    expect(spans.filter((span) => span.attributes.get("url.path") === "/ren/update")).toHaveLength(0)
    await current.dispose()
    await Effect.runPromise(Scope.close(scope, Exit.void))
  })

  test("an update that brings npm packages or claude may take longer than a boot, and one that brings only the brain may not", async () => {
    const scope = await Effect.runPromise(Scope.make())
    const bucket = await Effect.runPromise(TestBundles.bucket.pipe(Scope.provide(scope)))
    const parts = Bundle.kinds.map((kind, index) => ({
      kind,
      version: `${index}`.repeat(16),
      sha256: "a".repeat(64),
    }))
    const versions = Bundle.versionsOf(parts)
    await Effect.runPromise(bucket.publish(parts))
    const answers = Promise.withResolvers<void>()
    // oxlint-disable-next-line ren/no-comments -- A brain that holds its update until `answers`, with older code of one kind. It tells when the update came, and when Ren gave up on it.
    const updating = async (old: Bundle.Kind) => {
      const brainId = await runs.newBrain()
      const came = Promise.withResolvers<void>()
      const gaveUp = Promise.withResolvers<"gave up">()
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        fetch: async (request) => {
          const path = new URL(request.url).pathname
          if (path === "/ren/state")
            return Response.json({
              brain: brainId,
              generation: 1,
              version: `${Bundle.treeOf(parts, "brain")}-${versions.starter}-${versions.claude}-${Bundle.treeOf(parts, "executor")}-${versions.starter}`,
              isOpen: true,
              holders: 0,
              waitingSince: null,
              nextReconcileAt: null,
              pulledAt: null,
            })
          if (path !== "/ren/update") return new Response(null, { status: 204 })
          request.signal.addEventListener("abort", () => gaveUp.resolve("gave up"))
          came.resolve()
          await answers.promise
          return new Response(null, { status: 204 })
        },
      })
      await Effect.runPromise(
        Scope.addFinalizer(
          scope,
          Effect.promise(() => server.stop(true)),
        ),
      )
      await runs.update(brainId, {
        phase: "updating",
        url: server.url.origin,
        bundles: { ...versions, [old]: "f".repeat(16) },
      })
      await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(brainId)))
      await came.promise
      return { brainId, gaveUp: gaveUp.promise }
    }
    const current = await runs.ren({ config: { ...bucket.config, BRAIN_BOOT_TIMEOUT: "500 millis" } })
    const big = [await updating("dependencies"), await updating("claude")]
    const small = await updating("brain")
    expect(await Promise.race([...big.map((each) => each.gaveUp.then(() => "a big one")), small.gaveUp])).toBe(
      "gave up",
    )
    answers.resolve()
    for (const each of big) {
      // oxlint-disable-next-line no-await-in-loop -- both brains are updating already
      expect(await runs.reaches(each.brainId, "ready")).toMatchObject({ generation: 1, bundles: versions })
    }
    await current.dispose()
    await Effect.runPromise(Scope.close(scope, Exit.void))
  })

  test("a cold boot waits for the starter and executor that the image was asked to run", async () => {
    const brainId = await runs.newBrain()
    const current = await runs.ren()
    const versions = {
      starter: "a".repeat(16),
      dependencies: "d".repeat(16),
      brain: "b".repeat(16),
      executor: "e".repeat(16),
      claude: "c".repeat(16),
    }
    let reads = 0
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => {
        reads++
        const tree = `${versions.brain}-${versions.dependencies}`
        const version =
          reads === 1
            ? tree
            : `${tree}-${versions.starter}-${versions.claude}-${versions.executor}-${versions.dependencies}-${versions.starter}`
        return Response.json({
          brain: brainId,
          generation: 1,
          version,
          isOpen: true,
          holders: 0,
          waitingSince: null,
          nextReconcileAt: null,
        })
      },
    })
    try {
      await runs.update(brainId, { phase: "booting", image: "base:new", url: server.url.origin, bundles: versions })
      await current.runPromise(BrainLifecycle.Service.use((service) => service.ensure(brainId)))
      await runs.reaches(brainId, "ready")
      expect(reads).toBeGreaterThan(1)
    } finally {
      await current.dispose()
      await server.stop(true)
    }
  })

  test.each([false, true])(
    "an old process cannot confirm an update, including replay of the recorded release: %s",
    async (replay) => {
      const scope = await Effect.runPromise(Scope.make())
      const bucket = await Effect.runPromise(TestBundles.bucket.pipe(Scope.provide(scope)))
      const parts = Bundle.kinds.map((kind, index) => ({
        kind,
        version: String(index).repeat(16),
        sha256: "a".repeat(64),
      }))
      await Effect.runPromise(bucket.publish(parts))
      const versions = Bundle.versionsOf(parts)
      const brainId = await runs.newBrain()
      const old = replay ? versions : { ...versions, claude: "e".repeat(16), starter: "f".repeat(16) }
      const seen = Promise.withResolvers<string>()
      const current = await runs.ren({ config: bucket.config })
      let probes = 0
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => {
          const path = new URL(request.url).pathname
          if (path === "/ren/wake") seen.resolve("woke too soon")
          if (path !== "/ren/state") return new Response(null, { status: 204 })
          probes++
          if (probes === 2) seen.resolve((await runs.row(brainId)).bundles?.starter ?? "")
          const tree = Bundle.treeOf(parts, "brain")
          const version =
            probes === 1
              ? tree
              : `${tree}-${versions.starter}-${versions.claude}-${Bundle.treeOf(parts, "executor")}-${versions.starter}`
          return Response.json({
            brain: brainId,
            generation: probes === 2 ? 2 : 1,
            version,
            isOpen: true,
            holders: 0,
            waitingSince: null,
            nextReconcileAt: null,
            pulledAt: null,
          })
        },
      })
      try {
        await runs.update(brainId, { phase: "updating", url: server.url.origin, bundles: old })
        await current.runPromise(BrainLifecycle.Service.use((service) => service.ensure(brainId)))
        expect(await seen.promise).toBe(old.starter)
        expect(await runs.reaches(brainId, "ready")).toMatchObject({ generation: 1, bundles: versions })
        expect(probes).toBeGreaterThanOrEqual(3)
      } finally {
        await current.dispose()
        await server.stop(true)
        await Effect.runPromise(Scope.close(scope, Exit.void))
      }
    },
  )

  test("an older worker marked a launch ready without recording the downloads; the next wake recovers them, also when the first probe gets an error", async () => {
    const scope = await Effect.runPromise(Scope.make())
    const bucket = await Effect.runPromise(TestBundles.bucket.pipe(Scope.provide(scope)))
    const parts = Bundle.kinds.map((kind, index) => ({
      kind,
      version: String(index).repeat(16),
      sha256: "a".repeat(64),
    }))
    await Effect.runPromise(bucket.publish(parts))
    const versions = Bundle.versionsOf(parts)
    const id = await runs.newBrain()
    const current = await runs.ren({ config: bucket.config })
    let probes = 0
    const updates: Array<ReadonlyArray<Bundle.Kind>> = []
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        if (new URL(request.url).pathname === "/ren/update") {
          const payload = Schema.decodeUnknownSync(Schema.Struct({ bundles: Schema.Array(Bundle.Download) }))(
            await request.json(),
          )
          updates.push(payload.bundles.map((part) => part.kind))
        }
        if (new URL(request.url).pathname !== "/ren/state") return new Response(null, { status: 204 })
        probes++
        if (probes === 1) return new Response(null, { status: 500 })
        const version = updates.length
          ? Bundle.treeOf(parts, "brain")
          : `${Bundle.treeOf(parts, "brain")}-${versions.starter}-${versions.claude}-${Bundle.treeOf(parts, "executor")}-${versions.starter}`
        return Response.json({
          brain: id,
          generation: 1,
          version,
          isOpen: true,
          holders: 0,
          waitingSince: null,
          nextReconcileAt: null,
        })
      },
    })
    try {
      await current.runPromise(BrainLifecycle.Service.use((service) => service.ensure(id)))
      const ready = await runs.reaches(id, "ready")
      const binding = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(ready.binding)
      await runs.update(id, {
        phase: "resuming",
        binding: {
          ...binding,
          port: Number(server.url.port),
          launch: { image: "base:new", format: "current", versions },
        },
        bundles: null,
      })
      await current.runPromise(BrainLifecycle.Service.use((service) => service.ensure(id)))
      expect(await runs.reaches(id, "ready")).toMatchObject({ generation: 1, bundles: versions })
      expect(probes).toBeGreaterThan(0)
      expect(updates).toEqual([])
      const bundles = parts.filter((part) => part.kind !== "starter" && part.kind !== "claude")
      const legacyServer = {
        revision: 5,
        sha256: new Bun.CryptoHasher("sha256").update(JSON.stringify(bundles)).digest("hex"),
      }
      await Effect.runPromise(
        bucket.put(Bundle.manifestKey, JSON.stringify({ parts, bundles, legacyServer, partsRun: 5, legacyRun: 6 })),
      )
      await runs.update(id, { phase: "resuming" })
      await current.runPromise(BrainLifecycle.Service.use((service) => service.ensure(id)))
      expect(await runs.reaches(id, "ready")).toMatchObject({ generation: 1, bundles: Bundle.versionsOf(bundles) })
      expect(updates).toEqual([Bundle.legacy])
    } finally {
      await current.dispose()
      await server.stop(true)
      await Effect.runPromise(Scope.close(scope, Exit.void))
    }
  })

  test("a malformed release stops after three attempts without retiring the working machine", async () => {
    const scope = await Effect.runPromise(Scope.make())
    const bucket = await Effect.runPromise(TestBundles.bucket.pipe(Scope.provide(scope)))
    await Effect.runPromise(
      bucket.publish(Bundle.kinds.map((kind) => ({ kind, version: "1".repeat(16), sha256: "a".repeat(64) }))),
    )
    const current = await runs.ren({ config: bucket.config })
    const brainId = await runs.newBrain()
    try {
      await current.runPromise(BrainLifecycle.Service.use((service) => service.ensure(brainId)))
      const binding = (await runs.reaches(brainId, "ready")).binding
      await Effect.runPromise(bucket.put(Bundle.manifestKey, JSON.stringify({ parts: [] })))
      await runs.update(brainId, { phase: "updating" })
      await current.runPromise(BrainLifecycle.Service.use((service) => service.ensure(brainId)))
      expect(await runs.reaches(brainId, "failed")).toMatchObject({
        binding,
        generation: 1,
        failures: 3,
        failure: expect.stringContaining("current.json"),
      })
    } finally {
      await current.dispose()
      await Effect.runPromise(Scope.close(scope, Exit.void))
    }
  })

  test("a brain that refuses a download with a wrong checksum keeps its machine and goes on with its old code", async () => {
    const scope = await Effect.runPromise(Scope.make())
    const bucket = await Effect.runPromise(TestBundles.bucket.pipe(Scope.provide(scope)))
    const parts = Bundle.kinds.map((kind) => ({ kind, version: "1".repeat(16), sha256: "a".repeat(64) }))
    await Effect.runPromise(bucket.publish(parts))
    const current = await runs.ren({ config: bucket.config })
    const brainId = await runs.newBrain()
    const old = { ...Bundle.versionsOf(parts), brain: "0".repeat(16) }
    let updates = 0
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname
        if (path === "/ren/update") {
          updates++
          return Response.json(
            { _tag: "BrainRejectedError", message: "The bundle brain does not match its sha256" },
            { status: 422 },
          )
        }
        if (path !== "/ren/state") return new Response(null, { status: 204 })
        return Response.json({
          brain: brainId,
          generation: 1,
          version: `${old.brain}-${old.dependencies}-${old.starter}-${old.claude}-${Bundle.treeOf(parts, "executor")}-${old.starter}`,
          isOpen: true,
          holders: 0,
          waitingSince: null,
          nextReconcileAt: null,
          pulledAt: null,
        })
      },
    })
    try {
      await current.runPromise(BrainLifecycle.Service.use((service) => service.ensure(brainId)))
      const made = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(
        (await runs.reaches(brainId, "ready")).binding,
      )
      const binding = { ...made, port: Number(server.url.port) }
      const wake = async () => {
        await runs.update(brainId, { phase: "resuming", url: server.url.origin })
        await current.runPromise(BrainLifecycle.Service.use((service) => service.ensure(brainId)))
        return runs.reaches(brainId, "ready")
      }
      await runs.update(brainId, { binding, bundles: old })
      expect(await wake()).toMatchObject({ generation: 1, binding, bundles: old })
      expect(updates).toBe(3)
      expect(await wake()).toMatchObject({ generation: 1, binding, bundles: old })
      expect(updates).toBe(3)
      expect(BrainRuns.isAlive(BrainRuns.pidOf(binding))).toBe(true)
    } finally {
      await current.dispose()
      await server.stop(true)
      await Effect.runPromise(Scope.close(scope, Exit.void))
    }
  })

  test.each([false, true])("a new image upgrades its legacy brain in place, already upgraded: %s", async (upgraded) => {
    const scope = await Effect.runPromise(Scope.make())
    const bucket = await Effect.runPromise(TestBundles.bucket.pipe(Scope.provide(scope)))
    const parts = Bundle.kinds.map((kind, index) => ({
      kind,
      version: String(index).repeat(16),
      sha256: "a".repeat(64),
    }))
    const bundles = Bundle.legacy.map((kind) => ({ kind, version: "e".repeat(16), sha256: "b".repeat(64) }))
    await Effect.runPromise(bucket.put(Bundle.manifestKey, JSON.stringify({ parts, bundles })))
    const versions = Bundle.versionsOf(parts)
    const brainId = await runs.newBrain()
    const calls: Array<ReadonlyArray<string>> = []
    let unavailable = upgraded ? 3 : 0
    const current = await runs.ren({ config: bucket.config, systemImage: "base:new" })
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const path = new URL(request.url).pathname
        if (path === "/ren/update") {
          if (unavailable > 0) {
            unavailable--
            return new Response(null, { status: 503 })
          }
          const body = await request.json()
          const kinds = body.bundles.map((part: Bundle.Info) => part.kind)
          calls.push(kinds)
          if (!upgraded && calls.length === 1 && kinds.includes("starter")) return new Response(null, { status: 400 })
        }
        if (path !== "/ren/state") return new Response(null, { status: 204 })
        const tree = Bundle.treeOf(parts, "brain")
        const starter = upgraded && !calls.length ? "f".repeat(16) : versions.starter
        const legacy = calls.length ? tree : Bundle.treeOf(bundles, "brain")
        const version =
          !upgraded && calls.length < 2
            ? legacy
            : `${tree}-${starter}-${versions.claude}-${Bundle.treeOf(parts, "executor")}-${starter}`
        return Response.json({
          brain: brainId,
          generation: 1,
          version,
          isOpen: true,
          holders: 0,
          waitingSince: null,
          nextReconcileAt: null,
          pulledAt: null,
        })
      },
    })
    try {
      await runs.update(brainId, {
        phase: "updating",
        image: "base:new",
        url: server.url.origin,
        bundles: Bundle.versionsOf(bundles),
      })
      await current.runPromise(BrainLifecycle.Service.use((service) => service.ensure(brainId)))
      expect(await runs.reaches(brainId, "ready")).toMatchObject({ generation: 1, bundles: versions })
      expect(calls).toEqual(upgraded ? [Bundle.kinds] : [Bundle.legacy, Bundle.kinds])
    } finally {
      await current.dispose()
      await server.stop(true)
      await Effect.runPromise(Scope.close(scope, Exit.void))
    }
  })
})

// oxlint-disable-next-line ren/no-comments -- Live: calls E2B with the development key. script/test.ts removes E2B_ variables, so run it with `E2B_API_KEY=… bun test test/brain-lifecycle.slow.test.ts -t E2B`.
describe.skipIf(!process.env.E2B_API_KEY)("an E2B brain", () => {
  test("E2B: a template tag that E2B does not have fails with the tag in the reason, and the third failure gives failed (G4, E81)", async () => {
    const found = await runs.seeded()
    const current = await runs.ren({
      sandbox: Machines.layer([E2BSandbox.provider]),
      config: {
        E2B_API_KEY: process.env.E2B_API_KEY ?? "",
        E2B_TEMPLATE: "ren-brain-dev:0000000000000000",
        E2B_VCPU_SECOND_MICRO_USD: "14",
        E2B_GIB_SECOND_MICRO_USD: "4.5",
      },
    })
    await current.runPromise(BrainLifecycle.Service.use((lifecycle) => lifecycle.ensure(found.brainId)))
    await runs.reaches(found.brainId, "failed")
    expect(await runs.row(found.brainId)).toMatchObject({
      failures: 3,
      failure: expect.stringContaining("tag '0000000000000000' does not exist"),
    })
    await current.dispose()
  })
})
