import { expect } from "bun:test"
import { Database } from "bun:sqlite"
import { testEffect } from "@ren/executor/testing"
import { createEmbeddedRoutes } from "@opencode/server/routes"
import { SessionID } from "@opencode/schema/session-id"
import { HandAccess } from "../src/hand/access.js"
import { HandError } from "../src/hand/error.js"
import { OpenCodeFixtures } from "@ren/opencode-transcript/testing"
import { HandConnections } from "../src/hand/connections.js"
import { GenerationRetiredError } from "@ren/brain-api/errors"
import { type PullApps, type PullHand, PullReply, PullRequest } from "@ren/brain-api/ren-api"
import { AppCatalog } from "@ren/schema/app-catalog"
import { App } from "@ren/schema/app"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { Models } from "@ren/schema/models"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { Space } from "@ren/schema/space"
import { Context, DateTime, Effect, Fiber, Layer, Option, Ref, Schedule, Schema, Struct, Tracer } from "effect"
import { FetchHttpClient, HttpServer } from "effect/http"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AppStore } from "../src/app-store.js"
import { ChannelStore } from "../src/channel-store.js"
import { MemoryStore } from "../src/memory-store.js"
import { BrainKeys } from "../src/brain-keys.js"
import { BrainStorage } from "../src/brain-storage.js"
import { Brain } from "../src/brain.js"
import { CredentialEnv } from "../src/credential-env.js"
import { ChatSettings } from "../src/chat-settings.js"
import { Env } from "../src/env.js"
import { Fence } from "../src/fence.js"
import { Harness } from "../src/harness/harness.js"
import { OpenCodeHarness } from "../src/harness/opencode/harness.js"
import { OpenCodeServer } from "../src/harness/opencode/server.js"
import { CurrentToken } from "../src/current-token.js"
import { HotReload } from "../src/hot-reload.js"
import { ModelCatalog } from "../src/model-catalog.js"
import { ModelRefresh } from "../src/model-refresh.js"
import { ModelStore } from "../src/model-store.js"
import { RenAddress } from "../src/ren-address.js"
import { Jobs } from "../src/jobs.js"
import { ProcessScheduler } from "../src/process/scheduler.js"
import { Scheduler } from "../src/scheduler.js"
import { TestAccess } from "./lib/access.js"
import { FakeRen } from "./lib/ren.js"
import { TestSettings } from "./lib/settings.js"
import { TestToken } from "./lib/token.js"
import { Shared } from "./lib/shared.js"

const it = testEffect(Layer.empty)

const provenance = { appId: App.ID.create(), appSlug: "notes" }

const catalog = Schema.decodeUnknownSync(AppCatalog.Info)({
  fingerprint: "packages",
  catalog: {
    apps: [{ ...provenance, name: "Notes", profiles: [] }],
    skills: [
      {
        ...provenance,
        slug: "notes",
        declaration: {
          type: "content",
          description: "Read notes",
          instructions: "Read the guide.",
          files: { "guide.md": "Notes guide" },
          requiredCredentials: [],
        },
      },
      {
        ...provenance,
        slug: "upstream",
        declaration: {
          type: "upstream",
          upstream: { url: "https://github.com/example/notes", ref: "main", path: "skills/notes" },
          requiredCredentials: [],
        },
      },
    ],
    mcps: [
      {
        ...provenance,
        slug: "remote",
        server: "remote__team",
        profile: { id: "apf_team", slug: "team", name: "Team", kind: "shared" },
        label: "MCP_REMOTE__TEAM",
        declaration: {
          name: "Remote",
          description: "Read remote notes",
          transport: { type: "remote", url: "https://notes.invalid/mcp" },
          auth: { type: "header", name: "Authorization", credential: "NOTES_KEY" },
          requiredCredentials: [{ kind: "env", name: "NOTES_KEY", optional: false }],
          timeouts: { startup: 1000, catalog: 2000, execution: 3000 },
        },
      },
      {
        ...provenance,
        slug: "local",
        server: "local",
        profile: null,
        label: null,
        declaration: {
          name: "Local",
          description: "Read local notes",
          transport: { type: "local", command: ["notes", "--stdio"], cwd: "notes", env: { MODE: "read" } },
          auth: { type: "none" },
          requiredCredentials: [],
        },
      },
      {
        ...provenance,
        slug: "provider",
        server: "provider__team",
        profile: { id: "apf_team", slug: "team", name: "Team", kind: "shared" },
        label: "MCP_PROVIDER__TEAM",
        declaration: {
          name: "Provider",
          description: "Read provider notes",
          transport: { type: "provider", provider: "composio", integration: "notion" },
          auth: { type: "oauth", tokenEndpointAuth: "none" },
          requiredCredentials: [],
        },
      },
    ],
    unavailable: [],
  },
})

const empty: AppCatalog.Info = {
  fingerprint: "empty",
  catalog: { apps: [], skills: [], mcps: [], unavailable: [] },
}

