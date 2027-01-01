import { describe, expect, setDefaultTimeout } from "bun:test"
import { brainTokenHeader } from "@ren/brain-api/brain-api"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Session } from "@ren/schema/session"
import { SessionFiles } from "@ren/schema/session-files"
import { SpaceChanges } from "@ren/schema/space-changes"
import { and, eq, inArray, sql } from "drizzle-orm"
import {
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  Layer,
  Logger,
  Option,
  Redacted,
  Schedule,
  Schema,
  Scope,
  Struct,
} from "effect"
import { SqlClient } from "effect/sql"
import { Access } from "../src/access.js"
import { BrainClient } from "../src/brain-client.js"
import { BrainErase } from "../src/brain-erase.js"
import { BrainHost } from "../src/brain-host.js"
import { Machines } from "../src/machines.js"
import { BrainRegistry } from "../src/brain-registry.js"
import { Brains } from "../src/brains.js"
import { EgressControl } from "../src/egress-control.js"
import { HandChoices } from "../src/hand-choices.js"
import { MachineProvider } from "../src/machine-provider.js"
import { MachineTemplates } from "../src/machine-templates.js"
import { Onboarding } from "../src/onboarding.js"
import { SessionRunner } from "../src/session/runner.js"
import { SpaceBrain } from "../src/space-brain.js"
import { Space } from "../src/space.js"
import { Configured } from "./lib/configured.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Seed } from "./lib/seed.js"

setDefaultTimeout(60_000)

const it = testEffect(Testing.layer)

const alpha = MachineProvider.ID.make("alpha")
const beta = MachineProvider.ID.make("beta")
const gone = MachineProvider.ID.make("gone")
const cloudflare = MachineProvider.ID.make("cloudflare")

const tables = Database.Schema

type Call = {
  readonly host: string
  readonly brain: string
  readonly generation: number
  readonly call: "start" | "send" | "stop" | "erase"
  readonly session?: string
  readonly message?: string
}

const Sent = Schema.Struct({ messageId: Schema.String })

const Claims = Schema.Struct({ brain: Schema.String, gen: Schema.Int })

const Started = Schema.Struct({ sessionId: Schema.String })

// oxlint-disable-next-line ren/no-comments -- A host whose machines all are this server: it answers for the brain and the generation in the path, and records what Ren asks of them.
const fakeHost = Effect.fnUntraced(function* (
  id: typeof MachineProvider.ID.Type,
  options: {
    readonly canColocate: boolean
    readonly calls: Array<Call>
    readonly pull: (brainId: Brain.ID, generation: number) => void
  },
) {
  const state = {
    isFull: false,
    isDrained: true,
    isDestroying: true,
    isGone: false,
    onCreate: (): Promise<void> => Promise.resolve(),
    onStop: (): Promise<void> => Promise.resolve(),
    destroyed: [] as Array<string>,
  }
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        fetch: async (request) => {
          const [brain = "", generation = "0", , ...rest] = new URL(request.url).pathname.split("/").slice(1)
          const at = { host: id, brain, generation: Number(generation) }
          const path = rest.join("/")
          if (path === "state") {
            options.pull(Brain.ID.make(brain), at.generation)
            return Response.json({
              brain,
              generation: at.generation,
              version: "test",
              isOpen: true,
              holders: 0,
              waitingSince: null,
              nextReconcileAt: null,
              pulledAt: new Date().toISOString(),
            })
          }
          if (path === "stop") {
            options.calls.push({ ...at, call: "stop" })
            await state.onStop()
            return Response.json({ drained: state.isDrained })
          }
          if (path === "sessions") {
            const body = Schema.decodeUnknownSync(Started)(await request.json())
            options.calls.push({ ...at, call: "start", session: body.sessionId })
            return Response.json({ sessionId: body.sessionId, harness: "opencode" })
          }
          if (rest[0] === "sessions" && rest[2] === "messages") {
            const body = Schema.decodeUnknownSync(Sent)(await request.json())
            options.calls.push({ ...at, call: "send", session: rest[1] ?? "", message: body.messageId })
            return Response.json({ messageId: body.messageId })
          }
          return new Response(null, { status: 202 })
        },
      }),
    ),
    (running) => Effect.promise(() => running.stop(true)),
  )
  const provider = MachineProvider.make({
    id,
    title: id === alpha ? "Alpha" : "Beta",
    usage: [{ _tag: "Unmetered", part: "Test", reason: "It runs in the test" }],
    description: "Machines that are one test server.",
    egress: [],
    canMount: false,
    brain: options.canColocate
      ? {
          _tag: "HasOwnHand" as const,
          ownHand: () => ({
            url: "http://own.test/",
            renUrl: "http://own.test/",
            root: Hand.Directory.make("/workspace"),
          }),
        }
      : { _tag: "NeedsHand" as const },
    config: Schema.Struct({}),
    binding: Schema.Struct({ brain: Schema.String, generation: Schema.Int }),
    life: {
      _tag: "Managed",
      create: (input) =>
        state.isFull
          ? Effect.fail(new MachineProvider.Failed({ message: "the image is broken" }))
          : Effect.promise(() => state.onCreate()).pipe(
              Effect.as({
                binding: { brain: input.labels.id, generation: input.labels.generation },
                url: `${server.url.origin}/${input.labels.id}/${input.labels.generation}`,
              }),
            ),
      resume: (binding) => Effect.succeed({ url: `${server.url.origin}/${binding.brain}/${binding.generation}` }),
      destroy: (binding) =>
        state.isDestroying
          ? Effect.sync(() => void state.destroyed.push(`${binding.brain}/${binding.generation}`))
          : Effect.fail(new MachineProvider.Failed({ message: "the provider does not answer" })),
      list: Effect.succeed([]),
      status: () => Effect.sync(() => (state.isGone ? "gone" : "running")),
    },
  })
  return { state, provider, origin: server.url.origin }
})

// oxlint-disable-next-line ren/no-comments -- Cloudflare as Ren sees it: one address for every brain, which the token of each call names.
const fakeObjects = Effect.fnUntraced(function* (calls: Array<Call>, state = { isDrained: true }) {
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => {
          const [, claims = ""] = (request.headers.get(brainTokenHeader) ?? "").split(".")
          const token = Schema.decodeUnknownSync(Claims)(JSON.parse(Buffer.from(claims, "base64url").toString()))
          const at = { host: cloudflare, brain: token.brain, generation: token.gen }
          const [, call, sessionId = ""] = new URL(request.url).pathname.split("/").slice(1)
          if (call === "stop") {
            calls.push({ ...at, call })
            return Response.json({ drained: state.isDrained })
          }
          if (call === "erase") {
            calls.push({ ...at, call })
            return new Response(null, { status: 204 })
          }
          if (call === "sessions" && sessionId) {
            const body = Schema.decodeUnknownSync(Sent)(await request.json())
            calls.push({ ...at, call: "send", session: sessionId, message: body.messageId })
            return Response.json({ messageId: body.messageId })
          }
          return new Response(null, { status: 202 })
        },
      }),
    ),
    (running) => Effect.promise(() => running.stop(true)),
  )
  return server.url.origin
})

const hosts = Effect.gen(function* () {
  const calls: Array<Call> = []
  // oxlint-disable-next-line ren/no-comments -- A brain pulls when it runs. These are older brains, which get what continues a chat as a message.
  const ren: { pull: (brainId: Brain.ID, generation: number) => void } = { pull: () => {} }
  const pull = (brainId: Brain.ID, generation: number) => ren.pull(brainId, generation)
  return {
    ren,
    calls,
    alpha: yield* fakeHost(alpha, { canColocate: true, calls, pull }),
    beta: yield* fakeHost(beta, { canColocate: false, calls, pull }),
  }
})

type Hosts = Effect.Success<typeof hosts>

