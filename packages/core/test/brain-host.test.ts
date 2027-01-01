import { Machines } from "../src/machines.js"
import { describe, expect, setDefaultTimeout } from "bun:test"
import { MachineEgress } from "../src/machine-egress.js"
import { MachineNetwork } from "../src/machine-network.js"
import { Bundles } from "../src/bundles.js"
import { Shared } from "@ren/brain/testing"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { StartBody } from "@ren/brain-api/brain-api"
import { BrainToken } from "@ren/brain-api/brain-token"
import { HandToken } from "@ren/hand-api/hand-token"
import { Hand } from "@ren/schema/hand"
import type { PullRequest } from "@ren/brain-api/ren-api"
import { SessionHand } from "@ren/schema/session-hand"
import { Machine } from "@ren/schema/machine"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { ChannelInstall } from "@ren/schema/channel-install"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import type { Space } from "@ren/schema/space"
import { Signature } from "@ren/schema/signature"
import { eq, sql } from "drizzle-orm"
import {
  Cause,
  Clock,
  ConfigProvider,
  Context,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Latch,
  Layer,
  Logger,
  Option,
  Queue,
  Redacted,
  Schedule,
  Schema,
  Struct,
} from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { SqlClient, Statement } from "effect/sql"
import { TestClock } from "effect/testing"
import { Access } from "../src/access.js"
import { App } from "../src/app.js"
import { Billing } from "../src/billing.js"
import { BrainClient } from "../src/brain-client.js"
import { BrainErase } from "../src/brain-erase.js"
import { BrainHost } from "../src/brain-host.js"
import { BrainRegistry } from "../src/brain-registry.js"
import { Brains } from "../src/brains.js"
import { CredentialCallers } from "../src/credential-callers.js"
import { CredentialEnv } from "../src/credential-env.js"
import { Credentials } from "../src/credentials.js"
import { EgressControl } from "../src/egress-control.js"
import { Envelope } from "../src/envelope.js"
import { OAuthFetch } from "../src/oauth-fetch.js"
import { HandChoices } from "../src/hand-choices.js"
import { Hands } from "../src/hands.js"
import { DurableRunner } from "../src/durable-runner.js"
import { Models } from "../src/models.js"
import { AppProfiles } from "../src/app/profiles.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Host } from "./lib/host.js"
import { TestMachineEgress } from "./lib/machine-egress.js"
import { Seed } from "./lib/seed.js"
import { SessionNotes } from "../src/session-notes.js"
import { SessionSync } from "../src/session-sync.js"
import { Signer } from "../src/signer.js"
import { SpaceShutdown } from "../src/space-shutdown.js"
import { Onboarding } from "../src/onboarding.js"
import { ModelsStub } from "./lib/models-stub.js"
import { SyncFixture } from "./lib/sync-fixture.js"

setDefaultTimeout(60_000)

const stub = Shared.stub()

const configured = Shared.access({ stub: Shared.apiKey("sk-configured") }, stub.url)

const source: { available: boolean } = { available: true }

const fixed = Layer.succeed(
  Models.Service,
  ModelsStub.of({
    catalog: () => Effect.succeed(Models.catalog(configured)),
    providers: () => Effect.succeed(Models.registrations(Models.catalog(configured))),
    baseUrls: Effect.sync(() => Models.catalog(configured).endpoints.map((endpoint) => endpoint.baseUrl)),
    closed: () => Effect.succeed({}),
    brainAccess: () =>
      source.available
        ? Effect.succeed(configured)
        : Effect.fail(new Models.Unavailable({ cause: new Error("the model source is down") })),
  }),
)

const it = testEffect(Testing.layer)

const sendTo = (
  sessionId: Session.ID,
  text: string,
  messageId = Session.MessageID.create(),
  files?: ReadonlyArray<Session.File>,
) =>
  Brains.Service.use((brain) =>
    brain.send({
      sessionId,
      messageId,
      prompt: { text, ...(files && { files }) },
      delivery: "steer",
      sender: { userId: "user_1" },
    }),
  )

const serve = (fetch: (request: Request) => Response | Promise<Response>) =>
  Effect.acquireRelease(
    Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch })),
    (server) => Effect.promise(() => server.stop(true)),
  )

const markShutdown = Effect.fnUntraced(function* (spaceId: Space.ID) {
  const database = yield* Database.Service
  yield* database.db
    .update(Database.Schema.space)
    .set({ shutdown_state: "running", shutdown_report: null, shutdown_epoch: 1 })
    .where(eq(Database.Schema.space.id, spaceId))
})

const shutdownProblems = Effect.fnUntraced(function* (spaceId: Space.ID) {
  const database = yield* Database.Service
  return yield* database.db
    .select({ state: Database.Schema.space.shutdown_state, report: Database.Schema.space.shutdown_report })
    .from(Database.Schema.space)
    .where(eq(Database.Schema.space.id, spaceId))
    .pipe(
      Effect.map((rows) => rows.at(0)),
      Effect.repeat({ until: (row) => row?.state === null, schedule: Schedule.spaced("20 millis") }),
      Effect.timeout("10 seconds"),
      Effect.map((row) => row?.report?.problems),
    )
})

const closedPort = Effect.promise(async () => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const url = server.url.origin
  await server.stop(true)
  return url
})

const cloudflareBrain = (url: string, config: Record<string, string> = {}) =>
  Host.cloudflareLayer({ CELL_URL: url, ...config }, fixed, Host.noTemplates)

const seeded = Effect.gen(function* () {
  const owner = yield* Seed.owner()
  const sessionId = yield* Seed.session(owner)
  return { owner, sessionId }
})

// ast-grep-ignore: no-test-sleep -- the database is a real one, and a test clock that runs without a pause reaches the limit of a connection that just opens
const realTime = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 20)))

describe("BrainHost calls to a brain", () => {
  it.live("a send of a session that the brain has not started fails with SessionNotStartedError", () =>
    Effect.gen(function* () {
      const answering = yield* serve(() =>
        Response.json({ _tag: "SessionNotStartedError", message: "not started" }, { status: 409 }),
      )
      const subject = yield* seeded
      const failure = yield* sendTo(subject.sessionId, "too early").pipe(
        Effect.flip,
        Effect.provide(cloudflareBrain(answering.url.origin)),
      )
      expect(failure._tag).toBe("SessionNotStartedError")
    }),
  )

  it.live(
    "a send while the space shuts down is refused before the brain is called; after it, a send reaches the brain",
    () =>
      Effect.gen(function* () {
        const requests: Array<string> = []
        const answering = yield* serve((request) => {
          requests.push(new URL(request.url).pathname)
          return Response.json({ messageId: Session.MessageID.create() })
        })
        const subject = yield* seeded
        const database = yield* Database.Service
        yield* database.db
          .update(Database.Schema.space)
          .set({ shutdown_state: "running" })
          .where(eq(Database.Schema.space.id, subject.owner.spaceId))
        const refused = yield* sendTo(subject.sessionId, "during").pipe(
          Effect.flip,
          Effect.provide(cloudflareBrain(answering.url.origin)),
        )
        const before = requests.length
        yield* database.db
          .update(Database.Schema.space)
          .set({ shutdown_state: null })
          .where(eq(Database.Schema.space.id, subject.owner.spaceId))
        yield* sendTo(subject.sessionId, "after").pipe(Effect.provide(cloudflareBrain(answering.url.origin)))
        expect({ refused: refused._tag, before, after: requests.length }).toEqual({
          refused: "BrainRejectedError",
          before: 0,
          after: 1,
        })
      }),
  )

  it.live("a Retry while the space shuts down starts no stopped brain; after the shutdown it does", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const machines = Database.Schema.machine
      const isBrain = eq(machines.id, Machine.ofBrain(Brain.ofSession(subject.sessionId)))
      const shutdown = (state: "running" | null) =>
        database.db
          .update(Database.Schema.space)
          .set({ shutdown_state: state })
          .where(eq(Database.Schema.space.id, subject.owner.spaceId))
      const phase = Effect.map(
        database.db.select({ phase: machines.phase }).from(machines).where(isBrain),
        (rows) => rows.at(0)?.phase,
      )
      yield* database.db.update(machines).set({ phase: "stopped" }).where(isBrain)
      yield* Effect.gen(function* () {
        yield* shutdown("running")
        yield* Brains.Service.use((brains) => brains.retry(subject.sessionId))
        expect(yield* phase).toBe("stopped")
        // oxlint-disable-next-line ren/no-comments -- What happens when the shutdown starts after Ren checked for it.
        yield* BrainHost.Service.use((host) => host.retry(Brain.ofSession(subject.sessionId)))
        expect(yield* phase).toBe("stopped")
        yield* shutdown(null)
        yield* Brains.Service.use((brains) => brains.retry(subject.sessionId))
        expect(yield* phase).toBe("ready")
      }).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:1")))
    }),
  )

  it.live("file limits are checked before the call, and the brain's body-size refusal is not retried", () =>
    Effect.gen(function* () {
      const requests: Array<string> = []
      const refusing = yield* serve((request) => {
        requests.push(new URL(request.url).pathname)
        return new Response(null, { status: 413 })
      })
      const subject = yield* seeded
      const file = (bytes: number) => [{ url: `data:text/plain,${"a".repeat(bytes)}`, name: "a.png" }]
      const failures = yield* Effect.all([
        sendTo(subject.sessionId, "look", Session.MessageID.create(), file(3000)).pipe(Effect.flip),
        sendTo(
          subject.sessionId,
          "look",
          Session.MessageID.create(),
          file(Session.inlineLimitOf("text/plain") + 1),
        ).pipe(Effect.flip),
        sendTo(subject.sessionId, "look", Session.MessageID.create(), [
          { url: `data:image/png;base64,${"a".repeat(16_000_000)}` },
          { url: `data:image/png;base64,${"b".repeat(16_000_000)}` },
        ]).pipe(Effect.flip),
      ]).pipe(Effect.provide(cloudflareBrain(refusing.url.origin)))
      expect(failures).toMatchObject([
        { _tag: "BrainRejectedError", message: "The brain rejected the request because its body is too large" },
        { _tag: "BrainRejectedError", message: `a.png is over the inline limit (${Session.inlineLimits})` },
        { _tag: "BrainRejectedError", message: "A message’s inline files total more than 20 MiB" },
      ])
      expect(requests).toEqual([`/ren/sessions/${subject.sessionId}/messages`])
    }),
  )

  it.effect("a brain that never answers fails a send with BrainUnavailable at the time limit", () =>
    Effect.gen(function* () {
      const reached = Promise.withResolvers<void>()
      const silent = yield* serve(() => {
        reached.resolve()
        return new Promise<Response>(() => {})
      })
      const subject = yield* seeded
      const pending = yield* sendTo(subject.sessionId, "hello").pipe(
        Effect.flip,
        Effect.provide(cloudflareBrain(silent.url.origin)),
        Effect.forkChild,
      )
      yield* Effect.promise(() => reached.promise)
      yield* TestClock.adjust("29 seconds")
      expect(pending.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust("1 second")
      expect((yield* Fiber.join(pending))._tag).toBe("BrainUnavailable")
    }),
  )

  it.effect("a send retries a transient answer or a refused connection 4 times, then fails with BrainUnavailable", () =>
    Effect.gen(function* () {
      const requests: Array<string> = []
      const busy = yield* serve((request) => {
        requests.push(new URL(request.url).pathname)
        return new Response("busy", { status: 503 })
      })
      const subject = yield* seeded
      const outcomes = yield* Effect.forEach([busy.url.origin, yield* closedPort], (url) =>
        Effect.gen(function* () {
          const sleeps = yield* Queue.unbounded<number>()
          const clock = yield* TestClock.testClockWith((testClock) =>
            Effect.succeed<Clock.Clock>({
              ...testClock,
              sleep: (duration) =>
                Queue.offer(sleeps, Duration.toMillis(duration)).pipe(Effect.andThen(testClock.sleep(duration))),
            }),
          )
          const pending = yield* sendTo(subject.sessionId, "hello").pipe(
            Effect.flip,
            Effect.provide(cloudflareBrain(url)),
            Effect.provideService(Clock.Clock, clock),
            Effect.forkChild,
          )
          const backoff: Array<number> = []
          yield* Queue.take(sleeps).pipe(
            Effect.flatMap((millis) =>
              millis < Duration.toMillis("30 seconds")
                ? Effect.sync(() => backoff.push(millis)).pipe(Effect.andThen(TestClock.adjust(millis)))
                : Effect.void,
            ),
            Effect.repeat({ until: () => backoff.length === 4 }),
          )
          return { failure: (yield* Fiber.join(pending))._tag, backoff }
        }),
      )
      expect(outcomes).toEqual(
        Array.from({ length: 2 }, () => ({ failure: "BrainUnavailable", backoff: [500, 1000, 2000, 4000] })),
      )
      expect(requests).toHaveLength(5)
    }),
  )
})