const open = Effect.fnUntraced(function* (
  options: { readonly active?: boolean; readonly pullIntervalMs?: number; readonly saved?: AppCatalog.Info } = {},
) {
  const directory = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ren-hot-reload-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  )
  const saved = options.saved
  if (saved) yield* Effect.promise(() => Bun.write(join(directory, "ren:apps"), JSON.stringify(saved)))
  const writes: Array<string> = []
  const failing = new Set<string>()
  const storage = Layer.succeed(BrainStorage.Service, {
    get: async (key) => {
      const file = Bun.file(join(directory, key))
      return (await file.exists()) ? file.text() : undefined
    },
    put: async (key, value) => {
      if (failing.delete(key)) throw new Error(`storage refused ${key}`)
      writes.push(key)
      await Bun.write(join(directory, key), value)
    },
    delete: (key) => rm(join(directory, key), { force: true }),
  })
  const requests: Array<PullRequest> = []
  const reply = {
    publicKeys: TestToken.publicKeys,
    layers: TestSettings.layers(),
    chats: [],
    deleted: [],
    env: { variables: {}, placeholders: {} },
  } satisfies PullReply
  const state: {
    reply: PullReply
    hold?: { readonly entered: PromiseWithResolvers<void>; readonly release: PromiseWithResolvers<void> }
    retired?: boolean
    down?: boolean
  } = { reply }
  const token = yield* Effect.promise(() => FakeRen.brainToken())
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => {
          if (new URL(request.url).pathname !== "/host/pull") return new Response(null, { status: 404 })
          if (request.headers.get("authorization") !== `Bearer ${token}`) return new Response(null, { status: 401 })
          const payload = Schema.decodeUnknownSync(PullRequest)(await request.json())
          requests.push(payload)
          if (state.down) return new Response("Ren is down", { status: 503 })
          if (state.retired)
            return Response.json(
              Schema.encodeSync(GenerationRetiredError)(
                new GenerationRetiredError({ message: "generation 1 is retired" }),
              ),
              { status: 403 },
            )
          const hold = state.hold
          delete state.hold
          if (hold) {
            hold.entered.resolve()
            await hold.release.promise
          }
          const answered = state.reply
          const chats = FakeRen.chatsOf(payload, answered)
          return Response.json(Schema.encodeSync(Schema.toCodecJson(PullReply))(Struct.assign(answered, { chats })))
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  )
  const info = Layer.succeed(Brain.Info, {
    brainId: TestToken.brain,
    generation: 1,
    version: "test",
    vars: Schema.decodeUnknownSync(Env.Vars)({
      REN_URL: server.url.origin,
      ...TestToken.vars,
      ...(options.pullIntervalMs !== undefined && { PULL_INTERVAL_MS: String(options.pullIntervalMs) }),
    }),
    nextAlarm: Effect.succeedNone,
  })
  const resets = { count: 0 }
  const released: Array<Session.ID> = []
  // oxlint-disable-next-line ren/no-comments -- The brain's real connections, which record what the pull closes; no session reaches a hand in these tests.
  const connections = Layer.effect(
    HandConnections.Service,
    Effect.map(HandConnections.Service, (real) =>
      HandConnections.Service.of({
        ...real,
        reset: Effect.sync(() => void (resets.count += 1)).pipe(Effect.andThen(real.reset)),
        answers: () => Effect.succeed(true),
        drop: () => Effect.void,
        release: (sessionId) =>
          Effect.sync(() => void released.push(sessionId)).pipe(Effect.andThen(real.release(sessionId))),
      }),
    ),
  ).pipe(
    Layer.provide(HandConnections.layer),
    Layer.provide(
      Layer.succeed(
        HandAccess.Service,
        HandAccess.Service.of({
          open: () => Effect.fail(HandError.failed("noHand", "This chat has no device.")),
          ...TestAccess.withoutCheckpoints,
          renew: () => Effect.void,
        }),
      ),
    ),
  )
  const services = yield* Layer.build(
    HotReload.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          CurrentToken.layer(server.url.origin),
          ModelRefresh.layer(server.url.origin).pipe(Layer.provide(CurrentToken.layer(server.url.origin))),
          BrainKeys.layer,
          RenAddress.layer(server.url.origin),
          Layer.unwrap(
            Effect.gen(function* () {
              const settings = yield* ChatSettings.Service
              const apps = yield* AppStore.Service
              const memory = yield* MemoryStore.Service
              return Harness.layer(
                options.active
                  ? Effect.gen(function* () {
                      const host = yield* OpenCodeServer.make(
                        (replacements) =>
                          createEmbeddedRoutes(
                            {
                              database: { path: join(directory, "opencode.db") },
                              config: {
                                directory,
                                project: false,
                                content: Shared.vars(Shared.stub().url).OPENCODE_CONFIG,
                              },
                              models: { fetch: false },
                              fs: { filewatcher: false, fff: false },
                            },
                            replacements,
                          ).pipe(Layer.provide(HttpServer.layerServices)),
                        [],
                        () => Effect.succeedNone,
                        Option.none(),
                        {
                          saved: Option.some(settings.saved),
                          apps: yield* apps.current,
                          directoryOf: (sessionId) => join(directory, sessionId),
                          makeDirectory: (path) => Effect.promise(() => mkdir(path, { recursive: true })),
                        },
                      )
                      return yield* OpenCodeHarness.make(
                        host,
                        [],
                        Option.some(settings),
                        Option.none(),
                        yield* memory.current,
                      )
                    })
                  : Effect.die(new Error("A pull must not open the closed harness")),
              )
            }),
          ),
        ),
      ),
      Layer.provideMerge(
        Layer.mergeAll(
          ModelStore.layer,
          AppStore.layer,
          ChannelStore.layer,
          MemoryStore.layer,
          ChatSettings.layer,
          Brain.activityLayer,
          CredentialEnv.layer,
          ModelCatalog.layer,
        ),
      ),
      Layer.provideMerge(connections),
      Layer.provideMerge(Fence.layer),
      Layer.provideMerge(storage),
      Layer.provideMerge(info),
      Layer.provide(FetchHttpClient.layer),
    ),
  )
  yield* Context.get(services, ModelStore.Service).keepBrainToken(token)
  const path = join(directory, "ren:apps")
  const activity = Context.get(services, Brain.Activity)
  const reload = Context.get(services, HotReload.Service)
  const harness = Context.get(services, Harness.Service)
  const holdInFlight = (chat: Session.ID) =>
    Brain.holdInFlight(chat).pipe(Effect.provideService(Brain.Activity, activity))
  const scheduler = Context.get(yield* Layer.build(Layer.fresh(ProcessScheduler.layer)), Scheduler.Service)
  return {
    path,
    directory,
    requests,
    scheduler,
    runPullJob: Jobs.pull.pipe(Effect.provideService(Scheduler.Service, scheduler), Effect.provide(services)),
    startPullJob: scheduler.job(
      "pull",
      Jobs.pull.pipe(Effect.provideService(Scheduler.Service, scheduler), Effect.provide(services)),
    ),
    writes,
    resets,
    released,
    activity,
    reload,
    harness,
    holdInFlight,
    settings: Context.get(services, ChatSettings.Service),
    start: (sessionId: Session.ID) =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* holdInFlight(sessionId)
          yield* reload.pull
          const instance = yield* harness.get
          yield* instance.start({ sessionId, harness: "opencode", interactive: true })
        }),
      ),
    setDown: (down: boolean) => {
      state.down = down
    },
    holdNextPull: () => {
      const hold = { entered: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() }
      state.hold = hold
      return { entered: Effect.promise(() => hold.entered.promise), release: () => hold.release.resolve() }
    },
    env: Context.get(services, CredentialEnv.Service),
    catalog: Context.get(services, ModelCatalog.Service),
    fence: Context.get(services, Fence.Service),
    failNextWrite: (key: string) => void failing.add(key),
    retire: () => {
      state.retired = true
    },
    answer: (apps?: PullApps, update: Partial<Omit<PullReply, "apps">> = {}) => {
      state.reply = { ...reply, ...update, ...(apps && { apps }) }
    },
    saved: Effect.promise(() => Bun.file(path).text()).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(AppCatalog.Info))),
    ),
  }
})