// oxlint-disable-next-line ren/no-comments -- One Ren on the test's database. Closing its scope is a stop of Ren: what it stored is all that the next one has.
const startRen = Effect.fnUntraced(function* (
  world: Hosts,
  options: {
    readonly hasStandardMachine?: boolean
    readonly objects?: string
    readonly config?: Record<string, string>
    readonly limits?: Partial<SpaceBrain.Limits>
  } = {},
) {
  const scope = yield* Scope.make()
  yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
  const context = yield* Layer.build(
    Layer.fresh(
      Layer.merge(SpaceBrain.layerWith({ ...SpaceBrain.defaults, ...options.limits }), SessionRunner.layer).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            BrainRegistry.layer,
            Space.layer.pipe(Layer.provide([Onboarding.layer, Access.layer, EgressControl.layerNone])),
            MachineTemplates.layer.pipe(Layer.provide(Access.layer)),
          ),
        ),
        Layer.provideMerge(
          Host.stack({
            port: 1,
            root: "/nonexistent",
            config: { ...options.config, ...(options.objects && { CELL_URL: options.objects }) },
            each: options.objects !== undefined,
            models: Configured.models,
            hands: Host.noTemplates,
            keepBrains: true,
            sandbox: Machines.layer([
              Effect.succeed(world.alpha.provider),
              Effect.succeed(world.beta.provider),
              ...(options.objects ? [Host.cloudflare] : []),
              ...(options.hasStandardMachine
                ? [Effect.map(TestProvider.make({ stepsBetween: () => Option.none() }), (each) => each.provider)]
                : []),
            ]),
          }),
        ),
      ),
    ),
  ).pipe(Scope.provide(scope))
  const brains = Context.get(context, Brains.Service)
  const database = yield* Database.Service
  const fork = yield* FiberSet.makeRuntime().pipe(Scope.provide(scope))
  world.ren.pull = (brainId, generation) =>
    void fork(
      Effect.gen(function* () {
        const row = (yield* database.db.select().from(tables.brain).where(eq(tables.brain.id, brainId))).at(0)
        if (!row) return
        yield* brains.pull(
          { brainId, generation, organizationId: row.organization_id, spaceId: row.space_id },
          { version: "test", keyIds: [], sessions: [] },
        )
      }).pipe(Effect.ignore),
    )
  return {
    brains,
    host: Context.get(context, BrainHost.Service),
    client: Context.get(context, BrainClient.Service),
    registry: Context.get(context, BrainRegistry.Service),
    spaces: Context.get(context, Space.Service),
    changes: Context.get(context, SpaceBrain.Service),
    templates: Context.get(context, MachineTemplates.Service),
    sessions: Context.get(context, SessionRunner.Service),
    stop: Scope.close(scope, Exit.void),
  }
})

type Ren = Effect.Success<ReturnType<typeof startRen>>

const seeded = Effect.gen(function* () {
  const database = yield* Database.Service
  const owner = yield* Seed.owner()
  const shared = Brain.ID.create()
  const chats = [
    yield* Seed.session({ ...owner, brainId: shared }),
    yield* Seed.session({ ...owner, brainId: shared }),
  ] as const
  yield* database.db
    .update(tables.space)
    .set({ brain_provider: alpha, hand_placement: "none" })
    .where(eq(tables.space.id, owner.spaceId))
  return {
    owner,
    actor: { userId: owner.createdBy, organizationId: owner.organizationId, roles: ["owner"] },
    shared,
    chats,
  }
})

type Seeded = Effect.Success<typeof seeded>

const keptMachine = (subject: Seeded, work: Pick<Machine.Previous, "held" | "arrived">): Machine.Previous => ({
  provider: alpha,
  binding: { brain: subject.shared, generation: 1 },
  generation: 1,
  hasOldId: false,
  epoch: 0,
  triedMs: 0,
  beatAt: null,
  moving: [],
  until: new Date(Date.now() + 86_400_000).toISOString(),
  ...work,
})

const suspended = Effect.fnUntraced(function* (sessionId: Session.ID, options: { readonly isBusy: boolean }) {
  const database = yield* Database.Service
  const row = {
    session_id: sessionId,
    project_id: "global",
    slug: "chat",
    directory: "/",
    version: "1",
    cost: 0,
    tokens_input: 0,
    tokens_output: 0,
    tokens_reasoning: 0,
    tokens_cache_read: 0,
    tokens_cache_write: 0,
    time_created: 1,
    time_updated: 1,
    time_suspended: options.isBusy ? 1 : null,
  }
  yield* database.db
    .insert(tables.opencode_session)
    .values(row)
    .onConflictDoUpdate({ target: tables.opencode_session.session_id, set: { time_suspended: row.time_suspended } })
})

const send = (ren: Ren, sessionId: Session.ID, messageId = Session.MessageID.create()) =>
  ren.brains
    .send({ sessionId, messageId, prompt: { text: "Plot the sales" }, delivery: "steer", sender: { userId: "user_1" } })
    .pipe(Effect.as(messageId))

const to = (
  provider: typeof MachineProvider.ID.Type,
  rest: Partial<SpaceChanges.ChangeBrainInput> = {},
): SpaceChanges.ChangeBrainInput => ({ brain: { provider, machineTemplateId: null }, ...rest })

const change = (ren: Ren, subject: Seeded, input: SpaceChanges.ChangeBrainInput) =>
  ren.spaces
    .changeBrain(subject.actor, subject.owner.spaceId, input)
    .pipe(Effect.tap(() => ren.changes.start(subject.owner.spaceId)))

const spaceOf = Effect.fnUntraced(function* (subject: Seeded) {
  const database = yield* Database.Service
  const row = (yield* database.db.select().from(tables.space).where(eq(tables.space.id, subject.owner.spaceId))).at(0)
  return row ?? (yield* Effect.die(new Error("The space is gone")))
})

const until = <A, E, R>(effect: Effect.Effect<A, E, R>, isDone: (value: A) => boolean) =>
  effect.pipe(
    Effect.repeat({ until: isDone, schedule: Schedule.spaced("20 millis") }),
    Effect.timeoutOrElse({ duration: "30 seconds", orElse: () => Effect.die(new Error("It never happened")) }),
  )

const settled = (subject: Seeded) => until(spaceOf(subject), (space) => space.brain_change_state === null)

const brainOf = Effect.fnUntraced(function* (sessionId: Session.ID) {
  const database = yield* Database.Service
  const row = (yield* database.db
    .select({ chat: tables.agent_session, machine: tables.machine })
    .from(tables.agent_session)
    .innerJoin(tables.brain, eq(tables.brain.id, tables.agent_session.brain_id))
    .innerJoin(tables.machine, eq(tables.machine.id, tables.brain.machine_id))
    .where(eq(tables.agent_session.id, sessionId))).at(0)
  return row ?? (yield* Effect.die(new Error("The chat has no brain")))
})

const handsOf = Effect.fnUntraced(function* (chats: ReadonlyArray<Session.ID>) {
  const database = yield* Database.Service
  const rows = yield* database.db.select().from(tables.session_hand).where(eq(tables.session_hand.state, "current"))
  const byChat = new Map(rows.map((row) => [row.session_id, row.placement]))
  return chats.map((chat) => byChat.get(chat))
})

const waitingNotes = Effect.fnUntraced(function* (sessionId: Session.ID) {
  const database = yield* Database.Service
  const rows = yield* database.db
    .select({ id: tables.session_note.id })
    .from(tables.session_note)
    .where(and(eq(tables.session_note.session_id, sessionId), eq(tables.session_note.continues, true)))
  return rows.length
})

const held = () => {
  const entered = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  return {
    entered: Effect.promise(() => entered.promise),
    release: Effect.sync(() => released.resolve()),
    wait: () => {
      entered.resolve()
      return released.promise
    },
  }
}

const sendsOf = (world: Hosts, sessionId: Session.ID) =>
  world.calls.filter((each) => each.call === "send" && each.session === sessionId)

const lockWaits = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ waiting: number }>`
    select count(*)::int as waiting from pg_stat_activity
    where datname = current_database() and wait_event_type = 'Lock'`
  return rows.at(0)?.waiting ?? 0
})