describe("BrainHost pull", () => {
  it.live("a pull leaves the catalog out only while the brain holds the current one", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const actor = { userId: subject.owner.createdBy, organizationId: subject.owner.organizationId, roles: ["owner"] }
      const caller = {
        brainId: Brain.ofSession(subject.sessionId),
        organizationId: actor.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      const apps = yield* App.Service
      const profiles = yield* AppProfiles.Service
      const appSpace = yield* Seed.space(actor.organizationId)
      yield* Seed.join(appSpace, actor.userId)
      const app = yield* apps.create(actor, Seed.appInput(appSpace, "notes"))
      const use = yield* profiles.create(actor, {
        appId: app.id,
        name: "Listed",
        slug: "listed",
        kind: "shared",
        spaceIds: [subject.owner.spaceId],
      })
      const brain = yield* Brains.Service
      const request = { version: "test", keyIds: [], sessions: [] }
      const first = (yield* brain.pull(caller, request)).apps
      if (!first) return yield* Effect.die(new Error("The first pull has no catalog"))
      expect(first.catalog.apps.map((entry) => entry.appId)).toEqual([app.id])
      const legacy = { ...request, models: "models-1", layers: { agents: {} }, apps: first.fingerprint, env: "env-1" }
      expect((yield* brain.pull(caller, legacy)).apps).toEqual(first)
      expect((yield* brain.pull(caller, { ...request, appsFingerprint: "stale" })).apps).toEqual(first)
      const held = { ...request, appsFingerprint: first.fingerprint }
      expect(yield* brain.pull(caller, held)).not.toHaveProperty("apps")
      yield* profiles.delete(actor, use.id)
      const removed = yield* brain.pull(caller, held)
      expect(removed.apps?.fingerprint).not.toBe(first.fingerprint)
      expect(removed.apps?.catalog.apps).toEqual([])
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          App.layer.pipe(Layer.provideMerge(Onboarding.layer)),
          AppProfiles.layer,
          cloudflareBrain("http://127.0.0.1:9"),
        ).pipe(
          Layer.provideMerge(Credentials.layer),
          Layer.provideMerge(
            Layer.mergeAll(
              Access.layer,
              Billing.layerNone,
              Envelope.layerLocal,
              OAuthFetch.layerUnchecked,
              EgressControl.layerNone,
            ),
          ),
        ),
      ),
    ),
  )

  it.live(
    "a pull keeps delivered keys in their own list for a brain that knows it, and in the variables for an older one",
    () =>
      Effect.gen(function* () {
        const subject = yield* seeded
        const device = yield* Seed.laptop(subject.owner, {
          url: "http://laptop.test",
          root: "/Users/ada/.ren/chats",
          spaceIds: [subject.owner.spaceId],
        })
        yield* Seed.onDevice(subject.sessionId, device.machineId)
        const brain = yield* Brains.Service
        const caller = {
          brainId: Brain.ofSession(subject.sessionId),
          organizationId: subject.owner.organizationId,
          spaceId: subject.owner.spaceId,
          generation: 1,
        }
        const request = { version: "test", keyIds: [], sessions: [] }
        const reply = yield* brain.pull(caller, { ...request, features: ["delivered"] })
        expect(reply.env).toEqual({
          variables: { GITHUB_URL: "https://github.com" },
          delivered: { PG_PASSWORD: "pg-secret" },
          placeholders: { STRIPE_API_KEY: "ren:STRIPE_API_KEY" },
        })
        expect((yield* brain.pull(caller, request)).env).toEqual({
          variables: { GITHUB_URL: "https://github.com", PG_PASSWORD: "pg-secret" },
          placeholders: { STRIPE_API_KEY: "ren:STRIPE_API_KEY" },
        })
        const folder = `/Users/ada/.ren/chats/${subject.sessionId}`
        expect(reply.chats).toMatchObject([
          {
            hasHand: true,
            directory: folder,
            hand: {
              placement: "device",
              name: "Ada’s MacBook",
              machineId: device.machineId,
              folder,
              canGetKeys: false,
              status: "ready",
            },
          },
        ])
      }).pipe(
        Effect.provide(
          Host.cloudflareLayer(
            { CELL_URL: "http://127.0.0.1:9" },
            fixed,
            Host.noTemplates,
            Layer.succeed(
              CredentialEnv.Service,
              CredentialEnv.Service.of({
                of: () =>
                  Effect.succeed({
                    env: {
                      variables: { GITHUB_URL: "https://github.com" },
                      delivered: { PG_PASSWORD: "pg-secret" },
                      placeholders: { STRIPE_API_KEY: "ren:STRIPE_API_KEY" },
                    },
                    decryptList: { hosts: [], ports: [], includesAnyHost: false },
                  }),
              }),
            ),
          ),
        ),
      ),
  )

  it.live("a pull names the Slack MCP server only while the brain's space has Slack (CH54)", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brain = yield* Brains.Service
      const caller = {
        brainId: Brain.ofSession(subject.sessionId),
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      const request = { version: "test", keyIds: [], sessions: [] }
      expect((yield* brain.pull(caller, request)).channels).toEqual([])
      yield* database.db.insert(Database.Schema.channel_install).values({
        id: ChannelInstall.ID.create(),
        organization_id: subject.owner.organizationId,
        provider: "slack",
        workspace: `T${crypto.randomUUID().slice(0, 8)}`,
        name: "Acme",
      })
      expect((yield* brain.pull(caller, request)).channels).toEqual(["slack"])
    }).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:9"))),
  )

  const noted = Effect.gen(function* () {
    const subject = yield* seeded
    const database = yield* Database.Service
    const continuing = SessionMessage.ID.create()
    const parked = SessionMessage.ID.create()
    yield* database.db.insert(Database.Schema.session_note).values([
      {
        id: continuing,
        session_id: subject.sessionId,
        note: { type: "brainReplaced", stoppedSubagents: ["Fix the tests"], isFilesLost: true },
        continues: true,
      },
      {
        id: parked,
        session_id: subject.sessionId,
        note: { type: "turnStopped", reason: "machineLostTwice" },
        continues: false,
      },
    ])
    return {
      ...subject,
      continuing,
      parked,
      caller: {
        brainId: Brain.ofSession(subject.sessionId),
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      },
      left: Effect.map(
        database.db
          .select({ id: Database.Schema.session_note.id })
          .from(Database.Schema.session_note)
          .where(eq(Database.Schema.session_note.session_id, subject.sessionId)),
        (rows) => new Set(rows.map((row) => row.id)),
      ),
    }
  })

  it.live(
    "a brain that takes notes gets every note of its chats at each pull, until it saves them, and no message",
    () =>
      Effect.gen(function* () {
        const requests: Array<string> = []
        const answering = yield* serve((request) => {
          const path = new URL(request.url).pathname
          // oxlint-disable-next-line ren/no-comments -- Ren wakes the brain for its note. The brain itself takes the note.
          if (path !== "/ren/pull") requests.push(path)
          return Response.json({ messageId: Session.MessageID.create() })
        })
        const subject = yield* noted
        const database = yield* Database.Service
        const request = { version: "test", keyIds: [], sessions: [], chatsNeeded: [], features: ["notes", "later"] }
        const pull = Effect.flatMap(Brains.Service, (brain) => brain.pull(subject.caller, request)).pipe(
          Effect.provide(cloudflareBrain(answering.url.origin)),
        )
        const first = (yield* pull).notes ?? []
        expect(first.map((note) => Struct.pick(note, ["id", "sessionId", "continues", "description"]))).toEqual([
          {
            id: subject.continuing,
            sessionId: subject.sessionId,
            continues: true,
            description: "Ren replaced the device",
          },
          {
            id: subject.parked,
            sessionId: subject.sessionId,
            continues: false,
            description: "The device was lost twice. Ren stopped to avoid a loop.",
          },
        ])
        expect(first.at(0)?.text).toContain("Fix the tests")
        expect((yield* pull).notes).toEqual(first)
        expect(yield* subject.left).toEqual(new Set([subject.continuing, subject.parked]))
        expect(requests).toEqual([])
        expect(
          (yield* database.db
            .select({ features: Database.Schema.brain.features })
            .from(Database.Schema.brain)
            .where(eq(Database.Schema.brain.id, subject.caller.brainId))).at(0)?.features,
        ).toEqual(["notes", "later"])
      }),
  )

  it.live("an older brain names no features: it gets the message of before that continues the chat, and no notes", () =>
    Effect.gen(function* () {
      const sent = yield* Deferred.make<unknown>()
      const answering = yield* serve(async (request) => {
        if (new URL(request.url).pathname === "/ren/pull") return new Response(null, { status: 202 })
        const body = await request.json()
        Effect.runSync(Deferred.succeed(sent, { path: new URL(request.url).pathname, body }))
        return Response.json({ messageId: Session.MessageID.create() })
      })
      const subject = yield* noted
      yield* Effect.gen(function* () {
        const brain = yield* Brains.Service
        const reply = yield* brain.pull(subject.caller, { version: "test", keyIds: [], sessions: [] })
        expect(reply).not.toHaveProperty("notes")
        expect(yield* Deferred.await(sent)).toEqual({
          path: `/ren/sessions/${subject.sessionId}/messages`,
          body: {
            messageId: subject.continuing,
            prompt: {
              text: "Ren replaced your sandbox with a new one. The command that was running did not finish, and its output is lost. Files that were only on the old sandbox can be gone. Check what is there before you continue.",
            },
            delivery: "steer",
            sender: { userId: subject.owner.createdBy },
            synthetic: { description: "Ren replaced the sandbox", source: "brain" },
          },
        })
        yield* subject.left.pipe(
          Effect.repeat({ until: (left) => left.size === 0, schedule: Schedule.spaced("10 millis") }),
          Effect.timeout("10 seconds"),
        )
      }).pipe(Effect.provide(cloudflareBrain(answering.url.origin)))
    }),
  )

  it.live("a new default of the space changes only the chats that start after it", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brain = yield* Brains.Service
      const brainId = Brain.ofSession(subject.sessionId)
      const caller = {
        brainId,
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      const hasHand = (sessionId: Session.ID) =>
        Effect.map(
          brain.pull(caller, { version: "test", keyIds: [], sessions: [] }),
          (reply) => reply.chats.find((chat) => chat.id === sessionId)?.hasHand,
        )
      const machineTemplateId = yield* Seed.machineTemplate(subject.owner.organizationId)
      yield* database.db
        .update(Database.Schema.space)
        .set({ hand_placement: "remote", hand_template_id: machineTemplateId })
        .where(eq(Database.Schema.space.id, subject.owner.spaceId))
      const before = yield* hasHand(subject.sessionId)
      yield* database.db
        .update(Database.Schema.space)
        .set({ hand_placement: "none", hand_template_id: null })
        .where(eq(Database.Schema.space.id, subject.owner.spaceId))
      const later = yield* Seed.session({ ...subject.owner, brainId })
      expect([before, yield* hasHand(subject.sessionId), yield* hasHand(later)]).toEqual([true, true, false])
    }).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:9"))),
  )

  it.live(
    "a pull has another revision after a chat got another hand, so that an older brain drops its connections",
    () =>
      Effect.gen(function* () {
        const subject = yield* seeded
        const brain = yield* Brains.Service
        const database = yield* Database.Service
        const owner = { organizationId: subject.owner.organizationId, spaceId: subject.owner.spaceId }
        const revision = Effect.map(
          brain.pull(
            { brainId: Brain.ofSession(subject.sessionId), ...owner, generation: 1 },
            { version: "test", keyIds: [], sessions: [] },
          ),
          (reply) => reply.computeRevision,
        )
        const before = yield* revision
        expect(yield* revision).toBe(before)
        const machineTemplateId = yield* Seed.machineTemplate(owner.organizationId)
        const other = {
          placement: "remote",
          machineTemplateId: yield* Seed.machineTemplate(owner.organizationId),
        } as const
        const picked = { placement: "remote", machineTemplateId } as const
        // oxlint-disable-next-line ren/no-comments -- The changes are much faster than a second, and each one must show.
        const revisions = yield* Effect.forEach([picked, other, picked], (hand) =>
          Effect.andThen(
            database.transaction((transaction) =>
              transaction
                .delete(Database.Schema.session_hand)
                .where(eq(Database.Schema.session_hand.session_id, subject.sessionId))
                .pipe(Effect.andThen(HandChoices.give(transaction, [subject.sessionId], hand))),
            ),
            revision,
          ),
        )
        expect(new Set([before, ...revisions]).size).toBe(4)
      }).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:9"))),
  )

  it.live("a chat that an older Ren started keeps the hand that its brain used, not the default of the space", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brain = yield* Brains.Service
      const brainId = Brain.ofSession(subject.sessionId)
      const owner = { organizationId: subject.owner.organizationId, spaceId: subject.owner.spaceId }
      const template = yield* Seed.machineTemplate(owner.organizationId)
      const version = Struct.assign(Seed.version(template), { image: "image-before" })
      yield* database.db
        .update(Database.Schema.brain)
        .set({ hand: { placement: "remote", version } })
        .where(eq(Database.Schema.brain.id, brainId))
      yield* brain.pull({ brainId, ...owner, generation: 1 }, { version: "test", keyIds: [], sessions: [] })
      expect(
        yield* database.db
          .select({
            placement: Database.Schema.session_hand.placement,
            target: Database.Schema.session_hand.target,
          })
          .from(Database.Schema.session_hand)
          .where(eq(Database.Schema.session_hand.session_id, subject.sessionId)),
      ).toEqual([{ placement: "remote", target: Machine.versionOf(version) }])
    }).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:9"))),
  )

  it.live("a pull that names the chats it needs gets only those; an older brain names none and gets all", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const brain = yield* Brains.Service
      const brainId = Brain.ofSession(subject.sessionId)
      const second = yield* Seed.session({ ...subject.owner, brainId })
      const caller = {
        brainId,
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      const request = { version: "test", keyIds: [], sessions: [] }
      const chatsOf = (named: Partial<PullRequest>) =>
        Effect.map(brain.pull(caller, { ...request, ...named }), (reply) => reply.chats.map((chat) => chat.id))
      expect([yield* chatsOf({ chatsNeeded: [second] }), yield* chatsOf({})]).toEqual([
        [second],
        [subject.sessionId, second],
      ])
    }).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:9"))),
  )

  it.live("a pull keeps a chat's place on its hand only while the chat is in a turn or a person reads its files", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brain = yield* Brains.Service
      const caller = {
        brainId: Brain.ofSession(subject.sessionId),
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      const template = yield* Seed.machineTemplate(subject.owner.organizationId)
      const machineId = yield* Seed.hand(subject.owner.spaceId, template)
      const soon = new Date(Date.now() + Duration.toMillis("1 hour"))
      yield* database.db.insert(Database.Schema.session_hand).values({
        id: SessionHand.ID.create(),
        session_id: subject.sessionId,
        template_id: template,
        target: Machine.versionOf(Seed.version(template)),
        machine_id: machineId,
        reserved_until: soon,
      })
      yield* database.db
        .update(Database.Schema.brain)
        .set({ hand: { placement: "remote", version: Seed.version(template) } })
        .where(eq(Database.Schema.brain.id, caller.brainId))
      const heldAfter = Effect.fnUntraced(function* (session: { readonly busy: boolean; readonly touched?: boolean }) {
        yield* brain.pull(caller, {
          version: "test",
          keyIds: [],
          sessions: [{ id: subject.sessionId, progress: "0", ...session }],
        })
        const found = (yield* database.db
          .select({ until: Database.Schema.session_hand.reserved_until })
          .from(Database.Schema.session_hand)
          .where(eq(Database.Schema.session_hand.session_id, subject.sessionId))).at(0)?.until
        return (found?.getTime() ?? 0) > Date.now() + Duration.toMillis("2 days")
      })
      expect([yield* heldAfter({ busy: false }), yield* heldAfter({ busy: false, touched: true })]).toEqual([
        false,
        true,
      ])
    }).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:9"))),
  )

  it.live("a catalog whose space is archived is omitted while the rest of pull still succeeds", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brain = yield* Brains.Service
      const caller = {
        brainId: Brain.ofSession(subject.sessionId),
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      const request = { version: "test", keyIds: [], sessions: [] }
      const initial = yield* brain.pull(caller, request)
      if (!initial.apps) return yield* Effect.die(new Error("The first pull has no catalog"))
      yield* database.db
        .update(Database.Schema.space)
        .set({ archived_at: new Date() })
        .where(eq(Database.Schema.space.id, subject.owner.spaceId))
      const reply = yield* brain.pull(caller, request)
      expect(reply).not.toHaveProperty("apps")
      expect(reply.chats.map((chat) => chat.id)).toContain(subject.sessionId)
    }).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:9"))),
  )

  it.live("an app catalog that cannot be read is omitted while the rest of pull still succeeds", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brain = yield* Brains.Service
      const caller = {
        brainId: Brain.ofSession(subject.sessionId),
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      yield* Effect.acquireRelease(
        database.db.execute(sql`alter table app_profile rename to app_profile_unreadable`),
        () => database.db.execute(sql`alter table app_profile_unreadable rename to app_profile`).pipe(Effect.orDie),
      )
      const reply = yield* brain.pull(caller, { version: "test", keyIds: [], sessions: [] })
      expect(reply).not.toHaveProperty("apps")
      expect(reply.chats.map((chat) => chat.id)).toContain(subject.sessionId)
    }).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:9"))),
  )

  it.live("a pull sends provider registrations and no model keys, behind the egress or not (HR3, HR16)", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const replyOf = Effect.fnUntraced(function* (egress: boolean) {
        const subject = yield* seeded
        const brainId = (yield* database.db
          .select({ brainId: Database.Schema.agent_session.brain_id })
          .from(Database.Schema.agent_session)
          .where(eq(Database.Schema.agent_session.id, subject.sessionId))).at(0)?.brainId
        if (!brainId) return yield* Effect.die(new Error("the session has no brain"))
        yield* Seed.updateMachine(brainId, { egress })
        const reply = yield* Brains.Service.use((brain) =>
          brain.pull(
            { brainId, organizationId: subject.owner.organizationId, spaceId: subject.owner.spaceId, generation: 1 },
            { version: "test", keyIds: [], sessions: [] },
          ),
        ).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:9")))
        return reply.providers
      })
      const replies = [yield* replyOf(true), yield* replyOf(false)]
      const expected = Models.registrations(Models.catalog(configured))
      expect(replies).toEqual([expected, expected])
      expect(JSON.stringify(replies)).not.toContain("apiKey")
    }),
  )

  it.live("a pull that lists a root chat Ren no longer has gets it back as deleted", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brainId = (yield* database.db
        .select({ brainId: Database.Schema.agent_session.brain_id })
        .from(Database.Schema.agent_session)
        .where(eq(Database.Schema.agent_session.id, subject.sessionId))).at(0)?.brainId
      if (!brainId) return yield* Effect.die(new Error("the session has no brain"))
      const gone = Session.ID.create()
      const reply = yield* Brains.Service.use((brain) =>
        brain.pull(
          { brainId, organizationId: subject.owner.organizationId, spaceId: subject.owner.spaceId, generation: 1 },
          {
            version: "test",
            keyIds: [],
            sessions: [],
            roots: [subject.sessionId, gone],
          },
        ),
      ).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:9")))
      expect(reply.deleted).toEqual([gone])
    }),
  )

  it.live("a pull gives each chat with a hand its drives: the mounts behind the egress, or why it has none", () =>
    Effect.gen(function* () {
      const organizationId = yield* Seed.organization()
      const spaceId = yield* Seed.team(organizationId)
      const creator = yield* Seed.user()
      const brainId = Brain.ID.create()
      const owner = { organizationId, spaceId, createdBy: creator.id, brainId }
      const bound = yield* Effect.forEach(["mounting", "unmountable", "direct"], (provider) =>
        Effect.gen(function* () {
          const sessionId = yield* Seed.session(owner)
          yield* Seed.bind({ sessionId }, yield* Seed.machineTemplate(organizationId, { provider }))
          return sessionId
        }),
      )
      const without = yield* Seed.session(owner)
      const brain = yield* Brains.Service
      const reply = yield* brain.pull(
        { brainId, organizationId, spaceId, generation: 1 },
        { version: "test", keyIds: [], sessions: [] },
      )
      const drivesOf = (sessionId: Session.ID) => reply.chats.find((chat) => chat.id === sessionId)?.drives
      const remote = {
        type: "s3",
        bucket: "ren-drives-test",
        region: "us-east-1",
        endpoint: "http://127.0.0.1:59000",
        placeholder: "ren:DRIVE",
      }
      expect(drivesOf(bound[0] ?? without)).toMatchObject({
        type: "mounts",
        mounts: [
          {
            kind: "space",
            alias: "drive:space",
            remote: { ...remote, prefix: `${organizationId}/drives/spaces/${spaceId}/` },
            access: "write",
          },
          {
            kind: "org",
            alias: "drive:org",
            remote: { ...remote, prefix: `${organizationId}/drives/org/` },
            access: "read",
          },
        ],
      })
      expect(drivesOf(bound[1] ?? without)).toEqual({ type: "unavailable", reason: "no_mount" })
      expect(drivesOf(bound[2] ?? without)).toEqual({ type: "unavailable", reason: "no_egress" })
      expect(drivesOf(without)).toBeUndefined()
    }).pipe(
      Effect.provide(
        Layer.unwrap(
          Effect.map(
            Effect.all([
              TestProvider.make({ id: "mounting", canMount: true, egress: true }),
              TestProvider.make({ id: "unmountable", egress: true }),
              TestProvider.make({ id: "direct", canMount: true }),
            ]),
            (probes) => {
              const hands = Hands.layer.pipe(
                Layer.provide(DurableRunner.layerMemory),
                Layer.provide([MachineNetwork.layerNone, Bundles.layer]),
                Layer.provide([
                  Signer.layerLocal,
                  Layer.succeed(HttpClient.HttpClient, TestProvider.executors(probes)),
                  TestMachineEgress.layer,
                ]),
                Layer.provide(Machines.layer(probes.map((probe) => Effect.succeed(probe.provider)))),
              )
              return Layer.merge(Host.cloudflareLayer({ CELL_URL: "http://127.0.0.1:9" }, fixed, hands), hands)
            },
          ),
        ),
      ),
    ),
  )
})