it.live("a pull with the same full state writes nothing and keeps the harness closed (HR9)", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    opened.answer(catalog, { env: { variables: {}, placeholders: { NOTES_KEY: "ren:NOTES_KEY" } } })
    yield* opened.reload.pull
    expect(yield* opened.saved).toEqual(catalog)
    expect((yield* opened.env.current).placeholders).toEqual({ NOTES_KEY: "ren:NOTES_KEY" })
    const written = opened.writes.length
    yield* opened.reload.pull
    expect(opened.writes.slice(written).filter((key) => key !== "ren:public-keys")).toEqual([])
    opened.answer(empty)
    yield* opened.reload.pull
    expect(yield* opened.saved).toEqual(empty)
    expect((yield* opened.env.current).placeholders).toEqual({})
    expect(yield* opened.harness.state).toEqual({ isOpen: false, holders: 0 })
  }),
)

it.live("a pull names the catalog the brain got, and a reply without one keeps it", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    opened.answer(catalog)
    yield* opened.reload.pull
    opened.answer()
    yield* opened.reload.pull
    const request = {
      version: "test",
      keyIds: expect.any(Array),
      sessions: [],
      roots: [],
      chatsNeeded: [],
      features: ["delivered", "notes"],
    }
    expect(opened.requests).toEqual([request, { ...request, appsFingerprint: catalog.fingerprint }])
    expect(yield* opened.saved).toEqual(catalog)
  }),
)

it.live("a pull saves registered providers and closed connections, and a pull without them keeps the last ones", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const endpoints = (ids: ReadonlyArray<string>): Models.Catalog => ({
      endpoints: [
        {
          id: "ren",
          name: "Ren",
          protocol: "openai-chat",
          baseUrl: "https://llm.ren.test/v1",
          models: ids.map((id) => ({ id, type: "chat" as const, protocol: "openai-chat" as const })),
        },
      ],
    })
    opened.answer(undefined, { providers: Models.registrations(endpoints(["first"])) })
    yield* opened.reload.pull
    expect(yield* opened.catalog.current).toEqual(Option.some(endpoints(["first"])))
    opened.answer()
    yield* opened.reload.pull
    expect(yield* opened.catalog.current).toEqual(Option.some(endpoints(["first"])))
    opened.answer(undefined, { providers: Models.registrations(endpoints(["first", "second"])) })
    yield* opened.reload.pull
    expect(yield* opened.catalog.current).toEqual(Option.some(endpoints(["first", "second"])))
    const closed = { "openai:subscription": "OpenAI doesn’t allow its subscriptions." }
    opened.answer(undefined, { providers: Models.registrations(endpoints(["first", "second"])), closed })
    yield* opened.reload.pull
    expect(yield* opened.catalog.current).toEqual(
      Option.some({ endpoints: endpoints(["first", "second"]).endpoints, closed }),
    )
  }),
)