describe("a change of a space's brain", () => {
  it.live("a chat in a turn continues once on its new brain, and messages sent meanwhile arrive once", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const [working, idle] = subject.chats
      yield* send(ren, working)
      yield* suspended(working, { isBusy: true })
      yield* suspended(idle, { isBusy: false })
      const stopping = held()
      world.alpha.state.onStop = stopping.wait
      const info = yield* change(ren, subject, to(beta))
      expect(info.compute.brainChange).toMatchObject({ to: beta })
      yield* stopping.entered
      const access = yield* ren.brains.access(idle, {
        userId: subject.owner.createdBy,
        memberId: Auth.MemberID.create(),
      })
      expect(access).toMatchObject({ status: "starting", changingTo: beta })
      const early = yield* Effect.flip(send(ren, idle))
      expect(early._tag).toBe("BrainUnavailable")
      // oxlint-disable-next-line ren/no-comments -- The last save of the old brain says that no chat is busy.
      yield* suspended(working, { isBusy: false })
      yield* stopping.release
      const space = yield* settled(subject)
      expect([space.brain_provider, space.brain_change_report]).toMatchObject([
        beta,
        { isChanged: true, chatsNotCopied: 0, problems: [] },
      ])
      yield* until(
        Effect.sync(() => sendsOf(world, working).filter((each) => each.host === beta)),
        (sent) => sent.length > 0,
      )
      const late = yield* send(ren, idle)
      for (const chat of subject.chats) {
        const found = yield* brainOf(chat)
        expect([found.chat.brain_id, found.machine.provider]).toEqual([Brain.ofSession(chat), beta])
        expect(sendsOf(world, chat).filter((each) => each.host === beta)).toHaveLength(1)
      }
      expect(sendsOf(world, idle)).toMatchObject([{ host: beta, brain: Brain.ofSession(idle), message: late }])
      const stops = world.calls.filter((each) => each.call === "stop")
      expect(new Set(stops.map((each) => `${each.brain}/${each.generation}`))).toEqual(new Set([`${subject.shared}/1`]))
      expect(world.alpha.state.destroyed).toEqual([`${subject.shared}/1`])
      expect(yield* waitingNotes(working)).toBe(0)
    }),
  )

  it.live("a brain goes from a machine to Cloudflare and back, and each host only gets the calls of its own time", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { objects: yield* fakeObjects(world.calls) })
      const subject = yield* seeded
      const database = yield* Database.Service
      const [chat, other] = subject.chats
      const brain = Brain.ofSession(chat)
      yield* send(ren, chat)
      yield* change(ren, subject, to(cloudflare))
      yield* settled(subject)
      expect(world.alpha.state.destroyed).toEqual([`${subject.shared}/1`])
      yield* send(ren, chat)
      yield* suspended(chat, { isBusy: true })
      const fresh = yield* Seed.session(subject.owner)
      yield* suspended(fresh, { isBusy: true })
      const unused = Brain.ID.create()
      const managed = yield* Seed.owner()
      yield* Seed.brain(
        { organizationId: managed.organizationId, spaceId: managed.spaceId, brainId: unused, scope: "space" },
        { provider: alpha, binding: { brain: unused, generation: 1 }, phase: "ready" },
      )
      yield* database.db
        .update(tables.brain)
        .set({ created_at: new Date(0) })
        .where(eq(tables.brain.id, unused))
      const unstarted = Brain.ofSession(yield* Seed.session(managed))
      yield* database.db.delete(tables.brain).where(eq(tables.brain.id, unstarted))
      yield* database.db.delete(tables.machine).where(eq(tables.machine.id, Machine.ofBrain(unstarted)))
      yield* ren.host.cleanup
      yield* until(database.db.$count(tables.brain_erase, BrainErase.isWaiting), (left) => left === 0)
      yield* until(
        Effect.sync(() => world.alpha.state.destroyed),
        (all) => all.includes(`${unused}/1`),
      )
      expect(yield* database.db.$count(tables.brain, eq(tables.brain.id, unused))).toBe(1)
      expect(yield* ren.host.isManaged(brain)).toBe(false)
      expect((yield* brainOf(chat)).machine).toMatchObject({ provider: cloudflare, binding: null, phase: "ready" })
      expect((yield* brainOf(fresh)).machine).toMatchObject({ binding: null, phase: "creating" })

      const erases = Effect.sync(() => world.calls.filter((each) => each.call === "erase" && each.brain === brain))
      world.calls.length = 0
      yield* change(ren, subject, to(alpha))
      yield* settled(subject)
      yield* suspended(chat, { isBusy: false })
      const [erased] = yield* until(erases, (found) => found.length > 0)
      expect(
        world.calls.filter((each) => each.host === cloudflare && each.brain === brain && each.call !== "erase"),
      ).toEqual([{ host: cloudflare, brain, generation: 1, call: "stop" }])
      expect(erased).toMatchObject({ brain, generation: 2 })
      expect(yield* database.db.select().from(tables.brain_erase).where(BrainErase.isWaiting)).toEqual([])
      yield* until(
        Effect.sync(() => sendsOf(world, chat)),
        (sent) => sent.length > 0,
      )
      expect(sendsOf(world, chat)).toMatchObject([{ host: alpha, brain: subject.shared }])

      yield* change(ren, subject, to(cloudflare))
      yield* settled(subject)
      world.calls.length = 0
      yield* send(ren, chat)
      yield* send(ren, other)
      expect(sendsOf(world, chat)).toMatchObject([{ host: cloudflare, brain, generation: 2 }])
      expect(sendsOf(world, other)).toMatchObject([{ host: cloudflare, brain: Brain.ofSession(other) }])
    }),
  )

  for (const from of [cloudflare, beta])
    it.live(
      `a change ends with a reason when a brain on ${from} cannot save, deletes nothing, and can be made again`,
      () =>
        Effect.gen(function* () {
          const world = yield* hosts
          const objects = { isDrained: false }
          world.beta.state.isDrained = false
          const ren = yield* startRen(world, {
            objects: yield* fakeObjects(world.calls, objects),
            config: { BRAIN_SAVE_TIMEOUT: "1 second" },
          })
          const subject = yield* seeded
          const [chat] = subject.chats
          yield* change(ren, subject, to(from))
          yield* settled(subject)
          yield* send(ren, chat)
          yield* change(ren, subject, to(alpha))
          const space = yield* settled(subject)
          expect([space.brain_provider, space.brain_change_report]).toMatchObject([
            from,
            {
              isChanged: false,
              problems: [expect.stringContaining("The brain of 1 chat could not save"), expect.any(String)],
            },
          ])
          expect(world.calls.filter((each) => each.call === "erase")).toEqual([])
          expect(world.beta.state.destroyed).toEqual([])
          const generation = (yield* brainOf(chat)).machine.generation
          world.calls.length = 0
          yield* send(ren, chat)
          expect(sendsOf(world, chat)).toMatchObject([{ host: from, generation }])
          objects.isDrained = true
          world.beta.state.isDrained = true
          yield* change(ren, subject, to(alpha))
          expect(yield* settled(subject)).toMatchObject({ brain_provider: alpha })
        }),
    )

  it.live("a space says when a stop waits for a brain that could not save, and not while a stop is young", () =>
    Effect.gen(function* () {
      const ren = yield* startRen(yield* hosts)
      const subject = yield* seeded
      const waits = Effect.fnUntraced(function* (minutes: number) {
        yield* Seed.updateMachine(subject.shared, {
          stopping: "shutdown",
          stopping_since: new Date(Date.now() - minutes * 60_000),
        })
        return (yield* ren.spaces.get(subject.actor, subject.owner.spaceId)).compute.waitsForSave
      })
      expect([yield* waits(0), yield* waits(2)]).toEqual([false, true])
    }),
  )

  it.live("a chat that an older server made on Cloudflare stays there under a new default that has machines", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { objects: yield* fakeObjects(world.calls) })
      const chat = yield* Seed.session(yield* Seed.owner())
      const brain = Brain.ofSession(chat)
      yield* Seed.updateMachine(brain, { provider: cloudflare })
      yield* suspended(chat, { isBusy: true })
      yield* ren.host.cleanup
      yield* send(ren, chat)
      expect(sendsOf(world, chat)).toMatchObject([{ host: cloudflare, brain }])
      expect((yield* brainOf(chat)).machine).toMatchObject({ provider: cloudflare, binding: null })
    }),
  )

  it.live("a change to the provider that a space has already brings back a brain that names Cloudflare", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { objects: yield* fakeObjects(world.calls) })
      const subject = yield* seeded
      const database = yield* Database.Service
      const [onMachine] = subject.chats
      const away = yield* Seed.session(subject.owner)
      const brain = Brain.ofSession(away)
      yield* Seed.updateMachine(brain, { provider: cloudflare })
      yield* send(ren, onMachine)
      yield* send(ren, away)
      expect(sendsOf(world, away)).toMatchObject([{ host: cloudflare, brain }])
      yield* change(ren, subject, to(alpha))
      expect((yield* settled(subject)).brain_change_report).toMatchObject({ isChanged: true, problems: [] })
      expect(world.calls).toContainEqual({ host: cloudflare, brain, generation: 2, call: "erase" })
      expect(yield* database.db.$count(tables.machine, eq(tables.machine.provider, cloudflare))).toBe(0)
      yield* send(ren, away)
      expect(sendsOf(world, away).at(-1)).toMatchObject({ host: alpha })
      const epoch = (yield* spaceOf(subject)).brain_change_epoch
      yield* change(ren, subject, to(alpha))
      expect((yield* spaceOf(subject)).brain_change_epoch).toBe(epoch)
    }),
  )

  it.live("a server without the new provider leaves the change to one that has it", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const refused = Promise.withResolvers<void>()
      const logger = Logger.make((entry) => {
        if (String(entry.message).includes("waits: this Ren has no provider")) refused.resolve()
      })
      const subject = yield* seeded
      const [chat] = subject.chats
      const database = yield* Database.Service
      yield* database.db
        .update(tables.space)
        .set({
          brain_change_state: "running",
          brain_change_step: "files",
          brain_change_epoch: 1,
          brain_change_input: Schema.encodeSync(SpaceChanges.ChangeBrainInput)(to(cloudflare)),
        })
        .where(eq(tables.space.id, subject.owner.spaceId))
      const old = yield* startRen(world).pipe(Effect.provide(Logger.layer([logger])))
      yield* Effect.promise(() => refused.promise)
      expect((yield* spaceOf(subject)).brain_provider).toBe(alpha)
      yield* old.stop
      yield* startRen(world, { objects: yield* fakeObjects(world.calls) })
      expect((yield* settled(subject)).brain_provider).toBe(cloudflare)
      expect((yield* brainOf(chat)).chat.brain_id).toBe(Brain.ofSession(chat))
    }),
  )

  it.live("a server without the provider that a space has now leaves the change, and makes no chat in that space", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const refused = Promise.withResolvers<void>()
      const logger = Logger.make((entry) => {
        if (String(entry.message).includes("waits: this Ren has no provider")) refused.resolve()
      })
      const objects = yield* fakeObjects(world.calls)
      const first = yield* startRen(world, { objects })
      const subject = yield* seeded
      const [chat] = subject.chats
      const database = yield* Database.Service
      yield* send(first, chat)
      yield* change(first, subject, to(cloudflare))
      yield* settled(subject)
      yield* send(first, chat)
      yield* first.stop
      world.calls.length = 0

      const older = yield* startRen(world).pipe(Effect.provide(Logger.layer([logger])))
      const created = Session.ID.create()
      const placement = { organizationId: subject.owner.organizationId, spaceId: subject.owner.spaceId }
      const assigned = yield* Effect.flip(
        database.transaction((transaction) => older.registry.assign(transaction, { ...placement, sessionId: created })),
      )
      expect(assigned._tag).toBe("Primitive.Conflict")
      yield* change(older, subject, to(alpha))
      yield* Effect.promise(() => refused.promise)
      expect((yield* brainOf(chat)).machine).toMatchObject({ provider: cloudflare, generation: 1 })
      yield* older.stop

      yield* startRen(world, { objects })
      expect((yield* settled(subject)).brain_provider).toBe(alpha)
      const brain = Brain.ofSession(chat)
      expect(world.calls).toContainEqual({ host: cloudflare, brain, generation: 2, call: "erase" })
    }),
  )

  for (const step of ["files", "switch"] as const)
    it.live(`a change in the step ${step} leaves a provider that Ren no longer has, when no brain runs there`, () =>
      Effect.gen(function* () {
        const world = yield* hosts
        const subject = yield* seeded
        const database = yield* Database.Service
        const stopped = yield* Seed.session(subject.owner)
        yield* Seed.updateMachine(Brain.ofSession(stopped), { provider: gone, phase: "stopped" })
        yield* database.db
          .update(tables.space)
          .set({
            brain_provider: gone,
            brain_change_state: "running",
            brain_change_step: step,
            brain_change_epoch: 1,
            brain_change_input: Schema.encodeSync(SpaceChanges.ChangeBrainInput)(to(beta)),
          })
          .where(eq(tables.space.id, subject.owner.spaceId))
        const ren = yield* startRen(world)
        const space = yield* settled(subject)
        expect([space.brain_provider, space.brain_change_report]).toMatchObject([
          beta,
          { isChanged: true, problems: [] },
        ])
        yield* send(ren, subject.chats[0])
        expect(sendsOf(world, subject.chats[0])).toMatchObject([{ host: beta }])
      }),
    )

  it.live(
    "a change that waits too long for the provider of a running brain ends, and its report names the provider",
    () =>
      Effect.gen(function* () {
        const world = yield* hosts
        const ren = yield* startRen(world, { limits: { missingProvider: Duration.seconds(1) } })
        const subject = yield* seeded
        yield* Seed.updateMachine(subject.shared, {
          provider: gone,
          binding: { brain: subject.shared, generation: 1 },
          phase: "ready",
        })
        yield* change(ren, subject, to(beta))
        const space = yield* settled(subject)
        expect([space.brain_provider, space.brain_change_report]).toMatchObject([
          alpha,
          {
            isChanged: false,
            problems: [
              expect.stringContaining("no provider gone"),
              "Nothing has changed, and all chats work as before.",
            ],
          },
        ])
        expect((yield* brainOf(subject.chats[0])).machine).toMatchObject({
          provider: gone,
          generation: 1,
          phase: "ready",
        })
      }),
  )

  it.live(
    "a chat that gets its own brain in a change starts after the generation that an erase waits for or ended",
    () =>
      Effect.gen(function* () {
        const world = yield* hosts
        const ren = yield* startRen(world)
        const subject = yield* seeded
        const [waiting, ended] = subject.chats
        const database = yield* Database.Service
        const erase = {
          organization_id: subject.owner.organizationId,
          provider: cloudflare,
          next_generation: 4,
        }
        yield* database.db.insert(tables.brain_erase).values([
          { ...erase, brain_id: Brain.ofSession(waiting), next_try_at: new Date(Date.now() + 3_600_000) },
          { ...erase, brain_id: Brain.ofSession(ended), next_try_at: sql`'infinity'` },
        ])
        yield* change(ren, subject, to(beta))
        yield* settled(subject)
        expect((yield* brainOf(waiting)).machine).toMatchObject({ generation: 4 })
        expect((yield* brainOf(ended)).machine).toMatchObject({ generation: 4 })
      }),
  )

  it.live("the daily run erases a brain that Cloudflare still holds, also after its empty space named a machine", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { objects: yield* fakeObjects(world.calls) })
      const database = yield* Database.Service
      const owner = yield* Seed.owner()
      const brain = Brain.ID.create()
      yield* Seed.brain(
        { organizationId: owner.organizationId, spaceId: owner.spaceId, brainId: brain, scope: "session" },
        { provider: cloudflare },
      )
      yield* database.db
        .update(tables.brain)
        .set({ created_at: new Date(0) })
        .where(eq(tables.brain.id, brain))
      yield* database.db.update(tables.space).set({ brain_provider: alpha }).where(eq(tables.space.id, owner.spaceId))
      yield* ren.host.cleanup
      expect(yield* database.db.$count(tables.brain, eq(tables.brain.id, brain))).toBe(0)
      // oxlint-disable-next-line ren/no-comments -- The sweep of each minute can take the brain first, and then makes the call.
      yield* until(database.db.$count(tables.brain_erase, BrainErase.isWaiting), (left) => left === 0)
      expect(world.calls).toMatchObject([{ host: cloudflare, brain, call: "erase" }])
    }),
  )

  for (const step of ["files", "stop", "switch"] as const)
    it.live(`Ren stops in the step ${step}: the next Ren ends the change, and the working chat continues once`, () =>
      Effect.gen(function* () {
        const world = yield* hosts
        const first = yield* startRen(world)
        const subject = yield* seeded
        const [working] = subject.chats
        yield* send(first, working)
        yield* suspended(working, { isBusy: true })
        const database = yield* Database.Service
        const input = Schema.encodeSync(SpaceChanges.ChangeBrainInput)(to(beta))
        if (step === "stop") {
          const stopping = held()
          world.alpha.state.onStop = stopping.wait
          yield* change(first, subject, to(beta))
          yield* stopping.entered
          yield* first.stop
          world.alpha.state.onStop = () => Promise.resolve()
          yield* stopping.release
        } else {
          yield* first.spaces.changeBrain(subject.actor, subject.owner.spaceId, to(beta))
          yield* first.stop
          if (step === "switch") {
            yield* database.db
              .update(tables.space)
              .set({ brain_change_step: "switch", brain_change_input: input })
              .where(eq(tables.space.id, subject.owner.spaceId))
          }
        }
        yield* startRen(world)
        yield* settled(subject)
        yield* until(
          Effect.sync(() => sendsOf(world, working).filter((each) => each.host === beta)),
          (sent) => sent.length > 0,
        )
        expect((yield* brainOf(working)).chat.brain_id).toBe(Brain.ofSession(working))
        expect(
          new Set(
            sendsOf(world, working)
              .filter((each) => each.host === beta)
              .map((each) => each.message),
          ).size,
        ).toBe(1)
      }),
    )

  it.live("a chat that moves to another device keeps its move: the change is refused and names the chat", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { hasStandardMachine: true })
      const subject = yield* seeded
      const [chat] = subject.chats
      const database = yield* Database.Service
      yield* send(ren, chat)
      yield* suspended(chat, { isBusy: false })
      yield* database.db.update(tables.opencode_session).set({ title: "Plot the sales" })
      yield* database.db.update(tables.session_hand).set({ placement: "colocated" })
      const machineTemplateId = yield* Seed.machineTemplate(subject.owner.organizationId)
      const move = Effect.gen(function* () {
        const from = (yield* database.db
          .select()
          .from(tables.session_hand)
          .where(eq(tables.session_hand.session_id, chat))).at(0)
        if (!from) return yield* Effect.die(new Error("The chat has no hand"))
        yield* database.db.insert(tables.session_move).values({
          id: SessionFiles.MoveID.create(),
          session_id: chat,
          from_hand_id: from.id,
          to_hand: { placement: "remote", machineTemplateId },
          files: "move",
          asker: { type: "person", userId: subject.owner.createdBy },
        })
      })
      yield* move
      const agreed = to(beta, { leaveFilesOf: subject.chats })
      const refused = yield* Effect.flip(change(ren, subject, agreed))
      expect(refused).toMatchObject({
        _tag: "Primitive.Conflict",
        message: expect.stringContaining("“Plot the sales” is moving"),
      })
      yield* database.db.delete(tables.session_move)
      yield* ren.spaces.changeBrain(subject.actor, subject.owner.spaceId, agreed)
      // oxlint-disable-next-line ren/no-comments -- As an older Ren does, which knows nothing of the change.
      yield* move
      yield* ren.changes.start(subject.owner.spaceId)
      expect((yield* settled(subject)).brain_change_report).toMatchObject({
        isChanged: false,
        chatsNotCopied: 0,
        problems: [expect.stringContaining("1 chat is moving"), "Nothing has changed, and all chats work as before."],
      })
      expect(yield* database.db.$count(tables.session_move)).toBe(1)
      expect(world.calls.filter((each) => each.call === "stop")).toEqual([])
    }),
  )

  it.live("a template that a running change names cannot be archived", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const machineTemplateId = yield* Seed.machineTemplate(subject.owner.organizationId)
      const ownHandTo = { placement: "remote", machineTemplateId } as const
      yield* ren.spaces.changeBrain(subject.actor, subject.owner.spaceId, to(beta, { ownHandTo }))
      const archived = yield* Effect.flip(ren.templates.archive(subject.actor, machineTemplateId))
      expect(archived._tag).toBe("Primitive.Conflict")
    }),
  )

  it.live("the scope of a change is saved with the new brain, and not when the change does not start", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { hasStandardMachine: true })
      const subject = yield* seeded
      const database = yield* Database.Service
      yield* send(ren, subject.chats[0])
      yield* database.db.update(tables.session_hand).set({ placement: "colocated" })
      const input = to(beta, { brainScope: "session" })
      expect((yield* Effect.flip(change(ren, subject, input)))._tag).toBe("Primitive.Conflict")
      expect((yield* spaceOf(subject)).brain_scope).toBe("space")
      yield* change(ren, subject, Struct.assign(input, { leaveFilesOf: subject.chats }))
      expect(yield* settled(subject)).toMatchObject({ brain_provider: beta, brain_scope: "session" })
    }),
  )

  it.live("the old brain can neither save nor reach a hand after the switch", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const [chat] = subject.chats
      yield* send(ren, chat)
      const old = {
        brainId: subject.shared,
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      const token = Redacted.make(yield* ren.client.brainToken(old))
      expect((yield* ren.brains.authenticateBrain(token)).brainId).toBe(subject.shared)
      yield* change(ren, subject, to(beta))
      yield* settled(subject)
      expect((yield* Effect.flip(ren.brains.authenticateBrain(token)))._tag).toBe("GenerationRetiredError")
      expect((yield* Effect.flip(ren.brains.accessHand(old, chat)))._tag).toBe("ForbiddenError")
    }),
  )

  it.live("a change back in the middle: the last choice wins, and the working chat continues where it was", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const [working] = subject.chats
      yield* send(ren, working)
      yield* suspended(working, { isBusy: true })
      const stopping = held()
      world.alpha.state.onStop = stopping.wait
      yield* change(ren, subject, to(beta))
      yield* stopping.entered
      yield* change(ren, subject, to(alpha))
      yield* stopping.release
      const space = yield* settled(subject)
      expect(space.brain_provider).toBe(alpha)
      yield* until(
        Effect.sync(() => sendsOf(world, working)),
        (sent) => sent.length === 2,
      )
      expect((yield* brainOf(working)).chat.brain_id).toBe(subject.shared)
      expect(world.calls.filter((each) => each.host === beta)).toEqual([])
    }),
  )

  it.live("two people who change it at the same time get one brain, the one of the last request", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      yield* send(ren, subject.chats[0])
      yield* Effect.all(
        [change(ren, subject, to(beta)), change(ren, subject, to(alpha)), change(ren, subject, to(beta))],
        {
          concurrency: "unbounded",
        },
      )
      const wanted = (yield* spaceOf(subject)).brain_change_input?.brain.provider
      const space = yield* settled(subject)
      if (wanted) expect(space.brain_provider).toBe(MachineProvider.ID.make(wanted))
      for (const chat of subject.chats)
        expect((yield* brainOf(chat)).machine.provider).toBe(space.brain_provider ?? "none")
    }),
  )

  it.live("a new brain that never starts loses nothing: the space changes back, and the chat goes on", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const [working] = subject.chats
      yield* send(ren, working)
      yield* suspended(working, { isBusy: true })
      world.beta.state.isFull = true
      yield* change(ren, subject, to(beta))
      yield* settled(subject)
      const member = { userId: subject.owner.createdBy, memberId: Auth.MemberID.create() }
      const failed = yield* until(ren.brains.access(working, member), (access) => access.status === "failed")
      expect(failed).toMatchObject({ status: "failed", reason: expect.stringContaining("the image is broken") })
      expect(yield* waitingNotes(working)).toBe(1)
      yield* change(ren, subject, to(alpha))
      yield* settled(subject)
      yield* until(
        Effect.sync(() => sendsOf(world, working).filter((each) => each.host === alpha)),
        (sent) => sent.length === 2,
      )
      expect(sendsOf(world, working).filter((each) => each.host === beta)).toEqual([])
    }),
  )

  it.live(
    "a change deletes only the files that a person agreed to lose, archived chats count, and nothing stops before",
    () =>
      Effect.gen(function* () {
        const world = yield* hosts
        const ren = yield* startRen(world)
        const subject = yield* seeded
        const database = yield* Database.Service
        yield* database.db
          .update(tables.space)
          .set({ hand_placement: "colocated" })
          .where(eq(tables.space.id, subject.owner.spaceId))
        yield* send(ren, subject.chats[0])
        const without = yield* Effect.flip(change(ren, subject, to(beta)))
        expect(without).toMatchObject({ _tag: "Primitive.Invalid", field: "ownHandTo" })
        const none = yield* Effect.flip(change(ren, subject, to(beta, { ownHandTo: { placement: "none" } })))
        expect(none).toMatchObject({ _tag: "Primitive.Invalid", field: "ownHandTo" })
        const machineTemplateId = yield* Seed.machineTemplate(subject.owner.organizationId)
        const ownHandTo = { placement: "remote", machineTemplateId } as const
        const [open, archived] = subject.chats
        yield* database.db
          .update(tables.agent_session)
          .set({ archived_at: new Date() })
          .where(eq(tables.agent_session.id, archived))
        const preview = ren.spaces.previewBrain(subject.actor, subject.owner.spaceId)
        expect(yield* preview).toMatchObject({ onOwnHand: 1, archivedOnOwnHand: 1, archivedWithFiles: 1 })
        expect(new Set((yield* preview).withFiles)).toEqual(new Set(subject.chats))
        for (const leaveFilesOf of [undefined, [], [open]]) {
          const refused = yield* Effect.flip(
            change(ren, subject, to(beta, { ownHandTo, ...(leaveFilesOf && { leaveFilesOf }) })),
          )
          expect(refused).toMatchObject({ _tag: "Primitive.Conflict", message: expect.stringContaining("1 archived") })
        }
        const agreed = (yield* preview).withFiles
        const later = yield* Seed.session({ ...subject.owner, brainId: subject.shared })
        expect((yield* Effect.flip(change(ren, subject, to(beta, { ownHandTo, leaveFilesOf: agreed }))))._tag).toBe(
          "Primitive.Conflict",
        )
        expect((yield* spaceOf(subject)).brain_change_state).toBeNull()
        expect(world.calls.filter((each) => each.call === "stop")).toEqual([])
        yield* change(ren, subject, to(beta, { ownHandTo, leaveFilesOf: (yield* preview).withFiles }))
        const changed = yield* settled(subject)
        expect([changed.brain_provider, changed.hand_placement]).toEqual([beta, "remote"])
        expect(yield* handsOf([...subject.chats, later])).toEqual(["remote", "remote", "remote"])
      }),
  )

  it.live("a chat that gets files after the request ends the change before anything stops, and says so", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { hasStandardMachine: true })
      const subject = yield* seeded
      const database = yield* Database.Service
      yield* send(ren, subject.chats[0])
      const left = yield* Seed.session({ ...subject.owner, brainId: subject.shared })
      yield* ren.spaces.changeBrain(subject.actor, subject.owner.spaceId, to(beta))
      yield* database.transaction((transaction) =>
        Effect.gen(function* () {
          yield* transaction
            .update(tables.session_hand)
            .set({ placement: "colocated" })
            .where(eq(tables.session_hand.session_id, subject.chats[1]))
          yield* HandChoices.give(transaction, [left], { placement: "colocated" })
          // oxlint-disable-next-line ren/no-comments -- This chat works elsewhere now, and was told that its files are still here.
          yield* transaction
            .update(tables.session_hand)
            .set({ state: "leaving", reserved_until: new Date(Date.now() + 60_000) })
            .where(eq(tables.session_hand.session_id, left))
          yield* HandChoices.give(transaction, [left], { placement: "standard" })
        }),
      )
      yield* ren.changes.start(subject.owner.spaceId)
      const space = yield* settled(subject)
      expect([space.brain_provider, space.brain_change_report]).toMatchObject([
        alpha,
        {
          isChanged: false,
          chatsNotCopied: 2,
          problems: [expect.stringContaining("2 chats have"), "Nothing has changed, and all chats work as before."],
        },
      ])
      expect(world.calls.filter((each) => each.call === "stop")).toEqual([])
    }),
  )

  it.live("a machine that Ren keeps for the work of a chat goes only when a person agreed to lose that work", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { hasStandardMachine: true })
      const subject = yield* seeded
      const [chat] = subject.chats
      yield* send(ren, chat)
      // oxlint-disable-next-line ren/no-comments -- The next machine of the brain could not start, and the chat uses another device by now.
      yield* Seed.updateMachine(subject.shared, {
        generation: 2,
        phase: "failed",
        binding: null,
        kept: [keptMachine(subject, { held: [chat] })],
      })
      expect(yield* ren.spaces.previewBrain(subject.actor, subject.owner.spaceId)).toMatchObject({ withFiles: [chat] })
      expect((yield* Effect.flip(change(ren, subject, to(beta))))._tag).toBe("Primitive.Conflict")
      yield* change(ren, subject, to(beta, { leaveFilesOf: [chat] }))
      expect((yield* settled(subject)).brain_provider).toBe(beta)
    }),
  )

  for (const isAnswering of [true, false])
    it.live(
      `a change ${isAnswering ? "waits until the earlier machines of its brains are gone" : "names an earlier machine that its provider did not destroy, and goes on"}`,
      () =>
        Effect.gen(function* () {
          const world = yield* hosts
          const ren = yield* startRen(world, {
            hasStandardMachine: true,
            limits: { earlierMachines: Duration.seconds(3) },
          })
          const subject = yield* seeded
          const database = yield* Database.Service
          yield* change(ren, subject, to(beta))
          yield* settled(subject)
          const [chat] = subject.chats
          const brain = Brain.ofSession(chat)
          yield* send(ren, chat)
          yield* suspended(chat, { isBusy: true })
          const kept = Struct.assign(keptMachine(subject, { held: [chat] }), {
            provider: beta,
            binding: { brain: "kept", generation: 1 },
          })
          const { generation } = (yield* brainOf(chat)).machine
          yield* Seed.updateMachine(brain, { generation: generation + 1, kept: [kept] })
          world.beta.state.isDestroying = isAnswering
          const starting = held()
          world.alpha.state.onCreate = starting.wait
          yield* change(ren, subject, to(alpha, { brainScope: "session", leaveFilesOf: [chat] }))
          const { brain_change_report: report } = yield* settled(subject)
          const after = (yield* brainOf(chat)).machine
          expect(after).toMatchObject({ id: Machine.ofBrain(brain), provider: alpha })
          expect(report?.problems.filter((each) => each.includes(`${after.id}/1`))).toHaveLength(isAnswering ? 0 : 1)
          if (isAnswering) {
            expect(world.beta.state.destroyed.filter((each) => each === "kept/1")).toHaveLength(1)
            expect(after.kept).toEqual([])
          }
          const told = yield* database.db
            .select({ note: tables.session_note.note })
            .from(tables.session_note)
            .where(eq(tables.session_note.session_id, chat))
          expect(told.filter((each) => each.note.type === "handReplaced")).toHaveLength(1)
          yield* starting.release
          yield* until(
            Effect.sync(() => sendsOf(world, chat).filter((each) => each.host === alpha)),
            (sent) => sent.length > 0,
          )
        }),
    )

  it.live("work that arrived on a machine that is gone since counts as files that a change would delete", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { hasStandardMachine: true })
      const subject = yield* seeded
      const [chat] = subject.chats
      yield* send(ren, chat)
      const arrivedOn = (generation: number) =>
        Seed.updateMachine(subject.shared, {
          generation: 3,
          phase: "failed",
          binding: null,
          kept: [keptMachine(subject, { held: [], arrived: [{ sessionId: chat, generation }] })],
        })
      yield* arrivedOn(3)
      expect(yield* ren.spaces.previewBrain(subject.actor, subject.owner.spaceId)).toMatchObject({ withFiles: [] })
      yield* arrivedOn(2)
      expect(yield* ren.spaces.previewBrain(subject.actor, subject.owner.spaceId)).toMatchObject({ withFiles: [chat] })
      expect((yield* Effect.flip(change(ren, subject, to(beta))))._tag).toBe("Primitive.Conflict")
    }),
  )

  it.live("a change that ends after the brains stopped does not say that nothing happened", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { hasStandardMachine: true })
      const subject = yield* seeded
      const database = yield* Database.Service
      yield* send(ren, subject.chats[0])
      yield* database.db.update(tables.session_hand).set({ placement: "colocated" })
      yield* ren.spaces.changeBrain(subject.actor, subject.owner.spaceId, to(beta, { leaveFilesOf: subject.chats }))
      // oxlint-disable-next-line ren/no-comments -- Ren stopped in this step, and an older Ren started a chat before the next one came.
      yield* database.db.update(tables.space).set({ brain_change_step: "stop" })
      const later = yield* Seed.session({ ...subject.owner, brainId: subject.shared })
      yield* database.transaction((transaction) => HandChoices.give(transaction, [later], { placement: "colocated" }))
      yield* ren.changes.start(subject.owner.spaceId)
      expect((yield* settled(subject)).brain_change_report).toMatchObject({
        isChanged: false,
        chatsNotCopied: 1,
        problems: [
          expect.stringContaining("1 chat has"),
          "Ren had stopped the brains by then. Each one starts again at its next message, but the files that this change was allowed to delete can be gone.",
        ],
      })
    }),
  )

  it.live("a sleeping chat of an older Ren keeps the machine that its brain gave it, not today's default", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const database = yield* Database.Service
      const [first, second] = [
        yield* Seed.machineTemplate(subject.owner.organizationId),
        yield* Seed.machineTemplate(subject.owner.organizationId),
      ]
      yield* send(ren, subject.chats[0])
      yield* database.db.delete(tables.session_hand).where(inArray(tables.session_hand.session_id, [...subject.chats]))
      const version = yield* database.transaction((transaction) => HandChoices.versionOf(transaction, first))
      yield* database.db
        .update(tables.brain)
        .set({
          hand: {
            placement: "remote",
            version: { ...Struct.omit(version, ["machineTemplateId"]), environmentTemplateId: first },
          },
        })
        .where(eq(tables.brain.id, subject.shared))
      yield* database.db
        .update(tables.space)
        .set({ hand_placement: "remote", hand_template_id: second })
        .where(eq(tables.space.id, subject.owner.spaceId))
      yield* change(ren, subject, to(beta))
      yield* settled(subject)
      const rows = yield* database.db.select().from(tables.session_hand)
      expect(rows.map((row) => row.template_id)).toEqual([first, first])
    }),
  )

  it.live("a machine for the chats of the old brain that cannot work is refused, also beside a default that can", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const database = yield* Database.Service
      const machineTemplateId = yield* Seed.machineTemplate(subject.owner.organizationId)
      const hand = { placement: "remote", machineTemplateId } as const
      const gone = { placement: "remote", machineTemplateId: MachineTemplate.ID.create() } as const
      expect(yield* Effect.flip(change(ren, subject, to(beta, { hand, ownHandTo: gone })))).toMatchObject({
        _tag: "Primitive.Invalid",
        field: "ownHandTo",
      })
      yield* database.transaction((transaction) =>
        HandChoices.give(transaction, [subject.chats[0]], { placement: "colocated" }),
      )
      expect(yield* Effect.flip(change(ren, subject, to(beta, { hand })))).toMatchObject({
        _tag: "Primitive.Invalid",
        field: "ownHandTo",
      })
      expect((yield* spaceOf(subject)).brain_change_state).toBeNull()
      expect(world.calls).toEqual([])
    }),
  )

  it.live("another machine for the chats of the old brain does not take the default that a person picked", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { hasStandardMachine: true })
      const subject = yield* seeded
      const database = yield* Database.Service
      yield* change(ren, subject, to(beta))
      yield* settled(subject)
      const deviceId = yield* Seed.device(
        { organizationId: subject.owner.organizationId, userId: subject.owner.createdBy },
        { name: "Mac mini", spaceIds: [subject.owner.spaceId] },
      )
      yield* database.db
        .update(tables.space)
        .set({ hand_placement: "device", hand_device_id: deviceId })
        .where(eq(tables.space.id, subject.owner.spaceId))
      yield* change(ren, subject, to(alpha, { ownHandTo: { placement: "colocated" } }))
      expect(yield* settled(subject)).toMatchObject({
        brain_provider: alpha,
        hand_placement: "device",
        hand_device_id: deviceId,
      })
    }),
  )

  it.live("a brain that needs a hand gives the chats Ren's standard machine, which they keep after a change back", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world, { hasStandardMachine: true })
      const subject = yield* seeded
      const database = yield* Database.Service
      yield* database.db
        .update(tables.space)
        .set({ hand_placement: "colocated" })
        .where(eq(tables.space.id, subject.owner.spaceId))
      // oxlint-disable-next-line ren/no-comments -- The chats of `seeded` have no hand of their own yet, as from an older Ren. This one picked a machine of a template.
      const picked = yield* Seed.session({ ...subject.owner, brainId: subject.shared })
      yield* Seed.bind({ sessionId: picked }, yield* Seed.machineTemplate(subject.owner.organizationId))
      for (const provider of [beta, alpha]) {
        yield* change(ren, subject, to(provider))
        const changed = yield* settled(subject)
        expect([changed.brain_provider, changed.hand_placement]).toEqual([provider, "standard"])
        expect(yield* handsOf([...subject.chats, picked])).toEqual(["standard", "standard", "remote"])
      }
    }),
  )

  it.live(
    "an older Ren that wakes a stopped brain before the switch delays it, and no chat stays on the old brain",
    () =>
      Effect.gen(function* () {
        const world = yield* hosts
        const ren = yield* startRen(world)
        const subject = yield* seeded
        const database = yield* Database.Service
        yield* send(ren, subject.chats[0])
        const other = yield* Seed.session(subject.owner)
        const older = { woke: false }
        world.alpha.state.onStop = () => Promise.resolve()
        yield* send(ren, other)
        const stopping = held()
        world.alpha.state.onStop = () => {
          if (older.woke) return Promise.resolve()
          older.woke = true
          return stopping.wait()
        }
        yield* change(ren, subject, to(beta))
        yield* stopping.entered
        yield* until(database.db.select({ phase: tables.machine.phase }).from(tables.machine), (rows) =>
          rows.some((row) => row.phase === "stopped"),
        )
        yield* database.db.update(tables.machine).set({ phase: "creating" }).where(eq(tables.machine.phase, "stopped"))
        yield* stopping.release
        yield* settled(subject)
        for (const chat of [...subject.chats, other]) {
          const found = yield* brainOf(chat)
          expect([found.chat.brain_id, found.machine.provider, found.machine.phase]).toEqual([
            Brain.ofSession(chat),
            beta,
            "stopped",
          ])
        }
      }),
  )

  it.live("a chat that was created before the switch starts on the new brain, not on the one it was given", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const database = yield* Database.Service
      yield* send(ren, subject.chats[0])
      const stopping = held()
      world.alpha.state.onStop = stopping.wait
      yield* change(ren, subject, to(beta))
      yield* stopping.entered
      const [, waiting] = subject.chats
      yield* database.db
        .update(tables.agent_session)
        .set({ started_at: null })
        .where(eq(tables.agent_session.id, waiting))
      yield* ren.brains.start(
        { sessionId: waiting, harness: "opencode", interactive: true },
        { organizationId: subject.owner.organizationId, spaceId: subject.owner.spaceId, brainId: subject.shared },
      )
      yield* stopping.release
      yield* settled(subject)
      const starts = yield* until(
        Effect.sync(() => world.calls.filter((each) => each.call === "start")),
        (found) => found.length > 0,
      )
      expect(starts).toMatchObject([{ host: beta, brain: Brain.ofSession(waiting), session: waiting }])
    }),
  )

  for (const origin of ["chat", "schedule"] as const)
    it.live(`a new chat (${origin}) whose brain was still starting gets its first message on the new brain`, () =>
      Effect.gen(function* () {
        const world = yield* hosts
        const ren = yield* startRen(world)
        const subject = yield* seeded
        const creating = held()
        world.alpha.state.onCreate = creating.wait
        const sessionId = Session.ID.create()
        yield* ren.sessions.create(
          { ...subject.owner, origin },
          {
            sessionId,
            harness: "opencode",
            interactive: true,
            initialMessage: {
              messageId: Session.MessageID.create(),
              prompt: { text: "Plot the sales" },
              sender: { userId: subject.owner.createdBy },
            },
          },
        )
        yield* creating.entered
        yield* change(ren, subject, to(beta))
        yield* settled(subject)
        yield* creating.release
        const starts = yield* until(
          Effect.sync(() => world.calls.filter((each) => each.call === "start")),
          (found) => found.length > 0,
        )
        expect(starts).toMatchObject([{ host: beta, brain: Brain.ofSession(sessionId), session: sessionId }])
      }),
    )

  it.live(
    "a start that read the old brain just before the switch goes to the new one, and does not wake the old one",
    () =>
      Effect.gen(function* () {
        const world = yield* hosts
        const ren = yield* startRen(world)
        const subject = yield* seeded
        const database = yield* Database.Service
        const locked = held()
        const sessionId = Session.ID.create()
        // oxlint-disable-next-line ren/no-comments -- A start reads the brain of its chat first, and then whether the creator is still a member.
        const lock = yield* database
          .transaction((transaction) =>
            transaction
              .select({ id: tables.member.id })
              .from(tables.member)
              .where(eq(tables.member.userId, subject.owner.createdBy))
              .for("update")
              .pipe(Effect.andThen(Effect.promise(() => locked.wait()))),
          )
          .pipe(Effect.forkScoped)
        yield* locked.entered
        yield* ren.sessions.create(subject.owner, { sessionId, harness: "opencode", interactive: true })
        yield* until(lockWaits, (waiting) => waiting > 0)
        yield* change(ren, subject, to(beta))
        yield* settled(subject)
        yield* locked.release
        yield* Fiber.join(lock)
        const starts = yield* until(
          Effect.sync(() => world.calls.filter((each) => each.call === "start")),
          (found) => found.length > 0,
        )
        expect(starts).toMatchObject([{ host: beta, brain: Brain.ofSession(sessionId), session: sessionId }])
        const old = (yield* database.db
          .select({ phase: tables.machine.phase })
          .from(tables.machine)
          .where(eq(tables.machine.id, Machine.ofBrain(subject.shared)))).at(0)
        expect(old?.phase).toBe("stopped")
      }),
  )

  it.live("a chat that is created while the switch commits gets the new brain, not the one of before", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const database = yield* Database.Service
      const agentId = yield* Seed.agent(subject.owner, "build", { isSubagent: false })
      const locked = held()
      const sessionId = Session.ID.create()
      const lock = yield* database
        .transaction((transaction) =>
          transaction
            .select({ id: tables.agent.id })
            .from(tables.agent)
            .where(eq(tables.agent.id, agentId))
            .for("update")
            .pipe(Effect.andThen(Effect.promise(() => locked.wait()))),
        )
        .pipe(Effect.forkScoped)
      yield* locked.entered
      const creating = yield* ren.sessions
        .create(subject.owner, { sessionId, harness: "opencode", interactive: true }, { agentId })
        .pipe(Effect.forkScoped)
      yield* until(lockWaits, (waiting) => waiting > 0)
      const changing = yield* change(ren, subject, to(beta)).pipe(Effect.forkScoped)
      yield* until(
        Effect.all({ space: spaceOf(subject), waiting: lockWaits }),
        (found) => found.space.brain_change_report !== null || found.waiting > 1,
      )
      yield* locked.release
      yield* Fiber.join(lock)
      yield* Fiber.join(creating)
      yield* Fiber.join(changing)
      yield* settled(subject)
      expect((yield* brainOf(sessionId)).chat.brain_id).toBe(Brain.ofSession(sessionId))
      const starts = yield* until(
        Effect.sync(() => world.calls.filter((each) => each.call === "start")),
        (found) => found.length > 0,
      )
      expect(starts).toMatchObject([{ host: beta, brain: Brain.ofSession(sessionId), session: sessionId }])
    }),
  )

  it.live("an idle chat opens on its new brain after a change: it does not say that the space was shut down", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const [chat] = subject.chats
      const database = yield* Database.Service
      yield* database.db
        .update(tables.agent_session)
        .set({ started_at: new Date() })
        .where(eq(tables.agent_session.id, chat))
      yield* send(ren, chat)
      yield* change(ren, subject, to(beta))
      yield* settled(subject)
      const member = { userId: subject.owner.createdBy, memberId: Auth.MemberID.create() }
      expect(yield* ren.brains.access(chat, member)).toMatchObject({ status: "starting" })
      const opened = yield* until(ren.brains.access(chat, member), (access) => access.status !== "starting")
      expect(opened).toMatchObject({ status: "ready", url: expect.stringContaining(world.beta.origin) })
    }),
  )

  it.live("an idle chat still opens after a second change that did not start", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const [chat] = subject.chats
      const database = yield* Database.Service
      yield* send(ren, chat)
      yield* change(ren, subject, to(beta))
      yield* settled(subject)
      yield* change(ren, subject, to(alpha))
      yield* settled(subject)
      const later = yield* Seed.session(subject.owner)
      yield* Seed.updateMachine(Brain.ofSession(later), { provider: alpha, binding: { brain: "x", generation: 1 } })
      yield* ren.spaces.changeBrain(subject.actor, subject.owner.spaceId, to(beta))
      yield* database.transaction((transaction) => HandChoices.give(transaction, [later], { placement: "colocated" }))
      yield* ren.changes.start(subject.owner.spaceId)
      expect((yield* settled(subject)).brain_change_report).toMatchObject({ isChanged: false })
      const member = { userId: subject.owner.createdBy, memberId: Auth.MemberID.create() }
      expect(yield* ren.brains.access(chat, member)).toMatchObject({ status: "starting" })
    }),
  )

  it.live("the report of a change names what an old brain could not confirm", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      yield* send(ren, subject.chats[0])
      world.alpha.state.isGone = true
      world.alpha.state.isDrained = false
      yield* change(ren, subject, to(beta))
      expect((yield* settled(subject)).brain_change_report).toMatchObject({
        isChanged: true,
        problems: [expect.stringContaining("did not sync all its chats")],
      })
    }),
  )

  it.live("a space cannot shut down in the middle of a change", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      yield* ren.spaces.changeBrain(subject.actor, subject.owner.spaceId, to(beta))
      const refused = yield* Effect.flip(ren.spaces.shutdown(subject.actor, subject.owner.spaceId, {}))
      expect(refused._tag).toBe("Primitive.Conflict")
    }),
  )

  it.live("a new default hand is saved with the new brain, and not when the change does not start", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      yield* change(ren, subject, to(beta))
      yield* settled(subject)
      yield* change(ren, subject, to(alpha, { hand: { placement: "colocated" } }))
      expect((yield* settled(subject)).hand_placement).toBe("colocated")
      // oxlint-disable-next-line ren/no-comments -- A new default counts for new chats, and this one has files on the brain's machine.
      const later = yield* Seed.session({ ...subject.owner, brainId: subject.shared })
      const database = yield* Database.Service
      yield* database.transaction((transaction) => HandChoices.give(transaction, [later], { placement: "colocated" }))
      yield* send(ren, later)
      const machineTemplateId = yield* Seed.machineTemplate(subject.owner.organizationId)
      const hand = { placement: "remote", machineTemplateId } as const
      const refused = yield* Effect.flip(change(ren, subject, to(beta, { hand, ownHandTo: hand })))
      expect(refused._tag).toBe("Primitive.Conflict")
      expect(yield* spaceOf(subject)).toMatchObject({ brain_provider: alpha, hand_placement: "colocated" })
    }),
  )

  it.live("a space with chats cannot change its provider with a save of its settings", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      const refused = yield* Effect.flip(
        ren.spaces.update(subject.actor, subject.owner.spaceId, {
          brain: { provider: beta, machineTemplateId: null },
        }),
      )
      expect(refused).toMatchObject({ _tag: "Primitive.Invalid", field: "brain" })
      const unknown = yield* Effect.flip(change(ren, subject, to(MachineProvider.ID.make("gamma"))))
      expect(unknown).toMatchObject({ _tag: "Primitive.Invalid", field: "brain" })
      const missing = yield* Effect.flip(
        change(ren, subject, {
          brain: { provider: beta, machineTemplateId: MachineTemplate.ID.create() },
        }),
      )
      expect(missing._tag).toBe("Primitive.Invalid")
      expect(world.calls).toEqual([])
    }),
  )

  it.live("a brain that needs a hand serves one chat, and a change back shares the space's brain again", () =>
    Effect.gen(function* () {
      const world = yield* hosts
      const ren = yield* startRen(world)
      const subject = yield* seeded
      yield* change(ren, subject, to(beta))
      yield* settled(subject)
      const database = yield* Database.Service
      const placement = { organizationId: subject.owner.organizationId, spaceId: subject.owner.spaceId }
      const created = Session.ID.create()
      const assign = (sessionId: Session.ID) =>
        database.transaction((transaction) => ren.registry.assign(transaction, { ...placement, sessionId }))
      expect(yield* assign(created)).toBe(Brain.ofSession(created))
      yield* change(ren, subject, to(alpha))
      yield* settled(subject)
      expect(yield* assign(Session.ID.create())).toBe(subject.shared)
      for (const chat of subject.chats) {
        const found = yield* brainOf(chat)
        expect([found.chat.brain_id, found.machine.id]).toEqual([subject.shared, Machine.ofBrain(subject.shared)])
      }
    }),
  )
})