describe("brain tokens", () => {
  it.effect("a call of a brain checks the token's kind, brain and generation", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brainId = (yield* database.db
        .select({ brainId: Database.Schema.agent_session.brain_id })
        .from(Database.Schema.agent_session)
        .where(eq(Database.Schema.agent_session.id, subject.sessionId))).at(0)?.brainId
      if (!brainId) return yield* Effect.die(new Error("the session has no brain"))
      const key = Host.keys[0].privateKey
      const sign = (claimsOf: Parameters<typeof BrainToken.sign>[1]) =>
        BrainToken.sign(key, claimsOf).pipe(Effect.map(Redacted.make))
      const outcomes = yield* Effect.gen(function* () {
        const brain = yield* Brains.Service
        const server = yield* sign({ scope: "server", brain: brainId, gen: 1, exp: 600 })
        const old = yield* sign({
          scope: "host",
          brain: brainId,
          gen: 0,
          org: subject.owner.organizationId,
          iat: 0,
          exp: 600,
        })
        const other = yield* sign({
          scope: "host",
          brain: brainId,
          gen: 1,
          org: Auth.OrganizationID.create(),
          iat: 0,
          exp: 600,
        })
        const valid = yield* sign({
          scope: "host",
          brain: brainId,
          gen: 1,
          org: subject.owner.organizationId,
          iat: 0,
          exp: 600,
        })
        const failures = yield* Effect.forEach([server, other, old], (token) =>
          brain.authenticateBrain(token).pipe(
            Effect.flip,
            Effect.map((error) => error._tag),
          ),
        )
        const caller = yield* brain.authenticateBrain(valid)
        yield* brain.refreshBrainToken(caller)
        return { failures, caller }
      }).pipe(Effect.provide(cloudflareBrain("http://127.0.0.1:9")))
      expect(outcomes).toEqual({
        failures: ["UnauthorizedError", "ForbiddenError", "GenerationRetiredError"],
        caller: {
          brainId,
          organizationId: subject.owner.organizationId,
          spaceId: subject.owner.spaceId,
          generation: 1,
        },
      })
    }),
  )

  it.live("tokens for a brain are signed with the newest key that brain holds", () =>
    Effect.gen(function* () {
      const newer = yield* Signature.generate("newer")
      const older = Host.keys[0].privateKey
      const keys = JSON.stringify(
        [newer.privateKey, older].map((key) => ({
          id: key.id,
          key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(key.key),
        })),
      )
      const signedWith = (keyIds: ReadonlyArray<string>) =>
        BrainClient.Service.use((client) =>
          client.clientToken(
            {
              brainId: Brain.ID.create(),
              generation: 1,
              organizationId: Auth.OrganizationID.create(),
              url: "http://127.0.0.1:9",
              keyIds,
              egress: false,
            },
            { sid: Session.ID.create(), sub: Auth.UserID.create(), member: Auth.MemberID.create() },
          ),
        ).pipe(
          Effect.map((signed) => BrainToken.keyIdOf(signed.token)),
          Effect.provide(BrainClient.layer.pipe(Layer.provide(Signer.layerLocal))),
          Effect.provide(FetchHttpClient.layer),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ BRAIN_KEYS: keys }))),
        )
      expect([yield* signedWith([older.id]), yield* signedWith([older.id, newer.privateKey.id])]).toEqual([
        Option.some(older.id),
        Option.some(newer.privateKey.id),
      ])
    }),
  )
})