it.live("a pull with another compute revision closes the brain's hand connections; the first and the same do not", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const resetsAt = Effect.fnUntraced(function* (computeRevision: number) {
      opened.answer(undefined, { computeRevision })
      yield* opened.reload.pull
      return opened.resets.count
    })
    expect([yield* resetsAt(1), yield* resetsAt(1), yield* resetsAt(2)]).toEqual([0, 0, 1])
  }),
)

it.live("a pull closes the hand connection of a chat whose hand is another one now, and of no other chat", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const moved = Session.ID.create()
    const other = Session.ID.create()
    const machine = Machine.ID.create()
    yield* Effect.forEach([moved, other], opened.holdInFlight, { discard: true })
    const pullWith = Effect.fnUntraced(function* (hand: Partial<PullHand>) {
      const chatOn = (id: Session.ID, own: Partial<PullHand>) => ({
        id,
        agent: null,
        archived: false,
        hand: {
          placement: "remote",
          name: "Sandbox",
          machineId: null,
          generation: null,
          folder: Hand.Directory.make(`/workspace/${id}`),
          canGetKeys: true,
          status: "ready",
          changedAt: DateTime.makeUnsafe(0),
          ...own,
        },
      })
      opened.released.length = 0
      opened.answer(undefined, { computeRevision: Date.now(), chats: [chatOn(moved, hand), chatOn(other, {})] })
      yield* opened.reload.pull
      return [...opened.released]
    })
    const first = { machineId: machine, generation: 1 }
    expect(
      yield* Effect.forEach(
        [
          {},
          first,
          { ...first, status: "asleep", changedAt: DateTime.makeUnsafe(1) },
          { ...first, generation: 2 },
          { ...first, generation: 2, placement: "colocated" },
          { machineId: Machine.ID.create(), generation: 1, placement: "colocated" },
        ],
        pullWith,
      ),
    ).toEqual([[], [], [], [moved], [moved], [moved]])
    expect(opened.resets.count).toBe(0)
  }),
)

it.live(
  "a pull closes the connection of a chat when Ren names its hand for the first time, only if the hand can be another one",
  () =>
    Effect.gen(function* () {
      const opened = yield* open()
      const chat = Session.ID.create()
      yield* opened.holdInFlight(chat)
      const named = {
        placement: "device",
        name: "Ada’s MacBook",
        machineId: Machine.ID.create(),
        generation: 1,
        folder: null,
        canGetKeys: false,
        status: "ready",
        changedAt: DateTime.makeUnsafe(0),
      }
      const releasedAt = Effect.fnUntraced(function* (computeRevision: number) {
        opened.answer(undefined, { computeRevision: 1, chats: [{ id: chat, agent: null, archived: false }] })
        yield* opened.reload.pull
        opened.released.length = 0
        opened.answer(undefined, { computeRevision, chats: [{ id: chat, agent: null, archived: false, hand: named }] })
        yield* opened.reload.pull
        return [...opened.released]
      })
      expect([yield* releasedAt(1), yield* releasedAt(2)]).toEqual([[], [chat]])
    }),
)

it.live("a chat whose files a person asked for stays marked until a pull can name it", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const sessionId = Session.ID.create()
    yield* Ref.set(opened.activity.touched, new Set([sessionId]))
    yield* opened.reload.pull
    expect([opened.requests.at(-1)?.sessions, yield* Ref.get(opened.activity.touched)]).toEqual([
      [],
      new Set([sessionId]),
    ])
  }),
)

it.live("a failed catalog save still applies the rest of the pull and is retried on the next one", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    yield* Effect.promise(() => mkdir(opened.path))
    opened.answer(catalog, { env: { variables: {}, placeholders: { NOTES_KEY: "ren:NOTES_KEY" } } })
    yield* opened.reload.pull
    expect((yield* opened.env.current).placeholders).toEqual({ NOTES_KEY: "ren:NOTES_KEY" })
    yield* Effect.promise(() => rm(opened.path, { recursive: true }))
    yield* opened.reload.pull
    expect(yield* opened.saved).toEqual(catalog)
    opened.failNextWrite("ren:apps")
    opened.answer(empty)
    yield* opened.reload.pull
    expect(yield* opened.saved).toEqual(catalog)
    yield* opened.reload.pull
    expect(yield* opened.saved).toEqual(empty)
    expect(opened.requests.map((request) => request.appsFingerprint)).toEqual([
      undefined,
      undefined,
      catalog.fingerprint,
      catalog.fingerprint,
    ])
  }),
)

it.live(
  "a brain that starts with a saved catalog asks for the full one, because an older brain may have saved it",
  () =>
    Effect.gen(function* () {
      const opened = yield* open({ saved: catalog })
      opened.answer(catalog)
      yield* opened.reload.pull
      yield* opened.reload.pull
      expect(opened.requests.map((request) => request.appsFingerprint)).toEqual([undefined, catalog.fingerprint])
    }),
)

it.live("a pull that dies on a storage write does not stop later triggers from pulling", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    opened.failNextWrite("ren:settings-layers")
    opened.answer(undefined, { layers: TestSettings.layers({ ren: { instructions: "First." } }) })
    yield* opened.startPullJob
    yield* Effect.sync(() => opened.requests.length).pipe(
      Effect.repeat({ until: (count) => count >= 1, schedule: Schedule.spaced("10 millis") }),
    )
    opened.answer(undefined, { layers: TestSettings.layers({ ren: { instructions: "Second." } }) })
    yield* opened.scheduler.trigger("pull")
    yield* Effect.sync(() => opened.requests.length).pipe(
      Effect.repeat({ until: (count) => count >= 2, schedule: Schedule.spaced("10 millis") }),
      Effect.timeout("3 seconds"),
    )
  }),
)

