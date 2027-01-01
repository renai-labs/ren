import { afterAll, beforeAll, expect, setDefaultTimeout } from "bun:test"
import { Shared } from "@ren/brain/testing"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Session } from "@ren/schema/session"
import { eq } from "drizzle-orm"
import { Effect, Layer, Schedule } from "effect"
import { join } from "node:path"
import { Access } from "../src/access.js"
import { Brains } from "../src/brains.js"
import { MachineProvider } from "../src/machine-provider.js"
import { Machines } from "../src/machines.js"
import { BrainErase } from "../src/brain-erase.js"
import { BrainRegistry } from "../src/brain-registry.js"
import { EgressControl } from "../src/egress-control.js"
import { Models } from "../src/models.js"
import { Onboarding } from "../src/onboarding.js"
import { SessionNotes } from "../src/session-notes.js"
import { SessionRunner } from "../src/session/runner.js"
import { OpenCodeStore } from "../src/session/opencode-store.js"
import { SpaceBrain } from "../src/space-brain.js"
import { Space } from "../src/space.js"
import { testEffect } from "./lib/effect.js"
import { Host } from "./lib/host.js"
import { ModelsStub } from "./lib/models-stub.js"
import { Seed } from "./lib/seed.js"

setDefaultTimeout(180_000)

const stub = Shared.stub()

const configured = Shared.access({ stub: Shared.apiKey("sk-configured") }, stub.url)

const models = Layer.succeed(
  Models.Service,
  ModelsStub.of({
    catalog: () => Effect.succeed(Models.catalog(configured)),
    closed: () => Effect.succeed({}),
    providers: () => Effect.succeed(Models.registrations(Models.catalog(configured))),
    baseUrls: Effect.sync(() => Models.catalog(configured).endpoints.map((endpoint) => endpoint.baseUrl)),
    brainAccess: () => Effect.succeed(configured),
  }),
)

const second = MachineProvider.ID.make("second")

// oxlint-disable-next-line ren/no-comments -- Two providers of real brain processes, each with its own folder: a brain of one never sees the disk of the other.
const providers = (root: string) =>
  Machines.layer([
    Host.local({ root: join(root, "first") }),
    Effect.map(Host.local({ root: join(root, "second") }), (provider) =>
      Object.assign(provider, { id: second, info: Object.assign(provider.info, { id: second, title: "Second" }) }),
    ),
  ])

const services = Layer.mergeAll(
  SpaceBrain.layer,
  Space.layer.pipe(Layer.provide([Onboarding.layer, Access.layer, EgressControl.layerNone])),
  SessionRunner.layer.pipe(Layer.provide(BrainRegistry.layer)),
)

const it = testEffect(
  services.pipe(
    Layer.provideMerge(
      Host.layerServing({}, models, Host.noTemplates, Layer.empty, undefined, { synced: true, sandbox: providers }),
    ),
    Layer.provideMerge(Testing.layer),
  ),
)

const until = <A, E, R>(effect: Effect.Effect<A, E, R>, isDone: (value: A) => boolean) =>
  effect.pipe(Effect.repeat({ until: isDone, schedule: Schedule.spaced("100 millis") }), Effect.timeout("60 seconds"))

it.live("a chat in the middle of a turn continues on a brain of another provider, with its history", () =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    const sessions = yield* SessionRunner.Service
    const spaces = yield* Space.Service
    const changes = yield* SpaceBrain.Service
    const owner = yield* Seed.owner()
    const actor = { userId: owner.createdBy, organizationId: owner.organizationId, roles: ["owner"] }
    const sessionId = Session.ID.create()
    const turn = stub.script({ hold: true })
    yield* Effect.addFinalizer(() => Effect.sync(turn.release))
    const continuing = stub.waitFor((call) => call.text.includes("Ren replaced your device"))
    yield* sessions.create(owner, {
      sessionId,
      harness: "opencode",
      interactive: true,
      initialMessage: {
        messageId: Session.MessageID.create(),
        prompt: { text: `plot the sales ${turn.marker}` },
        sender: { userId: owner.createdBy },
      },
    })
    yield* Effect.promise(() => turn.called())
    const chat = database.db
      .select({
        brainId: Database.Schema.agent_session.brain_id,
        isBusy: OpenCodeStore.isBusy(Database.Schema.agent_session.id),
        provider: Database.Schema.machine.provider,
        waiting: SessionNotes.isContinuing(Database.Schema.brain.id),
      })
      .from(Database.Schema.agent_session)
      .innerJoin(Database.Schema.brain, eq(Database.Schema.brain.id, Database.Schema.agent_session.brain_id))
      .innerJoin(Database.Schema.machine, eq(Database.Schema.machine.id, Database.Schema.brain.machine_id))
      .where(eq(Database.Schema.agent_session.id, sessionId))
      .pipe(Effect.map((rows) => rows.at(0)))
    yield* until(chat, (row) => row?.isBusy === true)
    const before = yield* chat
    yield* spaces.changeBrain(actor, owner.spaceId, {
      brain: { provider: second, machineTemplateId: null },
      leaveFilesOf: [sessionId],
    })
    yield* changes.start(owner.spaceId)
    const continued = yield* Effect.promise(() => continuing).pipe(Effect.timeout("90 seconds"))
    expect(JSON.stringify(continued.body.messages)).toContain(turn.marker)
    const after = yield* until(chat, (row) => row?.provider === second && !row.waiting)
    expect(after?.brainId).toBe(before?.brainId)
    const report = (yield* database.db
      .select({ report: Database.Schema.space.brain_change_report })
      .from(Database.Schema.space)
      .where(eq(Database.Schema.space.id, owner.spaceId))).at(0)?.report
    expect(report).toMatchObject({ isChanged: true, chatsNotCopied: 0 })
  }),
)