describe("BrainHost on Cloudflare", () => {
  const answering = Effect.fnUntraced(function* (answers: Readonly<Record<string, () => Response>>) {
    const paths: Array<string> = []
    const server = yield* serve((request) => {
      const path = new URL(request.url).pathname
      paths.push(path)
      return answers[path]?.() ?? new Response(null, { status: 204 })
    })
    return { paths, url: server.url.origin }
  })

  it.live("opening a chat calls its brain first, and not again for a while unless the app cannot reach it", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      yield* database.db
        .update(Database.Schema.agent_session)
        .set({ started_at: sql`now()` })
        .where(eq(Database.Schema.agent_session.id, subject.sessionId))
      const state = { isUp: false }
      const brain = yield* answering({
        "/ren/pull": () => new Response(null, { status: state.isUp ? 202 : 500 }),
      })
      yield* Effect.gen(function* () {
        const brains = yield* Brains.Service
        const open = (options: { readonly unreachable?: boolean } = {}) =>
          brains.access(
            subject.sessionId,
            { userId: subject.owner.createdBy, memberId: subject.owner.memberId },
            options,
          )
        expect((yield* open()).status).toBe("starting")
        state.isUp = true
        brain.paths.length = 0
        expect([(yield* open()).status, (yield* open()).status]).toEqual(["ready", "ready"])
        expect(brain.paths).toEqual(["/ren/pull"])
        expect((yield* open({ unreachable: true })).status).toBe("ready")
        expect(brain.paths).toEqual(["/ren/pull", "/ren/pull"])
      }).pipe(Effect.provide(cloudflareBrain(brain.url)))
    }),
  )

  it.effect("a stop asks again until the brain saved all its chats, erases it, and then leaves it alone", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const unsaved = 8
      const answers = [
        () => new Response("busy", { status: 500 }),
        ...Array.from({ length: unsaved }, () => () => Response.json({ drained: false })),
        () => Response.json({ drained: true }),
      ]
      const brain = yield* answering({ "/ren/stop": () => answers.shift()?.() ?? new Response(null, { status: 500 }) })
      const brainId = Brain.ofSession(subject.sessionId)
      const pauses = yield* Queue.unbounded<number>()
      const clock = yield* TestClock.testClockWith((testClock) =>
        Effect.succeed<Clock.Clock>({
          ...testClock,
          sleep: (duration) =>
            Queue.offer(pauses, Duration.toMillis(duration)).pipe(Effect.andThen(testClock.sleep(duration))),
        }),
      )
      const stopping = yield* Effect.gen(function* () {
        const host = yield* BrainHost.Service
        const problems = yield* host.stop(brainId, "shutdown").pipe(Effect.provideService(Clock.Clock, clock))
        yield* host.notify(brainId)
        return { problems, again: yield* host.stop(brainId, "shutdown"), access: (yield* host.access(brainId))._tag }
      }).pipe(Effect.provide(cloudflareBrain(brain.url)), Effect.forkChild)
      // oxlint-disable-next-line ren/no-comments -- The clock moves only while the stop waits before it asks again. The calls are real ones, and a clock that runs during them reaches the limit of the stop.
      yield* Queue.take(pauses).pipe(
        Effect.tap((millis) => (millis === 2000 ? TestClock.adjust(millis) : Effect.void)),
        Effect.repeat({ while: () => stopping.pollUnsafe() === undefined }),
        Effect.raceFirst(Fiber.await(stopping)),
      )
      expect(yield* Fiber.join(stopping)).toEqual({ problems: [], again: [], access: "Stopped" })
      expect(brain.paths).toEqual([...Array.from({ length: unsaved + 2 }, () => "/ren/stop"), "/ren/erase"])
    }),
  )

  it.live("a move continues only the turns that the brain cut off, also when its last save did not arrive", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const notes = Database.Schema.session_note
      const moved = Effect.fnUntraced(function* (interrupted: (id: Session.ID) => ReadonlyArray<Session.ID>) {
        const subject = yield* seeded
        const caller = SyncFixture.caller(subject.owner.organizationId, subject.sessionId)
        yield* SyncFixture.pass(
          caller,
          SyncFixture.session(subject.sessionId, { time_suspended: SyncFixture.now }),
          1,
          [],
        ).pipe(Effect.provide(SessionSync.layer.pipe(Layer.provide(DurableRunner.layerMemory))))
        const brain = yield* answering({
          "/ren/stop": () => Response.json({ drained: true, interrupted: interrupted(subject.sessionId) }),
        })
        yield* BrainHost.Service.use((host) => host.stop(caller.brainId, "move")).pipe(
          Effect.provide(cloudflareBrain(brain.url)),
        )
        return (yield* database.db
          .select({ continues: notes.continues })
          .from(notes)
          .where(eq(notes.session_id, subject.sessionId))).map((note) => note.continues)
      })
      expect(yield* moved((id) => [id])).toEqual([true])
      expect(yield* moved(() => [])).toEqual([])
    }),
  )

  it.effect("a brain with a turn to continue is woken until it saved the note, also when nobody opens the chat", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* seeded
      const caller = SyncFixture.caller(subject.owner.organizationId, subject.sessionId)
      yield* SyncFixture.pass(
        caller,
        SyncFixture.session(subject.sessionId, { time_suspended: SyncFixture.now }),
        1,
        [],
      ).pipe(Effect.provide(SessionSync.layer.pipe(Layer.provide(DurableRunner.layerMemory))))
      yield* database.transaction((transaction) => SessionNotes.noteBusyChats(transaction, caller.brainId))
      const answers = [503, 202, 202]
      const brain = yield* answering({ "/ren/pull": () => new Response(null, { status: answers.shift() ?? 202 }) })
      const pass = TestClock.adjust("5 seconds").pipe(Effect.andThen(realTime))
      yield* Effect.gen(function* () {
        yield* BrainHost.Service
        yield* pass.pipe(Effect.repeat({ until: () => brain.paths.length === 3, times: 200 }))
        expect(brain.paths).toEqual(["/ren/pull", "/ren/pull", "/ren/pull"])
        yield* database.db
          .delete(Database.Schema.session_note)
          .where(eq(Database.Schema.session_note.session_id, subject.sessionId))
        yield* pass.pipe(Effect.repeat({ times: 100 }))
        expect(brain.paths).toHaveLength(3)
      }).pipe(Effect.provide(cloudflareBrain(brain.url)))
    }),
  )

  it.effect("a brain whose stop was lost takes work again", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* seeded
      const brainId = Brain.ofSession(subject.sessionId)
      yield* Seed.updateMachine(brainId, { stopping: "shutdown", stopping_since: new Date(-13 * 60_000) })
      const brain = yield* answering({ "/ren/pull": () => new Response(null, { status: 202 }) })
      yield* BrainHost.Service.use(() =>
        realTime.pipe(Effect.repeat({ until: () => brain.paths.length > 0, times: 200 })),
      ).pipe(Effect.provide(cloudflareBrain(brain.url)))
      expect(brain.paths).toEqual(["/ren/pull"])
      expect(
        yield* database.db
          .select({ stopping: Database.Schema.machine.stopping, generation: Database.Schema.machine.generation })
          .from(Database.Schema.machine)
          .where(eq(Database.Schema.machine.id, Machine.ofBrain(brainId))),
      ).toEqual([{ stopping: null, generation: 1 }])
    }),
  )

  it.effect("a brain that got a machine while its wake waited in line is not woken at Cloudflare", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const owner = yield* Seed.owner()
      const atOnce = 8
      const brainIds = yield* Effect.forEach(Array.from({ length: atOnce + 1 }), () =>
        Effect.gen(function* () {
          const sessionId = yield* Seed.session(owner)
          yield* database.db.insert(Database.Schema.session_note).values({
            id: SessionMessage.ID.create(),
            session_id: sessionId,
            note: { type: "brainReplaced", stoppedSubagents: [], isFilesLost: false },
            continues: true,
          })
          return SyncFixture.caller(owner.organizationId, sessionId).brainId
        }),
      )
      const held = Promise.withResolvers<void>()
      const paths: Array<string> = []
      const server = yield* serve(async (request) => {
        paths.push(new URL(request.url).pathname)
        await held.promise
        return new Response(null, { status: 202 })
      })
      yield* Effect.gen(function* () {
        yield* BrainHost.Service
        yield* realTime.pipe(Effect.repeat({ until: () => paths.length === atOnce, times: 200 }))
        expect(paths).toHaveLength(atOnce)
        yield* Effect.forEach(brainIds, (id) =>
          Seed.updateMachine(id, { generation: 3, provider: "e2b", binding: { sandboxId: "sandbox" } }),
        )
        held.resolve()
        yield* realTime.pipe(Effect.repeat({ times: 20 }))
        expect(paths).toHaveLength(atOnce)
      }).pipe(Effect.provide(cloudflareBrain(server.url.origin)))
    }),
  )

  for (const silent of [false, true])
    it.effect(
      `a brain that ${silent ? "does not answer" : "cannot save"} keeps its chats: its stop waits for it, then ends, and it works again`,
      () =>
        Effect.gen(function* () {
          const subject = yield* seeded
          const database = yield* Database.Service
          const caller = SyncFixture.caller(subject.owner.organizationId, subject.sessionId)
          yield* SyncFixture.pass(
            caller,
            SyncFixture.session(subject.sessionId, { time_suspended: SyncFixture.now }),
            1,
            [],
          ).pipe(Effect.provide(SessionSync.layer.pipe(Layer.provide(DurableRunner.layerMemory))))
          const asked = Latch.makeUnsafe()
          const brain = yield* answering({
            "/ren/stop": () => {
              asked.openUnsafe()
              return silent
                ? new Response(null, { status: 500 })
                : Response.json({ drained: false, interrupted: [subject.sessionId] })
            },
            "/ren/pull": () => new Response(null, { status: 202 }),
          })
          yield* Effect.gen(function* () {
            const brains = yield* Brains.Service
            const host = yield* BrainHost.Service
            const isStopping = brains
              .pull({ ...caller, spaceId: subject.owner.spaceId }, { version: "test", keyIds: [], sessions: [] })
              .pipe(Effect.map((reply) => reply.isStopping))
            expect(yield* isStopping).toBe(false)
            const began = yield* Clock.currentTimeMillis
            const stopping = yield* Effect.forkChild(Effect.flip(host.stop(caller.brainId, "move")))
            yield* asked.await
            expect(yield* isStopping).toBe(true)
            yield* TestClock.adjust("1 second").pipe(
              Effect.andThen(realTime),
              Effect.repeat({ until: () => stopping.pollUnsafe() !== undefined }),
            )
            expect((yield* Fiber.join(stopping))._tag).toBe("BrainUnsaved")
            expect((yield* Clock.currentTimeMillis) - began).toBeGreaterThanOrEqual(90_000)
            expect(yield* isStopping).toBe(false)
          }).pipe(Effect.provide(cloudflareBrain(brain.url, { BRAIN_SAVE_TIMEOUT: "90 seconds" })))
          expect(brain.paths).not.toContain("/ren/erase")
          expect(brain.paths.at(-1)).toBe("/ren/pull")
          expect(
            yield* database.db
              .select({ generation: Database.Schema.machine.generation, stopping: Database.Schema.machine.stopping })
              .from(Database.Schema.machine)
              .where(eq(Database.Schema.machine.id, Machine.ofBrain(caller.brainId))),
          ).toEqual([{ generation: 1, stopping: null }])
          expect(yield* database.db.select().from(Database.Schema.session_note)).toEqual([])
        }),
    )

  it.effect(
    "a stop of a brain that never reached Ren and does not answer ends its turns, and tells its chat what was lost",
    () =>
      Effect.gen(function* () {
        const subject = yield* seeded
        const database = yield* Database.Service
        const caller = SyncFixture.caller(subject.owner.organizationId, subject.sessionId)
        yield* SyncFixture.pass(
          caller,
          SyncFixture.session(subject.sessionId, { time_suspended: SyncFixture.now }),
          1,
          [],
        ).pipe(Effect.provide(SessionSync.layer.pipe(Layer.provide(DurableRunner.layerMemory))))
        yield* SessionSync.recordHeld(database, caller, [{ id: subject.sessionId, seq: 5 }])
        yield* database.transaction((transaction) => SessionNotes.noteBusyChats(transaction, caller.brainId))
        const brain = yield* answering({
          "/ren/stop": () => new Response(null, { status: 500 }),
          "/ren/erase": () => new Response(null, { status: 500 }),
        })
        const stopping = yield* BrainHost.Service.use((host) => host.stop(caller.brainId, "shutdown")).pipe(
          Effect.provide(cloudflareBrain(brain.url)),
          Effect.forkChild,
        )
        yield* TestClock.adjust("1 second").pipe(
          Effect.andThen(realTime),
          Effect.repeat({ until: () => stopping.pollUnsafe() !== undefined }),
        )
        expect(yield* Fiber.join(stopping)).toHaveLength(2)
        const machine = (yield* database.db
          .select({ generation: Database.Schema.machine.generation, phase: Database.Schema.machine.phase })
          .from(Database.Schema.machine)
          .where(eq(Database.Schema.machine.id, Machine.ofBrain(caller.brainId)))).at(0)
        expect(machine).toEqual({ generation: 2, phase: "stopped" })
        const turn = (yield* database.db
          .select({
            busy: Database.Schema.opencode_session.time_suspended,
            outcome: Database.Schema.opencode_session.idle_outcome,
          })
          .from(Database.Schema.opencode_session)
          .where(eq(Database.Schema.opencode_session.session_id, subject.sessionId))).at(0)
        expect(turn).toEqual({ busy: null, outcome: "interrupted" })
        const notes = yield* database.db
          .select({ note: Database.Schema.session_note.note, continues: Database.Schema.session_note.continues })
          .from(Database.Schema.session_note)
          .where(eq(Database.Schema.session_note.session_id, subject.sessionId))
        expect(notes).toMatchObject([{ note: { type: "messagesLost" }, continues: false }])
      }),
  )

  for (const reason of ["shutdown", "move"] as const)
    it.live(`a ${reason} whose brain is deleted meanwhile changes nothing in another space that got its ID`, () =>
      Effect.gen(function* () {
        const subject = yield* seeded
        const database = yield* Database.Service
        const context = yield* Effect.context<Database.Service | SqlClient.SqlClient>()
        const machines = Database.Schema.machine
        const turns = Database.Schema.opencode_session
        const brainId = Brain.ofSession(subject.sessionId)
        const next = yield* Seed.owner()
        // oxlint-disable-next-line ren/no-comments -- While Ren waits for the answer, the organization goes, and another space makes the same chat. Its turn runs.
        const reuse = Effect.gen(function* () {
          yield* database.db
            .delete(Database.Schema.organization)
            .where(eq(Database.Schema.organization.id, subject.owner.organizationId))
          yield* Seed.session(next, { sessionId: subject.sessionId })
          yield* SyncFixture.pass(
            { ...SyncFixture.caller(next.organizationId, subject.sessionId), spaceId: next.spaceId },
            SyncFixture.session(subject.sessionId, { time_suspended: SyncFixture.now }),
            1,
            [],
          ).pipe(Effect.provide(SessionSync.layer.pipe(Layer.provide(DurableRunner.layerMemory))))
        })
        const brain = yield* serve(async (request) => {
          if (new URL(request.url).pathname !== "/ren/stop") return new Response(null, { status: 500 })
          await Effect.runPromise(reuse.pipe(Effect.scoped, Effect.provide(context)))
          return Response.json({ drained: true, interrupted: [subject.sessionId] })
        })
        const problems = yield* BrainHost.Service.use((host) => host.stop(brainId, reason)).pipe(
          Effect.provide(cloudflareBrain(brain.url.origin)),
        )
        const machine = (yield* database.db
          .select({ space: machines.space_id, generation: machines.generation, phase: machines.phase })
          .from(machines)
          .where(eq(machines.id, Machine.ofBrain(brainId)))).at(0)
        const turn = (yield* database.db
          .select({ busy: turns.time_suspended })
          .from(turns)
          .where(eq(turns.session_id, subject.sessionId))).at(0)
        expect(machine).toEqual({ space: next.spaceId, generation: 1, phase: "creating" })
        expect(turn?.busy).not.toBeNull()
        expect(yield* database.db.select().from(Database.Schema.session_note)).toEqual([])
        expect(yield* database.db.select().from(Database.Schema.brain_erase)).toMatchObject([
          { brain_id: brainId, organization_id: subject.owner.organizationId, next_generation: 2 },
        ])
        expect(problems).toEqual([])
      }),
    )

  it.live("a chat with the ID of a deleted one starts at the generation that its erase waits for", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const machines = Database.Schema.machine
      yield* Seed.updateMachine(Brain.ofSession(subject.sessionId), { generation: 3 })
      yield* database.db
        .delete(Database.Schema.organization)
        .where(eq(Database.Schema.organization.id, subject.owner.organizationId))
      const next = yield* Seed.owner()
      yield* Effect.gen(function* () {
        const registry = yield* BrainRegistry.Service
        const placed = (sessionId: Session.ID) =>
          database
            .transaction((transaction) => registry.assign(transaction, { ...next, sessionId }))
            .pipe(
              Effect.andThen((brainId) =>
                database.db
                  .select({ generation: machines.generation })
                  .from(machines)
                  .where(eq(machines.id, Machine.ofBrain(brainId))),
              ),
            )
        expect(yield* placed(subject.sessionId)).toEqual([{ generation: 4 }])
        expect(yield* placed(Session.ID.create())).toEqual([{ generation: 1 }])
      }).pipe(Effect.provide(BrainRegistry.layer.pipe(Layer.provideMerge(cloudflareBrain("http://127.0.0.1:9")))))
    }),
  )

  it.live("a chat with the ID of a deleted one starts after the generation that its platform erased", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const machines = Database.Schema.machine
      const brainId = Brain.ofSession(subject.sessionId)
      yield* Seed.updateMachine(brainId, { generation: 3 })
      yield* database.db
        .delete(Database.Schema.organization)
        .where(eq(Database.Schema.organization.id, subject.owner.organizationId))
      const next = yield* Seed.owner()
      const brain = yield* answering({})
      yield* Effect.gen(function* () {
        const registry = yield* BrainRegistry.Service
        // oxlint-disable-next-line ren/no-comments -- The host looks for brains to erase as soon as it starts.
        yield* database.db
          .$count(Database.Schema.brain_erase, BrainErase.isWaiting)
          .pipe(
            Effect.repeat({ until: (left) => left === 0, schedule: Schedule.spaced("20 millis") }),
            Effect.timeout("10 seconds"),
          )
        expect(brain.paths).toContain("/ren/erase")
        yield* database.transaction((transaction) =>
          registry.assign(transaction, { ...next, sessionId: subject.sessionId }),
        )
      }).pipe(Effect.provide(BrainRegistry.layer.pipe(Layer.provideMerge(cloudflareBrain(brain.url)))))
      expect(
        yield* database.db
          .select({ generation: machines.generation })
          .from(machines)
          .where(eq(machines.id, Machine.ofBrain(brainId))),
      ).toEqual([{ generation: 4 }])
    }),
  )

  it.live("a late pull of a deleted brain does not take the egress from a brain of another space with its ID", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const other = yield* Seed.owner()
      const database = yield* Database.Service
      const brainId = Brain.ofSession(subject.sessionId)
      yield* Seed.updateMachine(brainId, { egress: true })
      yield* BrainHost.Service.use((host) =>
        host.egressLogin({ brainId, organizationId: other.organizationId, spaceId: other.spaceId, generation: 1 }, {}),
      ).pipe(
        Effect.provide(
          Host.cloudflareLayer(
            { CELL_URL: "http://127.0.0.1:9" },
            fixed,
            Host.noTemplates,
            CredentialEnv.layerNone,
            TestMachineEgress.layer,
          ),
        ),
      )
      expect(
        yield* database.db
          .select({ egress: Database.Schema.machine.egress })
          .from(Database.Schema.machine)
          .where(eq(Database.Schema.machine.id, Machine.ofBrain(brainId))),
      ).toEqual([{ egress: true }])
    }),
  )

  it.live("a brain that can call the egress gets one login per generation, and a new one when it was refused", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const brainId = Brain.ofSession(subject.sessionId)
      const database = yield* Database.Service
      const behindEgress = Effect.map(
        database.db
          .select({ egress: Database.Schema.machine.egress })
          .from(Database.Schema.machine)
          .where(eq(Database.Schema.machine.id, Machine.ofBrain(brainId))),
        (rows) => rows.at(0)?.egress,
      )
      const brain = yield* answering({ "/ren/stop": () => Response.json({ drained: true }) })
      yield* Effect.gen(function* () {
        const pull = (request: Partial<PullRequest>, generation = 1) =>
          Brains.Service.use((brains) =>
            brains.pull(
              {
                brainId,
                organizationId: subject.owner.organizationId,
                spaceId: subject.owner.spaceId,
                generation,
              },
              { version: "test", keyIds: [], sessions: [], ...request },
            ),
          )
        const features = ["egress"]
        const first = (yield* pull({ features })).egress
        if (!first) return yield* Effect.die(new Error("the brain got no login"))
        expect([first.url, yield* behindEgress]).toEqual(["https://egress.example.com:8443", true])
        expect((yield* pull({ features })).egress?.username).toBe(first.username)
        const again = (yield* pull({ features, refusedLogin: first.username })).egress?.username
        expect(again).not.toBe(first.username)
        expect((yield* pull({ features, refusedLogin: first.username })).egress?.username).toBe(again)

        expect(yield* pull({})).not.toHaveProperty("egress")
        expect(yield* behindEgress).toBe(false)

        yield* BrainHost.Service.use((host) => host.stop(brainId, "shutdown"))
        const callers = yield* CredentialCallers.Service
        expect(yield* callers.verify({ kind: "Login", username: again ?? "" })).toEqual({
          ok: false,
          reason: "generation_retired",
        })
        expect((yield* pull({ features }, 2)).egress?.username).not.toBe(again)
      }).pipe(
        Effect.provide(
          Layer.merge(
            Host.cloudflareLayer(
              { CELL_URL: brain.url },
              fixed,
              Host.noTemplates,
              CredentialEnv.layerNone,
              TestMachineEgress.layer,
            ),
            Layer.fresh(CredentialCallers.layer).pipe(Layer.provide(Envelope.layerLocal)),
          ),
        ),
      )
    }),
  )

  it.live("the daily run removes a brain whose last chat was deleted, and Ren erases it once its object answers", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const other = yield* Seed.session(subject.owner)
      const database = yield* Database.Service
      const sessions = Database.Schema.agent_session
      const brains = Database.Schema.brain
      const waiting = Database.Schema.brain_erase
      yield* database.db.update(brains).set({ created_at: new Date(Date.now() - Duration.toMillis("2 days")) })
      yield* database.db.delete(sessions).where(eq(sessions.id, subject.sessionId))
      const state = { isUp: false }
      const brain = yield* answering({
        "/ren/erase": () => new Response(null, { status: state.isUp ? 204 : 500 }),
      })
      const left = Effect.map(database.db.select().from(waiting).where(BrainErase.isWaiting), (rows) =>
        rows.map((row) => row.brain_id),
      )
      yield* Effect.gen(function* () {
        const host = yield* BrainHost.Service
        yield* host.cleanup
        const kept = yield* database.db.select({ id: brains.id }).from(brains)
        expect(kept).toEqual([{ id: Brain.ofSession(other) }])
        expect(yield* left).toEqual([Brain.ofSession(subject.sessionId)])
        state.isUp = true
        yield* database.db.update(waiting).set({ next_try_at: new Date(0) })
        yield* host.cleanup
        expect(yield* left).toEqual([])
        expect(new Set(brain.paths)).toEqual(new Set(["/ren/erase"]))
      }).pipe(Effect.provide(cloudflareBrain(brain.url)))
    }),
  )

  it.live(
    "a move continues the turns that the brain cut off, tells what was not saved, and erases the object later",
    () =>
      Effect.gen(function* () {
        const subject = yield* seeded
        const finished = yield* Seed.session(subject.owner)
        const database = yield* Database.Service
        const caller = SyncFixture.caller(subject.owner.organizationId, subject.sessionId)
        yield* SyncFixture.pass(
          caller,
          SyncFixture.session(subject.sessionId, { time_suspended: SyncFixture.now }),
          1,
          [],
        ).pipe(Effect.provide(SessionSync.layer.pipe(Layer.provide(DurableRunner.layerMemory))))
        const during: Array<unknown> = []
        const brain = yield* serve(async (request) => {
          const url = new URL(request.url)
          if (url.pathname !== "/ren/stop") return new Response(null, { status: 500 })
          during.push(url.searchParams.get("reason"))
          during.push(
            await Effect.runPromise(SessionNotes.waiting(database.db, { brainId: caller.brainId, generation: 1 })),
          )
          return Response.json({ drained: true, interrupted: [subject.sessionId] })
        })
        const problems = yield* BrainHost.Service.use((host) => host.stop(caller.brainId, "move")).pipe(
          Effect.provide(cloudflareBrain(brain.url.origin)),
        )
        expect(during).toEqual(["move", []])
        expect(problems).toEqual([expect.stringContaining("was not erased")])
        const machines = Database.Schema.machine
        const machine = (yield* database.db
          .select({ generation: machines.generation, phase: machines.phase, stopping: machines.stopping })
          .from(machines)
          .where(eq(machines.id, Machine.ofBrain(caller.brainId)))).at(0)
        expect(machine).toEqual({ generation: 2, phase: "stopped", stopping: null })
        const notes = yield* SessionNotes.waiting(database.db, { brainId: caller.brainId, generation: 2 })
        expect(notes).toMatchObject([{ sessionId: subject.sessionId, continues: true }])
        expect(notes.some((note) => note.sessionId === finished)).toBe(false)
        expect(yield* database.db.select().from(Database.Schema.brain_erase)).toMatchObject([
          { brain_id: caller.brainId, provider: "cloudflare", next_generation: 2 },
        ])
      }),
  )
})