it.live("a catalog that a pull saved but could not apply reaches the open chat at the next pull", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    opened.answer(empty)
    yield* opened.reload.pull
    const harness = yield* opened.harness.get
    const sessionId = Session.ID.create()
    yield* opened.start(sessionId)
    const applied = Effect.map(
      harness.configuration,
      (all) => all.find((location) => location.directory.endsWith(sessionId))?.appFingerprint,
    )
    opened.failNextWrite("ren:settings-layers")
    opened.answer(catalog, { layers: TestSettings.layers({ ren: { instructions: "Changed." } }) })
    yield* opened.reload.pull
    expect([yield* opened.saved, yield* applied]).toEqual([catalog, Option.some(empty.fingerprint)])
    yield* opened.reload.pull
    expect(yield* applied).toEqual(Option.some(catalog.fingerprint))
  }),
)

it.live("a retired generation fences itself on its pull and applies nothing after that", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    opened.answer(catalog)
    yield* opened.reload.pull
    opened.retire()
    opened.answer(empty)
    yield* opened.reload.pull
    expect(yield* opened.fence.isRetired).toBe(true)
    yield* opened.reload.pull
    expect(opened.requests).toHaveLength(2)
    expect(yield* opened.saved).toEqual(catalog)
  }),
)

it.live("a trigger during a pull makes exactly one more pull, and that pull returns the later write (HR13)", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const hold = opened.holdNextPull()
    yield* Effect.addFinalizer(() => Effect.sync(hold.release))
    yield* opened.startPullJob
    yield* hold.entered
    opened.answer(catalog)
    yield* Effect.forEach(Array.from({ length: 100 }), () => opened.scheduler.trigger("pull"), { discard: true })
    hold.release()
    yield* Effect.promise(() => Bun.file(opened.path).exists()).pipe(
      Effect.repeat({ until: Boolean, schedule: Schedule.spaced("10 millis") }),
    )
    expect(yield* opened.saved).toEqual(catalog)
    yield* opened.reload.pull
    expect(opened.requests).toHaveLength(3)
  }),
)

it.live(
  "a pull applies a change to an open harness at once, also during a turn, and keeps a catalog it cannot save",
  () =>
    Effect.gen(function* () {
      const opened = yield* open({ active: true })
      opened.answer(catalog, { layers: TestSettings.layers({ ren: { instructions: "Before pull." } }) })
      yield* opened.reload.pull
      const harness = yield* opened.harness.get
      const sessionId = Session.ID.create()
      yield* opened.start(sessionId)
      const client = yield* OpenCodeServer.client(harness.fetch)
      const sessionID = SessionID.make(sessionId)
      expect(
        (yield* harness.configuration).find((location) => location.directory.endsWith(sessionId))?.appFingerprint,
      ).toEqual(Option.some(catalog.fingerprint))
      const held = Shared.stub().script({ hold: true })
      yield* Effect.addFinalizer(() => Effect.sync(held.release))
      yield* client.session.prompt({ sessionID, text: `${held.marker} go` }).pipe(Effect.orDie)
      yield* Effect.promise(() => held.called())
      yield* Effect.promise(async () => {
        await rm(opened.path)
        await mkdir(opened.path)
      })
      opened.answer(empty, {
        layers: TestSettings.layers({ ren: { instructions: "After pull." } }),
        chats: [{ id: sessionId, agent: null, archived: false }],
      })
      yield* opened.reload.pull
      const queued = Shared.stub().script()
      yield* client.session.prompt({ sessionID, text: `${queued.marker} go`, delivery: "queue" }).pipe(Effect.orDie)
      held.release()
      yield* client.experimental.session.wait({ sessionID }).pipe(Effect.orDie)
      expect(queued.calls[0]?.system).toContain("After pull.")
      const revision = (yield* harness.configuration).find((location) => location.directory.endsWith(sessionId))
      expect(revision?.appFingerprint).toEqual(Option.some(catalog.fingerprint))
      yield* opened.reload.pull
      expect(
        (yield* harness.configuration).find((location) => location.directory.endsWith(sessionId))?.desiredRevision,
      ).toBe(revision?.desiredRevision)
      yield* Effect.promise(() => rm(opened.path, { recursive: true }))
      yield* opened.reload.pull
      expect(
        (yield* harness.configuration).find((location) => location.directory.endsWith(sessionId))?.appFingerprint,
      ).toEqual(Option.some(empty.fingerprint))
    }),
)