const worker = { url: "", port: 0, dispose: () => Promise.resolve() }
beforeAll(async () => {
  Object.assign(worker, await Host.wrangler())
}, 180_000)
afterAll(() => worker.dispose())

const cloudflare = MachineProvider.ID.make("cloudflare")
const local = MachineProvider.ID.make("local")

testEffect(
  Layer.unwrap(Effect.sync(() => Host.eachLayer(worker, models, services))).pipe(Layer.provideMerge(Testing.layer)),
).live("a chat in the middle of a turn goes from a machine to Cloudflare, back, and there again", () =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    const sessions = yield* SessionRunner.Service
    const spaces = yield* Space.Service
    const changes = yield* SpaceBrain.Service
    const brains = yield* Brains.Service
    const registry = yield* Machines.Registry
    const owner = yield* Seed.owner()
    const actor = { userId: owner.createdBy, organizationId: owner.organizationId, roles: ["owner"] }
    const sessionId = Session.ID.create()
    const machine = Database.Schema.machine
    const chat = database.db
      .select({
        isBusy: OpenCodeStore.isBusy(Database.Schema.agent_session.id),
        provider: machine.provider,
        generation: machine.generation,
        waiting: SessionNotes.isContinuing(Database.Schema.brain.id),
      })
      .from(Database.Schema.agent_session)
      .innerJoin(Database.Schema.brain, eq(Database.Schema.brain.id, Database.Schema.agent_session.brain_id))
      .innerJoin(machine, eq(machine.id, Database.Schema.brain.machine_id))
      .where(eq(Database.Schema.agent_session.id, sessionId))
      .pipe(Effect.map((rows) => rows.at(0)))
    const running = registry.get(local).pipe(
      Effect.flatMap(MachineProvider.managed),
      Effect.flatMap((provider) => provider.life.list),
      Effect.map((found) => found.length),
    )
    // oxlint-disable-next-line ren/no-comments -- Cloudflare has no machine of its own, and this Ren no standard one: these chats have no tools.
    yield* database.db
      .update(Database.Schema.space)
      .set({ hand_placement: "none", brain_scope: "session" })
      .where(eq(Database.Schema.space.id, owner.spaceId))
    const markers: Array<string> = []
    const generations: Array<number> = []
    const first = stub.script({ hold: true })
    yield* Effect.addFinalizer(() => Effect.sync(first.release))
    markers.push(first.marker)
    yield* sessions.create(owner, {
      sessionId,
      harness: "opencode",
      interactive: true,
      initialMessage: {
        messageId: Session.MessageID.create(),
        prompt: { text: `plot the sales ${first.marker}` },
        sender: { userId: owner.createdBy },
      },
    })
    yield* Effect.promise(() => first.called())

    for (const provider of [cloudflare, local, cloudflare]) {
      yield* until(chat, (row) => row?.isBusy === true)
      const before = stub.calls.length
      yield* spaces.changeBrain(actor, owner.spaceId, {
        brain: { provider, machineTemplateId: null },
        leaveFilesOf: [sessionId],
      })
      yield* changes.start(owner.spaceId)
      const after = yield* until(
        chat,
        (row) => row?.provider === provider && !row.waiting && !row.isBusy && stub.calls.length > before,
      )
      generations.push(after?.generation ?? 0)
      const turns = stub.calls.slice(before).filter((call) => call.text.includes("Ren restarted this chat"))
      expect(turns).toHaveLength(1)
      for (const marker of markers) expect(JSON.stringify(turns[0]?.body.messages)).toContain(marker)
      expect(yield* running).toBe(provider === local ? 1 : 0)
      expect(yield* database.db.select().from(Database.Schema.brain_erase).where(BrainErase.isWaiting)).toEqual([])

      const next = stub.script({ hold: true })
      yield* Effect.addFinalizer(() => Effect.sync(next.release))
      markers.push(next.marker)
      yield* brains.send({
        sessionId,
        messageId: Session.MessageID.create(),
        prompt: { text: `and again ${next.marker}` },
        delivery: "steer",
        sender: { userId: owner.createdBy },
      })
      yield* Effect.promise(() => next.called())
    }
    // oxlint-disable-next-line ren/no-comments -- The brain keeps its ID, so its object, which it left before, only takes a higher generation.
    expect(generations).toEqual([...new Set(generations)].toSorted((a, b) => a - b))
  }),
)