describe("BrainHost hands", () => {
  const recordingBrain = Effect.fnUntraced(function* (status = 200) {
    const starts: Array<StartBody> = []
    const answer = { status }
    const server = yield* serve(async (request) => {
      const path = new URL(request.url).pathname
      if (path === "/ren/stop") return Response.json({ drained: true })
      if (path === "/ren/erase") return new Response(null, { status: 204 })
      if (path === "/ren/pull") return new Response(null, { status: 202 })
      const payload = Schema.decodeUnknownSync(StartBody)(await request.json())
      starts.push(payload)
      return answer.status === 200
        ? Response.json({ sessionId: payload.sessionId, harness: "opencode" })
        : Response.json({ _tag: "BrainRejectedError", message: "the brain refused" }, { status: answer.status })
    })
    return { starts, answer, url: server.url.origin }
  })
  const hostWith = Effect.fnUntraced(function* (
    brainUrl: string,
    signing?: Effect.Success<ReturnType<typeof Signature.generate>>,
    hand: Parameters<typeof TestProvider.make>[0] = {},
  ) {
    const keys = signing ?? (yield* Signature.generate("env"))
    const probe = yield* TestProvider.make(hand)
    const hands = yield* Layer.build(
      Layer.fresh(
        Hands.layer.pipe(
          Layer.provide(DurableRunner.layerMemory),
          Layer.provide([MachineEgress.layerNone, MachineNetwork.layerNone, Bundles.layer]),
          Layer.provide([Signer.layerLocal, Layer.succeed(HttpClient.HttpClient, probe.executor)]),
        ),
      ).pipe(
        Layer.provide(Machines.layer([Effect.succeed(probe.provider)])),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              ENVIRONMENT_KEYS: JSON.stringify([
                {
                  id: keys.privateKey.id,
                  key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(keys.privateKey.key),
                },
              ]),
            }),
          ),
        ),
      ),
    )
    const context = Context.merge(
      hands,
      yield* Layer.build(
        Host.cloudflareLayer({ CELL_URL: brainUrl }, fixed, Layer.succeedContext(hands), undefined, undefined, [
          Effect.succeed(probe.provider),
        ]),
      ),
    )
    return context
  })
  // oxlint-disable-next-line ren/no-comments -- The space names the hand, as Space.update would set it. The chat gets it at its first start.
  const startOn = (
    context: Effect.Success<ReturnType<typeof hostWith>>,
    subject: Effect.Success<typeof seeded>,
    hand: SessionHand.Choice,
  ) =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const brainId = (yield* database.db
        .select({ brainId: Database.Schema.agent_session.brain_id })
        .from(Database.Schema.agent_session)
        .where(eq(Database.Schema.agent_session.id, subject.sessionId))).at(0)?.brainId
      if (!brainId) return yield* Effect.die(new Error("the session has no brain"))
      yield* database.db
        .update(Database.Schema.space)
        .set({
          hand_placement: hand.placement,
          hand_template_id: hand.placement === "remote" ? hand.machineTemplateId : null,
        })
        .where(eq(Database.Schema.space.id, subject.owner.spaceId))
      const input = {
        sessionId: subject.sessionId,
        harness: "opencode",
        interactive: true,
        initialMessage: {
          messageId: Session.MessageID.create(),
          prompt: { text: "hello" },
          sender: { userId: subject.owner.createdBy },
        },
      } satisfies Session.StartInput
      const placement = { organizationId: subject.owner.organizationId, spaceId: subject.owner.spaceId, brainId }
      yield* database.db
        .update(Database.Schema.agent_session)
        .set({ start_input: Schema.encodeSync(Session.StartInput)(input) })
        .where(eq(Database.Schema.agent_session.id, subject.sessionId))
      yield* Context.get(context, Brains.Service).start(input, placement)
      yield* Brains.StartRun.execute({ input, placement, epoch: 0 }).pipe(Effect.provideContext(context))
      return { input, placement }
    })

  const remote = (machineTemplateId: MachineTemplate.ID) => ({ placement: "remote", machineTemplateId }) as const

  it.live("a new space needs no template: its first chat gets a folder, and its first tool call Ren's machine", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const recording = yield* recordingBrain()
      const context = yield* hostWith(recording.url, undefined, { systemImage: "ren:1" })
      const subject = yield* seeded
      const caller = { ...subject.owner, brainId: Brain.ofSession(subject.sessionId), generation: 1 }
      const machines = database.db
        .select({
          template: Database.Schema.machine.template_id,
          image: Database.Schema.machine.image,
          phase: Database.Schema.machine.phase,
        })
        .from(Database.Schema.machine)
        .where(eq(Database.Schema.machine.kind, "hand"))
      const brains = Context.get(context, Brains.Service)
      const device = Effect.map(brains.handInfo(subject.sessionId), (info) => [
        info.hand.placement,
        info.name,
        info.state.status,
      ])
      expect(yield* device).toEqual(["standard", "Ren cloud device", "asleep"])
      yield* startOn(context, subject, { placement: "colocated" })
      expect(yield* device).toEqual(["standard", "Ren cloud device", "asleep"])
      const directory = `/workspace/${subject.sessionId}`
      expect(recording.starts.map((start) => start.directory)).toEqual([directory])
      expect(yield* machines).toEqual([])
      const access = yield* brains.accessHand(caller, subject.sessionId)
      expect(access.directory).toBe(directory)
      expect(yield* device).toEqual(["standard", "Ren cloud device", "ready"])
      expect(yield* machines).toEqual([{ template: null, image: "ren:1", phase: "ready" }])
      expect(yield* database.db.select().from(Database.Schema.machine_template)).toEqual([])
    }),
  )

  it.live("a chat that had no hand before this release works on Ren's machine without a new start", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const context = yield* hostWith((yield* recordingBrain()).url, undefined, { systemImage: "ren:1" })
      const subject = yield* seeded
      const caller = { ...subject.owner, brainId: Brain.ofSession(subject.sessionId), generation: 1 }
      yield* database.db.update(Database.Schema.space).set({ hand_placement: "none" })
      yield* database.db.update(Database.Schema.brain).set({ hand: { placement: "none" } })
      const brains = Context.get(context, Brains.Service)
      expect(Option.getOrNull(yield* brains.directoryOf(caller, subject.sessionId))).toBe(
        `/workspace/${subject.sessionId}`,
      )
      expect((yield* brains.accessHand(caller, subject.sessionId)).generation).toBe(1)
    }),
  )

  it.live("both hand token forms require the generation that authenticated, even if it changes during assignment", () =>
    Effect.gen(function* () {
      const keys = yield* Signature.generate("env")
      const context = yield* hostWith((yield* recordingBrain()).url, keys)
      const brain = Context.get(context, Brains.Service)
      yield* Effect.forEach(
        ["environment", "hand"] as const,
        Effect.fnUntraced(function* (typ) {
          const subject = yield* seeded
          const brainId = Brain.ofSession(subject.sessionId)
          const template = yield* Seed.machineTemplate(subject.owner.organizationId)
          const caller = { ...subject.owner, brainId, generation: 6 }
          yield* Seed.updateMachine(brainId, { generation: caller.generation })
          yield* Seed.bind(subject, template)
          const machineId = yield* Seed.hand(subject.owner.spaceId, template, {
            ...(typ === "environment" && { old_id: Hand.ID.create() }),
            url: "http://localhost",
            phase: "ready",
            generation: 3,
            keep_alive_until: new Date(Date.now() + 60_000),
          })
          const assigned = yield* Latch.make()
          const resume = yield* Latch.make()
          const stale = brain.accessHand(caller, subject.sessionId)
          const pending = yield* stale.pipe(
            Effect.provideService(Statement.CurrentTransformer, (statement) =>
              statement.compile()[0].startsWith('update "session_hand"')
                ? assigned.open.pipe(Effect.andThen(resume.await), Effect.as(statement))
                : Effect.succeed(statement),
            ),
            Effect.result,
            Effect.forkChild,
          )
          yield* assigned.await
          yield* Seed.updateMachine(brainId, { generation: 7 }).pipe(Effect.ensuring(resume.open))
          expect(yield* Fiber.join(pending)).toMatchObject({
            _tag: "Failure",
            failure: { _tag: "GenerationRetiredError" },
          })
          expect((yield* stale.pipe(Effect.flip))._tag).toBe("GenerationRetiredError")
          const access = yield* brain.accessHand({ ...caller, generation: 7 }, subject.sessionId)
          const claims = Option.getOrThrow(yield* HandToken.verify([keys.publicKey], Redacted.value(access.token)))
          expect(claims).toMatchObject({
            typ,
            brain: brainId,
            brainGeneration: 7,
            generation: 3,
            iat: expect.any(Number),
          })
          expect(HandToken.machineOf(claims)).toBe(machineId)
        }),
      )
    }),
  )

  it.live("a new chat on a device starts there, also in a space whose default is a machine of a template", () =>
    Effect.gen(function* () {
      const recording = yield* recordingBrain()
      const context = yield* hostWith(recording.url)
      const subject = yield* seeded
      const database = yield* Database.Service
      const deviceId = yield* Seed.device(
        { organizationId: subject.owner.organizationId, userId: subject.owner.createdBy },
        { name: "Ada’s MacBook", spaceIds: [subject.owner.spaceId] },
      )
      yield* database.transaction((transaction) =>
        HandChoices.give(transaction, [subject.sessionId], { placement: "device", deviceId }),
      )
      yield* startOn(context, subject, remote(yield* Seed.machineTemplate(subject.owner.organizationId)))
      expect(recording.starts.map((input) => input.directory)).toEqual([`/Users/ada/.ren/chats/${subject.sessionId}`])
    }),
  )

  it.live("a chat that its brain refused shows the reason, and each Retry tries one more time", () =>
    Effect.gen(function* () {
      const recording = yield* recordingBrain(422)
      const context = yield* hostWith(recording.url)
      const subject = yield* seeded
      const brain = Context.get(context, Brains.Service)
      const rejected: Array<Session.ID> = []
      yield* brain.onStartRejected((id) => Effect.sync(() => void rejected.push(id)))
      const { input, placement } = yield* startOn(context, subject, { placement: "none" })
      const access = brain.access(subject.sessionId, {
        userId: subject.owner.createdBy,
        memberId: Auth.MemberID.create(),
      })
      const shows = (status: Session.ClientAccess["status"]) =>
        access.pipe(
          Effect.repeat({ until: (answer) => answer.status === status, schedule: Schedule.spaced("20 millis") }),
          Effect.timeout("3 seconds"),
        )
      expect(yield* access).toEqual({ status: "failed", reason: "the brain refused", retryAt: null })
      expect(recording.starts).toHaveLength(1)
      yield* brain.start(input, placement)
      yield* shows("failed")
      expect(recording.starts).toHaveLength(2)
      recording.answer.status = 200
      yield* brain.start(input, placement)
      yield* shows("ready")
      expect(recording.starts.map((start) => start.initialMessage?.messageId)).toEqual(
        Array.from({ length: 3 }, () => input.initialMessage.messageId),
      )
      expect(rejected).toEqual([subject.sessionId, subject.sessionId])
      recording.answer.status = 422
      yield* Brains.StartRun.execute({ input, placement, epoch: 1 }).pipe(Effect.provideContext(context))
      expect(rejected).toHaveLength(2)
    }),
  )

  it.live("a chat whose start was refused is ready once its brain takes a message", () =>
    Effect.gen(function* () {
      const messageId = Session.MessageID.create()
      const brainServer = yield* serve((request) => {
        if (request.url.endsWith("/ren/pull")) return new Response(null, { status: 202 })
        return request.url.endsWith("/messages")
          ? Response.json({ messageId })
          : Response.json({ _tag: "BrainRejectedError", message: "the brain refused" }, { status: 422 })
      })
      const context = yield* hostWith(brainServer.url.origin)
      const subject = yield* seeded
      const access = Context.get(context, Brains.Service).access(subject.sessionId, {
        userId: subject.owner.createdBy,
        memberId: Auth.MemberID.create(),
      })
      yield* startOn(context, subject, { placement: "none" })
      expect(yield* access).toMatchObject({ status: "failed" })
      yield* sendTo(subject.sessionId, "a follow-up", messageId).pipe(Effect.provideContext(context))
      expect(yield* access).toMatchObject({ status: "ready" })
    }),
  )

  it.live(
    "a start that breaks while the database fails goes on by itself, and a refusal that was not stored is stored later",
    () =>
      Effect.gen(function* () {
        const recording = yield* recordingBrain(422)
        const context = yield* hostWith(recording.url)
        const subject = yield* seeded
        const brain = Context.get(context, Brains.Service)
        const sql = yield* SqlClient.SqlClient
        yield* sql`create sequence failed_writes`
        yield* sql`create function fail_writes() returns trigger language plpgsql as $$
          begin
            if nextval('failed_writes') <= 2 then raise exception 'the database is not ready'; end if;
            return new;
          end $$`
        yield* sql`create trigger fail_refusal before update of start_input on agent_session for each row
          when (new.start_input #>> '{startAttempt,refused}' is not null) execute function fail_writes()`
        const { input, placement } = yield* startOn(context, subject, { placement: "none" })
        const access = brain.access(subject.sessionId, {
          userId: subject.owner.createdBy,
          memberId: Auth.MemberID.create(),
        })
        expect(yield* access).toEqual({ status: "failed", reason: "the brain refused", retryAt: null })
        yield* sql`alter sequence failed_writes restart`
        yield* sql`create trigger fail_started before update of started_at on agent_session for each row
          execute function fail_writes()`
        recording.answer.status = 200
        yield* brain.start(input, placement)
        yield* access.pipe(
          Effect.repeat({ until: (answer) => answer.status === "ready", schedule: Schedule.spaced("50 millis") }),
          Effect.timeout("10 seconds"),
        )
        expect(new Set(recording.starts.map((start) => start.initialMessage?.messageId))).toEqual(
          new Set([input.initialMessage.messageId]),
        )
      }),
    20_000,
  )

  it.live("a Retry starts a chat whose earlier start ended and stored no reason", () =>
    Effect.gen(function* () {
      const recording = yield* recordingBrain(422)
      const context = yield* hostWith(recording.url)
      const subject = yield* seeded
      const brain = Context.get(context, Brains.Service)
      const sql = yield* SqlClient.SqlClient
      const { input, placement } = yield* startOn(context, subject, { placement: "none" })
      yield* sql`update agent_session set start_input = start_input - 'startAttempt' where id = ${subject.sessionId}`
      recording.answer.status = 200
      yield* brain.start(input, placement)
      yield* brain
        .access(subject.sessionId, { userId: subject.owner.createdBy, memberId: Auth.MemberID.create() })
        .pipe(
          Effect.repeat({ until: (answer) => answer.status === "ready", schedule: Schedule.spaced("50 millis") }),
          Effect.timeout("3 seconds"),
        )
      expect(recording.starts).toHaveLength(2)
    }),
  )

  it.live("a remote hand gives the brain the chat's folder on it at every start; no hand gives none", () =>
    Effect.gen(function* () {
      const recording = yield* recordingBrain()
      const context = yield* hostWith(recording.url)
      const subject = yield* seeded
      const environmentTemplateId = yield* Seed.machineTemplate(subject.owner.organizationId)
      yield* startOn(context, subject, remote(environmentTemplateId))
      yield* startOn(context, subject, remote(environmentTemplateId))
      yield* startOn(context, yield* seeded, { placement: "none" })
      expect(recording.starts.map((input) => input.directory)).toEqual([
        `/workspace/${subject.sessionId}`,
        `/workspace/${subject.sessionId}`,
        undefined,
      ])
    }),
  )

  it.live(
    "a shutdown run stops each brain of the space, destroys its hands, and reports what it could not confirm",
    () =>
      Effect.gen(function* () {
        const recording = yield* recordingBrain()
        const context = yield* hostWith(recording.url)
        const subject = yield* seeded
        const database = yield* Database.Service
        const hands = Context.get(context, Hands.Service)
        const template = yield* Seed.machineTemplate(subject.owner.organizationId)
        const chat = {
          sessionId: subject.sessionId,
          brainId: Brain.ofSession(subject.sessionId),
          generation: 1,
          organizationId: subject.owner.organizationId,
          spaceId: subject.owner.spaceId,
        }
        yield* Seed.bind(chat, template)
        yield* hands.access(chat, Seed.noOwnHand)
        yield* markShutdown(subject.owner.spaceId)
        yield* Layer.build(SpaceShutdown.layer.pipe(Layer.provide(Layer.succeedContext(context))))
        const problems = yield* shutdownProblems(subject.owner.spaceId)
        const binding = (yield* database.db
          .select({ machineId: Database.Schema.session_hand.machine_id })
          .from(Database.Schema.session_hand)
          .where(eq(Database.Schema.session_hand.session_id, subject.sessionId))).at(0)
        expect({ problems, binding }).toEqual({
          problems: [],
          binding: { machineId: null },
        })
      }),
  )

  it.live("a shutdown whose report the database did not take reports the same when it does", () =>
    Effect.gen(function* () {
      const context = yield* hostWith((yield* recordingBrain()).url)
      const subject = yield* seeded
      const sql = yield* SqlClient.SqlClient
      const stops = { count: 0 }
      const host = BrainHost.Service.of({
        ...Context.get(context, BrainHost.Service),
        stop: () => Effect.sync(() => (stops.count++ ? [] : ["one chat is not saved"])),
      })
      yield* sql`create sequence failed_reports`
      yield* sql`create function fail_report() returns trigger language plpgsql as $$
        begin
          if nextval('failed_reports') <= 2 then raise exception 'the database is not ready'; end if;
          return new;
        end $$`
      yield* sql`create trigger fail_report before update on space for each row
        when (new.shutdown_report is not null) execute function fail_report()`
      yield* markShutdown(subject.owner.spaceId)
      yield* Layer.build(
        SpaceShutdown.layer.pipe(Layer.provide(Layer.succeedContext(Context.add(context, BrainHost.Service, host)))),
      )
      expect(yield* shutdownProblems(subject.owner.spaceId)).toEqual(["one chat is not saved"])
    }),
  )

  it.live("a shutdown that meets an error in Ren at a brain ends, and its report names the brain", () =>
    Effect.gen(function* () {
      const context = yield* hostWith((yield* recordingBrain()).url)
      const subject = yield* seeded
      const host = BrainHost.Service.of({
        ...Context.get(context, BrainHost.Service),
        stop: () => Effect.die(new Error("a value is missing")),
      })
      yield* markShutdown(subject.owner.spaceId)
      yield* Layer.build(
        SpaceShutdown.layer.pipe(Layer.provide(Layer.succeedContext(Context.add(context, BrainHost.Service, host)))),
      )
      expect(yield* shutdownProblems(subject.owner.spaceId)).toEqual([
        `Brain ${Brain.ofSession(subject.sessionId)} was not shut down. Shut the space down again.`,
      ])
    }),
  )

  it.live("a shutdown whose run ended without a report goes on when it is asked for again", () =>
    Effect.gen(function* () {
      const context = yield* hostWith((yield* recordingBrain()).url)
      const subject = yield* seeded
      yield* markShutdown(subject.owner.spaceId)
      const services = yield* Layer.build(SpaceShutdown.layer.pipe(Layer.provide(Layer.succeedContext(context))))
      yield* shutdownProblems(subject.owner.spaceId)
      yield* markShutdown(subject.owner.spaceId)
      yield* Context.get(services, SpaceShutdown.Service).start(subject.owner.spaceId)
      expect(yield* shutdownProblems(subject.owner.spaceId)).toEqual([])
    }),
  )

  it.live("a shutdown whose database fails while it stops a brain goes on when the database is back", () =>
    Effect.gen(function* () {
      const recording = yield* recordingBrain()
      const context = yield* hostWith(recording.url)
      const subject = yield* seeded
      const database = yield* Database.Service
      const sql = yield* SqlClient.SqlClient
      const spaces = Database.Schema.space
      yield* sql`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'the database is gone'; end $$`
      yield* sql`create trigger refuse before insert on brain_erase for each row execute function refuse()`
      yield* database.db
        .update(spaces)
        .set({ shutdown_state: "running", shutdown_epoch: 1 })
        .where(eq(spaces.id, subject.owner.spaceId))
      const refused = yield* Latch.make()
      const logger = Logger.make((entry) => {
        if (Cause.pretty(entry.cause).includes("the database is gone") || String(entry.message).includes("brain_erase"))
          refused.openUnsafe()
      })
      yield* Layer.build(SpaceShutdown.layer.pipe(Layer.provide(Layer.succeedContext(context)))).pipe(
        Effect.provide(Logger.layer([logger])),
      )
      yield* refused.await
      yield* sql`drop trigger refuse on brain_erase`
      const space = yield* database.db
        .select({ state: spaces.shutdown_state, report: spaces.shutdown_report })
        .from(spaces)
        .where(eq(spaces.id, subject.owner.spaceId))
        .pipe(
          Effect.map((rows) => rows.at(0)),
          Effect.repeat({ until: (row) => row?.state === null, schedule: Schedule.spaced("20 millis") }),
          Effect.timeout("20 seconds"),
        )
      expect(space?.report?.problems).toEqual([])
      const machine = (yield* database.db
        .select({ phase: Database.Schema.machine.phase })
        .from(Database.Schema.machine)
        .where(eq(Database.Schema.machine.id, Machine.ofBrain(Brain.ofSession(subject.sessionId))))).at(0)
      expect(machine).toEqual({ phase: "stopped" })
    }),
  )
})