it.live(
  "a chat gets its space’s and its organization’s root memory files, and a change reaches a chat at its next turn (memory M8, M10)",
  () =>
    Effect.gen(function* () {
      const opened = yield* open({ active: true })
      const spaceId = Space.ID.create()
      const root = (content: string) => ({ content, truncated: false })
      opened.answer(undefined, { memory: { spaceId, organization: null, space: root("- Prefers short replies.") } })
      yield* opened.reload.pull
      const harness = yield* opened.harness.get
      const sessionId = Session.ID.create()
      yield* opened.start(sessionId)
      const client = yield* OpenCodeServer.client(harness.fetch)
      const sessionID = SessionID.make(sessionId)
      const turn = Effect.fnUntraced(function* () {
        const script = Shared.stub().script()
        yield* client.session.prompt({ sessionID, text: `${script.marker} go` }).pipe(Effect.orDie)
        yield* client.experimental.session.wait({ sessionID }).pipe(Effect.orDie)
        return script.calls[0]?.system ?? ""
      })
      const before = yield* turn()
      expect(before).toContain("Prefers short replies.")
      expect(before).toContain(`<memory>\n<space id="${spaceId}">\n- Prefers short replies.\n</space>\n</memory>`)
      expect(before).not.toContain("<org>")
      opened.answer(undefined, {
        memory: { spaceId, organization: root("- Ship on Fridays."), space: root("- Prefers long replies.") },
      })
      yield* opened.reload.pull
      const after = yield* turn()
      expect(after).toContain("- Prefers long replies.")
      expect(after).toContain("<org>\n- Ship on Fridays.\n</org>")
      expect(after).not.toContain("Prefers short replies.")
      opened.answer(undefined, { memory: { spaceId, organization: null, space: null } })
      yield* opened.reload.pull
      const cleared = yield* turn()
      expect(cleared).toContain(`<space id="${spaceId}">\n\n</space>`)
      expect(cleared).not.toContain("Ship on Fridays.")
      expect(cleared).not.toContain("Prefers long replies.")
    }),
)

it.live(
  "a pull applies only the chats it changed, every chat at a layer change, none at a memory change, and never asks OpenCode about a chat it does not hold",
  () =>
    Effect.gen(function* () {
      const spans: Array<Tracer.NativeSpan> = []
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options)
          spans.push(span)
          return span
        },
      })
      const opened = yield* open({ active: true })
      yield* opened.reload.pull
      yield* opened.harness.get
      const held = Session.ID.create()
      yield* opened.start(held)
      const chat = (id: Session.ID) => ({ id, agent: null, archived: false })
      const chats = [chat(held), ...Array.from({ length: 20 }, () => chat(Session.ID.create()))]
      yield* Effect.forEach(chats, (each) => opened.holdInFlight(each.id), { discard: true })
      opened.answer(undefined, { chats })
      yield* opened.reload.pull
      const late = Session.ID.create()
      yield* opened.holdInFlight(late)
      const added = [...chats, chat(late)]
      const changed = TestSettings.layers({ ren: { instructions: "Changed." } })
      const applied = Effect.fnUntraced(function* (update: Partial<Omit<PullReply, "apps">>) {
        opened.answer(undefined, update)
        const written = opened.writes.length
        const traced = spans.length
        yield* opened.reload.pull.pipe(Effect.provideService(Tracer.Tracer, tracer))
        return {
          kept: opened.writes.slice(written).filter((key) => key === "ren:chat-settings").length,
          asked: spans
            .slice(traced)
            .filter(
              (span) =>
                span.name === "GET" && /^\/api\/session\/ses_[^/]+$/u.test(String(span.attributes.get("url.path"))),
            ).length,
        }
      })
      expect([
        yield* applied({ chats: added }),
        yield* applied({ chats: added, layers: changed }),
        yield* applied({
          chats: added,
          layers: changed,
          memory: { spaceId: Space.ID.create(), organization: null, space: null },
        }),
      ]).toEqual([
        { kept: 0, asked: 0 },
        { kept: 1, asked: 0 },
        { kept: 0, asked: 0 },
      ])
    }),
)

it.live("a pull asks for notes and keeps the ones that wait now, also for a chat that the brain does not hold", () =>
  Effect.gen(function* () {
    const opened = yield* open()
    const note = {
      sessionId: Session.ID.create(),
      id: SessionMessage.ID.create(),
      text: "Check first.",
      description: "Ren replaced the device",
      note: { type: "aNewerNote" },
      continues: true,
    }
    opened.answer(undefined, { notes: [note] })
    yield* opened.reload.pull
    expect(opened.requests.at(-1)?.features).toContain("notes")
    expect(yield* Ref.get(opened.activity.notes)).toEqual([note])
    opened.answer(undefined, {})
    yield* opened.reload.pull
    expect(yield* Ref.get(opened.activity.notes)).toEqual([])
  }),
)

it.live("a chat that could not get its settings gets them at the next pull, also when that pull changes nothing", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    yield* opened.reload.pull
    yield* opened.harness.get
    const sessionId = Session.ID.create()
    yield* opened.start(sessionId)
    opened.answer(undefined, {
      chats: [{ id: sessionId, agent: null, archived: false }],
      layers: TestSettings.layers({ ren: { instructions: "Changed." } }),
    })
    opened.failNextWrite("ren:chat-settings")
    const kept = Effect.fnUntraced(function* () {
      const written = opened.writes.length
      yield* opened.reload.pull
      return opened.writes.slice(written).filter((key) => key === "ren:chat-settings")
    })
    expect([yield* kept(), yield* kept(), yield* kept()]).toEqual([[], ["ren:chat-settings"], []])
  }),
)

it.live("a chat that Ren changed while OpenCode did not hold it gets the change when it is restored", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    const recorded = yield* Effect.fromNullishOr(
      OpenCodeFixtures.recordings.flatMap((recording) => recording.chats).at(0),
    )
    const session = { ...recorded.session, directory: join(opened.directory, recorded.session.id) }
    yield* Effect.promise(() => mkdir(session.directory, { recursive: true }))
    const chats = [{ id: Session.ID.make(session.id), agent: null, archived: false }]
    yield* opened.holdInFlight(Session.ID.make(session.id))
    opened.answer(undefined, { chats, layers: TestSettings.layers({ ren: { instructions: "Before restore." } }) })
    yield* opened.reload.pull
    const harness = yield* opened.harness.get
    opened.answer(undefined, { chats, layers: TestSettings.layers({ ren: { instructions: "While not held." } }) })
    yield* opened.reload.pull
    yield* harness.transcript.restore({
      session,
      messages: recorded.messages,
      chat: {
        id: session.id,
        harness: "opencode",
        harnessVersion: null,
        parentId: session.parent_id,
        revertMessageId: null,
        session,
        inbox: [],
      },
    })
    const client = yield* OpenCodeServer.client(harness.fetch)
    const sessionID = SessionID.make(session.id)
    const script = Shared.stub().script()
    yield* client.session.prompt({ sessionID, text: `${script.marker} go` }).pipe(Effect.orDie)
    yield* client.experimental.session.wait({ sessionID }).pipe(Effect.orDie)
    expect(script.calls[0]?.system).toContain("While not held.")
  }),
)

it.live("a failed removal fails the pull until the chat is gone, and a duplicate deletion succeeds", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    const id = Session.ID.create()
    yield* opened.start(id)
    const harness = yield* opened.harness.get
    const db = new Database(join(opened.directory, "opencode.db"))
    yield* Effect.addFinalizer(() => Effect.sync(() => db.close()))
    db.run("create trigger block_removal before delete on session_v2 begin select raise(abort, 'blocked'); end")
    opened.answer(undefined, { deleted: [id] })
    expect(yield* opened.reload.pull).toBe(false)
    expect(yield* harness.transcript.has(id)).toBe(true)
    db.run("drop trigger block_removal")
    expect(yield* opened.reload.pull).toBe(true)
    expect(yield* harness.transcript.has(id)).toBe(false)
    expect(yield* opened.reload.pull).toBe(true)
  }),
)

it.live("an archived chat restored from its start input keeps the initial prompt without starting a turn", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    const sessionId = Session.ID.create()
    yield* opened.holdInFlight(sessionId)
    opened.answer(undefined, { chats: [{ id: sessionId, agent: null, archived: true }] })
    yield* opened.reload.pull
    const harness = yield* opened.harness.get
    const script = Shared.stub().script()
    const messageId = Session.MessageID.create()
    yield* harness.transcript.start({
      sessionId,
      harness: "opencode",
      interactive: true,
      initialMessage: { messageId, prompt: { text: script.marker }, sender: { userId: "user_1" } },
    })
    const client = yield* OpenCodeServer.client(harness.fetch)
    const sessionID = SessionID.make(sessionId)
    yield* client.experimental.session.wait({ sessionID })
    expect(script.calls).toHaveLength(0)
    expect(yield* client.session.inbox.list({ sessionID })).toMatchObject([
      { id: messageId, payload: { text: script.marker } },
    ])
  }),
)

it.live("a busy chat that Ren deleted is interrupted and dropped, and its model gets no more requests (HR22)", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    yield* opened.reload.pull
    const harness = yield* opened.harness.get
    const sessionId = Session.ID.create()
    yield* opened.start(sessionId)
    const client = yield* OpenCodeServer.client(harness.fetch)
    const sessionID = SessionID.make(sessionId)
    const held = Shared.stub().script({ hold: true, tools: [{ name: "todowrite", input: { todos: [] } }] })
    yield* Effect.addFinalizer(() => Effect.sync(held.release))
    yield* client.session.prompt({ sessionID, text: `${held.marker} go` }).pipe(Effect.orDie)
    yield* Effect.promise(() => held.called())
    opened.answer(undefined, { deleted: [sessionId] })
    yield* opened.reload.pull
    held.release()
    expect(yield* harness.transcript.has(sessionId)).toBe(false)
    expect(held.calls).toHaveLength(1)
  }),
)

it.live("a pull names only root chats, so Ren never deletes a running subagent that it has not synced yet", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    yield* opened.reload.pull
    const harness = yield* opened.harness.get
    const sessionId = Session.ID.create()
    yield* opened.start(sessionId)
    const client = yield* OpenCodeServer.client(harness.fetch)
    const stub = Shared.stub()
    const child = stub.script({ hold: true })
    yield* Effect.addFinalizer(() => Effect.sync(child.release))
    const parent = stub.script({
      tool: { name: "subagent", input: { agent: "general", description: "Help", prompt: `${child.marker} help` } },
    })
    yield* client.session
      .prompt({ sessionID: SessionID.make(sessionId), text: `${parent.marker} go` })
      .pipe(Effect.orDie)
    yield* Effect.promise(() => child.called())
    yield* opened.reload.pull
    expect(opened.requests.at(-1)).toMatchObject({ roots: [sessionId], chatsNeeded: [sessionId] })
  }),
)

const agents = TestSettings.layers({
  agents: [
    TestSettings.agent("ren", {}, { isSubagent: false }),
    TestSettings.agent("build", {}, { isSubagent: false }),
  ],
})

it.live("a chat that starts keeps its agent through every pull until its last start ends", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    const sessionId = Session.ID.create()
    opened.answer(undefined, { layers: agents, chats: [{ id: sessionId, agent: "build", archived: false }] })
    const harness = yield* opened.harness.get
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* opened.holdInFlight(sessionId)
        yield* Effect.scoped(opened.holdInFlight(sessionId).pipe(Effect.andThen(opened.reload.pull)))
        yield* opened.reload.pull
        yield* harness.start({ sessionId, harness: "opencode", interactive: true })
      }),
    )
    expect((yield* harness.chat.get(sessionId)).agent).toBe("build")
    expect(yield* Ref.get(opened.activity.inFlight)).toEqual([])
  }),
)

it.live("a start whose pull failed starts nothing and can be tried again; the retry runs the chat's agent", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    const sessionId = Session.ID.create()
    opened.answer(undefined, { layers: agents, chats: [{ id: sessionId, agent: "build", archived: false }] })
    yield* opened.reload.pull
    const harness = yield* opened.harness.get
    opened.setDown(true)
    expect((yield* opened.start(sessionId).pipe(Effect.flip))._tag).toBe("SyncUnavailableError")
    expect(yield* harness.transcript.has(sessionId)).toBe(false)
    opened.setDown(false)
    yield* opened.start(sessionId)
    expect((yield* harness.chat.get(sessionId)).agent).toBe("build")
  }),
)

it.live("a chat that opens during a pull that does not name it still gets its settings", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    yield* opened.harness.get
    const sessionId = Session.ID.create()
    yield* opened.settings.save(agents, [{ id: sessionId, agent: "build", archived: false }])
    opened.answer(undefined, { layers: agents, chats: [{ id: sessionId, agent: "build", archived: false }] })
    const hold = opened.holdNextPull()
    yield* Effect.addFinalizer(() => Effect.sync(hold.release))
    const pulling = yield* opened.reload.pull.pipe(Effect.forkScoped)
    yield* hold.entered
    yield* opened.holdInFlight(sessionId)
    const ensured = yield* opened.reload.ensureChat(sessionId).pipe(Effect.forkScoped({ startImmediately: true }))
    hold.release()
    yield* Fiber.join(pulling)
    expect(yield* Fiber.join(ensured)).toBe(true)
    expect((yield* opened.settings.chats).map((chat) => [chat.id, chat.agent])).toEqual([[sessionId, "build"]])
    expect(opened.requests.map((request) => request.chatsNeeded)).toEqual([[], [sessionId]])
  }),
)

it.live("chats that open together share one pull", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    yield* opened.harness.get
    const chats = Array.from({ length: 5 }, () => Session.ID.create())
    yield* Effect.forEach(chats, opened.holdInFlight, { discard: true })
    const ensured = yield* Effect.forEach(chats, opened.reload.ensureChat, { concurrency: "unbounded" })
    expect(ensured).toEqual(chats.map(() => true))
    expect(opened.requests.map((request) => request.chatsNeeded)).toEqual([chats])
  }),
)

it.live("a pull that finishes after the harness closes does not reopen it to offer config", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    yield* opened.reload.pull
    yield* opened.start(Session.ID.create())
    const hold = opened.holdNextPull()
    yield* Effect.addFinalizer(() => Effect.sync(hold.release))
    const pulling = yield* opened.reload.pull.pipe(Effect.forkScoped)
    yield* hold.entered
    yield* opened.harness.close
    expect((yield* opened.harness.state).isOpen).toBe(false)
    hold.release()
    yield* Fiber.join(pulling)
    expect((yield* opened.harness.state).isOpen).toBe(false)
  }),
)

it.live("a pull while the harness is closed reaches the chat when the harness opens again", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true })
    const sessionId = Session.ID.create()
    const chats = [{ id: sessionId, agent: null, archived: false }]
    opened.answer(undefined, { layers: TestSettings.layers({ ren: { instructions: "Before close." } }), chats })
    yield* opened.reload.pull
    yield* opened.start(sessionId)
    yield* opened.harness.close
    opened.answer(undefined, {
      layers: TestSettings.layers({ ren: { instructions: "While closed." } }),
      chats,
      memory: {
        spaceId: Space.ID.create(),
        organization: null,
        space: { content: "- Saved while closed.", truncated: false },
      },
    })
    yield* opened.reload.pull
    const harness = yield* opened.harness.get
    const client = yield* OpenCodeServer.client(harness.fetch)
    const sessionID = SessionID.make(sessionId)
    const turn = Shared.stub().script()
    yield* client.session.prompt({ sessionID, text: `${turn.marker} go` }).pipe(Effect.orDie)
    yield* client.experimental.session.wait({ sessionID }).pipe(Effect.orDie)
    expect(turn.calls[0]?.system).toContain("While closed.")
    expect(turn.calls[0]?.system).toContain("- Saved while closed.")
  }),
)

it.live("the timed pull goes on only while the harness is open, and never stacks behind a slow Ren (HR17)", () =>
  Effect.gen(function* () {
    const opened = yield* open({ active: true, pullIntervalMs: 1 })
    const pulls = (count: number) =>
      Effect.sync(() => opened.requests.length).pipe(
        Effect.repeat({ until: (seen) => seen >= count, schedule: Schedule.spaced("10 millis") }),
      )
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* opened.harness.get
        const hold = opened.holdNextPull()
        yield* Effect.addFinalizer(() => Effect.sync(hold.release))
        yield* opened.startPullJob
        yield* hold.entered
        yield* Effect.forEach(Array.from({ length: 5 }), () => opened.scheduler.trigger("pull"), { discard: true })
        expect(opened.requests).toHaveLength(1)
        hold.release()
        yield* pulls(4)
      }),
    )
    yield* opened.harness.close
    expect(yield* opened.runPullJob).toBe(Scheduler.whenTriggered)
  }),
)
