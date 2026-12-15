import { HandProvider } from "../src/hand-provider.js"
import { describe, expect, setDefaultTimeout } from "bun:test"
import { SandboxEgress } from "../src/sandbox-egress.js"
import { MachineNetwork } from "../src/machine-network.js"
import { Bundles } from "../src/bundles.js"
import { Shared } from "@ren/cell/testing"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { StartBody } from "@ren/host-api/brain-api"
import { BrainToken } from "@ren/host-api/brain-token"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import { ChannelInstall } from "@ren/schema/channel-install"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Hand } from "@ren/schema/hand"
import { Session } from "@ren/schema/session"
import { Space } from "@ren/schema/space"
import { Signature } from "@ren/schema/signature"
import { eq, sql } from "drizzle-orm"
import {
  Clock,
  ConfigProvider,
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Queue,
  Redacted,
  Schedule,
  Schema,
} from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { Access } from "../src/access.js"
import { App } from "../src/app.js"
import { Billing } from "../src/billing.js"
import { BrainClient } from "../src/brain-client.js"
import { Brains } from "../src/brains.js"
import { Credentials } from "../src/credentials.js"
import { EgressControl } from "../src/egress-control.js"
import { Envelope } from "../src/envelope.js"
import { OAuthFetch } from "../src/oauth-fetch.js"
import { Hands } from "../src/hands.js"
import { DurableRunner } from "../src/durable-runner.js"
import { Models } from "../src/models.js"
import { AppProfiles } from "../src/app/profiles.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Host } from "./lib/host.js"
import { TestSandboxEgress } from "./lib/sandbox-egress.js"
import { Seed } from "./lib/seed.js"
import { Signer } from "../src/signer.js"
import { SpaceShutdown } from "../src/space-shutdown.js"
import { Onboarding } from "../src/onboarding.js"
import { ModelsStub } from "./lib/models-stub.js"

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

const closedPort = Effect.promise(async () => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const url = server.url.origin
  await server.stop(true)
  return url
})

const cell = (url: string, config: Record<string, string> = {}) =>
  Host.cellLayer({ CELL_URL: url, ...config }, fixed, Host.noTemplates)

const seeded = Effect.gen(function* () {
  const owner = yield* Seed.owner()
  const sessionId = yield* Seed.session(owner)
  return { owner, sessionId }
})

describe("BrainHost calls to a brain", () => {
  it.live("a send of a session that the brain has not started fails with SessionNotStartedError", () =>
    Effect.gen(function* () {
      const answering = yield* serve(() =>
        Response.json({ _tag: "SessionNotStartedError", message: "not started" }, { status: 409 }),
      )
      const subject = yield* seeded
      const failure = yield* sendTo(subject.sessionId, "too early").pipe(
        Effect.flip,
        Effect.provide(cell(answering.url.origin)),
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
          Effect.provide(cell(answering.url.origin)),
        )
        const before = requests.length
        yield* database.db
          .update(Database.Schema.space)
          .set({ shutdown_state: null })
          .where(eq(Database.Schema.space.id, subject.owner.spaceId))
        yield* sendTo(subject.sessionId, "after").pipe(Effect.provide(cell(answering.url.origin)))
        expect({ refused: refused._tag, before, after: requests.length }).toEqual({
          refused: "BrainRejectedError",
          before: 0,
          after: 1,
        })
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
      ]).pipe(Effect.provide(cell(refusing.url.origin)))
      expect(failures).toMatchObject([
        { _tag: "BrainRejectedError", message: "The host rejected the request because its body is too large" },
        { _tag: "BrainRejectedError", message: `a.png is over the inline limit (${Session.inlineLimits})` },
        { _tag: "BrainRejectedError", message: "A message’s inline files total more than 20 MiB" },
      ])
      expect(requests).toEqual([`/ren/sessions/${subject.sessionId}/messages`])
    }),
  )

  it.live(
    "a start carries the chat's settings as a pull gives them, and says a chat Ren holds nothing of is new, so the brain starts it without a round trip",
    () =>
      Effect.gen(function* () {
        const bodies: Array<{ readonly sessionId: string }> = []
        const answering = yield* serve(async (request) => {
          const body = await request.json()
          bodies.push(body)
          return Response.json({ sessionId: body.sessionId, harness: "opencode" })
        })
        const subject = yield* seeded
        const database = yield* Database.Service
        const placement = {
          organizationId: subject.owner.organizationId,
          spaceId: subject.owner.spaceId,
          brainId: Brain.ofSession(subject.sessionId),
        }
        const synced = yield* Seed.session({ ...subject.owner, brainId: placement.brainId })
        const restoring = yield* Seed.session({ ...subject.owner, brainId: placement.brainId })
        yield* database.db
          .update(Database.Schema.agent_session)
          .set({ started_at: null, sync_seq: null, sync_upload: 1 })
          .where(eq(Database.Schema.agent_session.id, restoring))
        yield* database.db
          .update(Database.Schema.agent_session)
          .set({ started_at: null })
          .where(eq(Database.Schema.agent_session.id, subject.sessionId))
        yield* database.db
          .update(Database.Schema.agent_session)
          .set({ started_at: null, sync_seq: 4 })
          .where(eq(Database.Schema.agent_session.id, synced))
        const start = (sessionId: Session.ID) =>
          Brains.Service.use((brain) =>
            brain.start({ sessionId, harness: "opencode", interactive: true, hand: Space.defaultHand }, placement),
          )
        const pulled = yield* Effect.gen(function* () {
          yield* start(subject.sessionId)
          yield* start(synced)
          yield* start(restoring)
          yield* Effect.sync(() => bodies.length).pipe(
            Effect.repeat({ until: (count) => count >= 3, schedule: Schedule.spaced("20 millis") }),
            Effect.timeout("20 seconds"),
          )
          return yield* Brains.Service.use((brain) =>
            brain.pull({ ...placement, generation: 1 }, { version: "test", keyIds: [], sessions: [] }),
          )
        }).pipe(Effect.provide(cell(answering.url.origin)))
        const settingsOf = (sessionId: Session.ID) => ({
          layers: pulled.layers,
          chat: pulled.chats.find((chat) => chat.id === sessionId),
        })
        const bodyOf = (sessionId: Session.ID) => bodies.find((body) => body.sessionId === sessionId)
        expect(bodyOf(subject.sessionId)).toMatchObject({ isNew: true, settings: settingsOf(subject.sessionId) })
        expect(bodyOf(synced)).toMatchObject({ settings: settingsOf(synced) })
        expect(bodyOf(synced)).not.toHaveProperty("isNew")
        expect(bodyOf(restoring)).not.toHaveProperty("isNew")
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
        Effect.provide(cell(silent.url.origin)),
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
            Effect.provide(cell(url)),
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
  it.live("every pull sends the full catalog, also to a brain that sends the fingerprint it has (HR9)", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const actor = { userId: subject.owner.createdBy, organizationId: subject.owner.organizationId, roles: ["owner"] }
      const host = {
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
      const first = (yield* brain.pull(host, request)).apps
      if (!first) return yield* Effect.die(new Error("The first pull has no catalog"))
      expect(first.catalog.apps.map((entry) => entry.appId)).toEqual([app.id])
      const legacy = { ...request, models: "models-1", layers: { agents: {} }, apps: first.fingerprint, env: "env-1" }
      expect((yield* brain.pull(host, legacy)).apps).toEqual(first)
      yield* profiles.delete(actor, use.id)
      const removed = yield* brain.pull(host, legacy)
      expect(removed.apps?.fingerprint).not.toBe(first.fingerprint)
      expect(removed.apps?.catalog.apps).toEqual([])
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          App.layer.pipe(Layer.provideMerge(Onboarding.layer)),
          AppProfiles.layer,
          cell("http://127.0.0.1:9"),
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

  it.live("a pull names the Slack MCP server only while the brain's space has Slack (CH54)", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brain = yield* Brains.Service
      const host = {
        brainId: Brain.ofSession(subject.sessionId),
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      const request = { version: "test", keyIds: [], sessions: [] }
      expect((yield* brain.pull(host, request)).channels).toEqual([])
      yield* database.db.insert(Database.Schema.channel_install).values({
        id: ChannelInstall.ID.create(),
        organization_id: subject.owner.organizationId,
        provider: "slack",
        workspace: `T${crypto.randomUUID().slice(0, 8)}`,
        name: "Acme",
      })
      expect((yield* brain.pull(host, request)).channels).toEqual(["slack"])
    }).pipe(Effect.provide(cell("http://127.0.0.1:9"))),
  )

  it.live("a pull tells each chat the hand its brain applied, not the space's newer setting", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brain = yield* Brains.Service
      const brainId = Brain.ofSession(subject.sessionId)
      const host = {
        brainId,
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      const hasHand = Effect.map(
        brain.pull(host, { version: "test", keyIds: [], sessions: [] }),
        (reply) => reply.chats.find((chat) => chat.id === subject.sessionId)?.hasHand,
      )
      const before = yield* hasHand
      yield* database.db
        .update(Database.Schema.space)
        .set({ hand_placement: "none" })
        .where(eq(Database.Schema.space.id, subject.owner.spaceId))
      const pending = yield* hasHand
      yield* database.db
        .update(Database.Schema.brain)
        .set({ hand: { placement: "none" } })
        .where(eq(Database.Schema.brain.id, brainId))
      expect([before, pending, yield* hasHand]).toEqual([true, true, false])
    }).pipe(Effect.provide(cell("http://127.0.0.1:9"))),
  )

  it.live("a pull keeps a chat's place on its hand only while the chat is in a turn or a person reads its files", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brain = yield* Brains.Service
      const host = {
        brainId: Brain.ofSession(subject.sessionId),
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      const template = yield* Seed.environmentTemplate(subject.owner.organizationId)
      const environmentId = Hand.ID.create()
      yield* database.db.insert(Database.Schema.environment).values({
        id: environmentId,
        environment_template_id: template,
        space_id: subject.owner.spaceId,
        target: Seed.version(template),
      })
      const soon = new Date(Date.now() + Duration.toMillis("1 hour"))
      yield* database.db.insert(Database.Schema.session_environment).values({
        session_id: subject.sessionId,
        space_id: subject.owner.spaceId,
        environment_template_id: template,
        target: Seed.version(template),
        environment_id: environmentId,
        reserved_until: soon,
      })
      yield* database.db
        .update(Database.Schema.brain)
        .set({ hand: { placement: "remote", version: Seed.version(template) } })
        .where(eq(Database.Schema.brain.id, host.brainId))
      const heldAfter = Effect.fnUntraced(function* (session: { readonly busy: boolean; readonly touched?: boolean }) {
        yield* brain.pull(host, {
          version: "test",
          keyIds: [],
          sessions: [{ id: subject.sessionId, progress: "0", ...session }],
        })
        const found = (yield* database.db
          .select({ until: Database.Schema.session_environment.reserved_until })
          .from(Database.Schema.session_environment)
          .where(eq(Database.Schema.session_environment.session_id, subject.sessionId))).at(0)?.until
        return (found?.getTime() ?? 0) > Date.now() + Duration.toMillis("2 days")
      })
      expect([yield* heldAfter({ busy: false }), yield* heldAfter({ busy: false, touched: true })]).toEqual([
        false,
        true,
      ])
    }).pipe(Effect.provide(cell("http://127.0.0.1:9"))),
  )

  it.live("a catalog whose space is archived is omitted while the rest of pull still succeeds", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brain = yield* Brains.Service
      const host = {
        brainId: Brain.ofSession(subject.sessionId),
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      const request = { version: "test", keyIds: [], sessions: [] }
      const initial = yield* brain.pull(host, request)
      if (!initial.apps) return yield* Effect.die(new Error("The first pull has no catalog"))
      yield* database.db
        .update(Database.Schema.space)
        .set({ archived_at: new Date() })
        .where(eq(Database.Schema.space.id, subject.owner.spaceId))
      const reply = yield* brain.pull(host, request)
      expect(reply).not.toHaveProperty("apps")
      expect(reply.chats.map((chat) => chat.id)).toContain(subject.sessionId)
    }).pipe(Effect.provide(cell("http://127.0.0.1:9"))),
  )

  it.live("an app catalog that cannot be read is omitted while the rest of pull still succeeds", () =>
    Effect.gen(function* () {
      const subject = yield* seeded
      const database = yield* Database.Service
      const brain = yield* Brains.Service
      const host = {
        brainId: Brain.ofSession(subject.sessionId),
        organizationId: subject.owner.organizationId,
        spaceId: subject.owner.spaceId,
        generation: 1,
      }
      yield* Effect.acquireRelease(
        database.db.execute(sql`alter table app_profile rename to app_profile_unreadable`),
        () => database.db.execute(sql`alter table app_profile_unreadable rename to app_profile`).pipe(Effect.orDie),
      )
      const reply = yield* brain.pull(host, { version: "test", keyIds: [], sessions: [] })
      expect(reply).not.toHaveProperty("apps")
      expect(reply.chats.map((chat) => chat.id)).toContain(subject.sessionId)
    }).pipe(Effect.provide(cell("http://127.0.0.1:9"))),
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
        yield* database.db.update(Database.Schema.brain).set({ egress }).where(eq(Database.Schema.brain.id, brainId))
        const reply = yield* Brains.Service.use((brain) =>
          brain.pull(
            { brainId, organizationId: subject.owner.organizationId, spaceId: subject.owner.spaceId, generation: 1 },
            { version: "test", keyIds: [], sessions: [] },
          ),
        ).pipe(Effect.provide(cell("http://127.0.0.1:9")))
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
      ).pipe(Effect.provide(cell("http://127.0.0.1:9")))
      expect(reply.deleted).toEqual([gone])
    }),
  )

  it.live(
    "a pull gives each chat with an environment its drives: the mounts behind the egress, or why it has none",
    () =>
      Effect.gen(function* () {
        const organizationId = yield* Seed.organization()
        const spaceId = yield* Seed.team(organizationId)
        const creator = yield* Seed.user()
        const brainId = Brain.ID.create()
        const owner = { organizationId, spaceId, createdBy: creator.id, brainId }
        const environments = yield* Hands.Service
        const versions = yield* Effect.forEach(["mounting", "unmountable", "direct"], (provider) =>
          Effect.map(Seed.environmentTemplate(organizationId, { provider }), Seed.version),
        )
        const bound = yield* Effect.forEach(versions, (version) =>
          Effect.gen(function* () {
            const sessionId = yield* Seed.session(owner)
            yield* environments.bind({ sessionId, organizationId, spaceId }, version)
            return sessionId
          }),
        )
        const without = yield* Seed.session(owner)
        const version = versions[0]
        if (!version) return yield* Effect.die(new Error("no template was made"))
        const database = yield* Database.Service
        yield* database.db
          .update(Database.Schema.brain)
          .set({ hand: { placement: "remote", version } })
          .where(eq(Database.Schema.brain.id, brainId))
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
                const environments = Hands.layer.pipe(
                  Layer.provide(DurableRunner.layerMemory),
                  Layer.provide([MachineNetwork.layerNone, Bundles.layer]),
                  Layer.provide([
                    Signer.layerLocal,
                    Layer.succeed(HttpClient.HttpClient, TestProvider.executors(probes)),
                    TestSandboxEgress.layer,
                  ]),
                  Layer.provide(HandProvider.layer(probes.map((probe) => Effect.succeed(probe.provider)))),
                )
                return Layer.merge(
                  Host.cellLayer({ CELL_URL: "http://127.0.0.1:9" }, fixed, environments),
                  environments,
                )
              },
            ),
          ),
        ),
      ),
  )
})

describe("BrainHost host tokens", () => {
  it.effect("a host call checks the token's kind, brain and generation", () =>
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
          brain.authenticateHost(token).pipe(
            Effect.flip,
            Effect.map((error) => error._tag),
          ),
        )
        const host = yield* brain.authenticateHost(valid)
        yield* brain.refreshHostToken(host)
        return { failures, host }
      }).pipe(Effect.provide(cell("http://127.0.0.1:9")))
      expect(outcomes).toEqual({
        failures: ["UnauthorizedError", "ForbiddenError", "GenerationRetiredError"],
        host: { brainId, organizationId: subject.owner.organizationId, spaceId: subject.owner.spaceId, generation: 1 },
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

describe("BrainHost environments", () => {
  const recordingCell = Effect.fnUntraced(function* (status = 200) {
    const starts: Array<StartBody> = []
    const server = yield* serve(async (request) => {
      const payload = Schema.decodeUnknownSync(StartBody)(await request.json())
      starts.push(payload)
      return status === 200
        ? Response.json({ sessionId: payload.sessionId, harness: "opencode" })
        : Response.json({ _tag: "BrainRejectedError", message: "the cell refused" }, { status })
    })
    return { starts, url: server.url.origin }
  })
  const hostWith = Effect.fnUntraced(function* (cellUrl: string) {
    const keys = yield* Signature.generate("env")
    const probe = yield* TestProvider.make()
    const environments = yield* Layer.build(
      Layer.fresh(
        Hands.layer.pipe(
          Layer.provide(DurableRunner.layerMemory),
          Layer.provide([SandboxEgress.layerNone, MachineNetwork.layerNone, Bundles.layer]),
          Layer.provide([Signer.layerLocal, Layer.succeed(HttpClient.HttpClient, probe.executor)]),
        ),
      ).pipe(
        Layer.provide(HandProvider.layer([Effect.succeed(probe.provider)])),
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
      environments,
      yield* Layer.build(Host.cellLayer({ CELL_URL: cellUrl }, fixed, Layer.succeedContext(environments))),
    )
    return context
  })
  // oxlint-disable-next-line ren/no-comments -- The space names the hand, as Space.update would set it; a cell applies it at each start.
  const startOn = (
    context: Effect.Success<ReturnType<typeof hostWith>>,
    subject: Effect.Success<typeof seeded>,
    hand: Space.Hand,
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
          environment_template_id: hand.placement === "remote" ? hand.environmentTemplateId : null,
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
        hand,
      } satisfies Session.StartInput
      const placement = { organizationId: subject.owner.organizationId, spaceId: subject.owner.spaceId, brainId }
      yield* Context.get(context, Brains.Service).start(input, placement)
      yield* Brains.StartRun.execute({ input, placement, epoch: 0 }).pipe(Effect.provideContext(context))
    })

  const remote = (environmentTemplateId: MachineTemplate.ID) =>
    ({ placement: "remote", environmentTemplateId }) as const

  it.live("a remote hand gives the brain the chat's folder on it at every start; no hand gives none", () =>
    Effect.gen(function* () {
      const recording = yield* recordingCell()
      const host = yield* hostWith(recording.url)
      const subject = yield* seeded
      const environmentTemplateId = yield* Seed.environmentTemplate(subject.owner.organizationId)
      yield* startOn(host, subject, remote(environmentTemplateId))
      yield* startOn(host, subject, remote(environmentTemplateId))
      yield* startOn(host, yield* seeded, { placement: "none" })
      expect(recording.starts.map((input) => input.directory)).toEqual([
        `/workspace/${subject.sessionId}`,
        `/workspace/${subject.sessionId}`,
        undefined,
      ])
    }),
  )

  it.live("a cell applies its space's hand at each start: a chat moves to the template the space names now", () =>
    Effect.gen(function* () {
      const recording = yield* recordingCell()
      const host = yield* hostWith(recording.url)
      const subject = yield* seeded
      const database = yield* Database.Service
      const second = yield* Seed.environmentTemplate(subject.owner.organizationId)
      yield* startOn(host, subject, remote(yield* Seed.environmentTemplate(subject.owner.organizationId)))
      yield* startOn(host, subject, remote(second))
      const bound = yield* database.db
        .select({ template: Database.Schema.session_environment.environment_template_id })
        .from(Database.Schema.session_environment)
        .where(eq(Database.Schema.session_environment.session_id, subject.sessionId))
      expect([recording.starts.length, bound]).toEqual([2, [{ template: second }]])
    }),
  )

  it.live(
    "a shutdown run stops each brain of the space, destroys its hands, and reports what it could not confirm",
    () =>
      Effect.gen(function* () {
        const recording = yield* recordingCell()
        const host = yield* hostWith(recording.url)
        const subject = yield* seeded
        const database = yield* Database.Service
        const environments = Context.get(host, Hands.Service)
        const template = yield* Seed.environmentTemplate(subject.owner.organizationId)
        const chat = {
          sessionId: subject.sessionId,
          organizationId: subject.owner.organizationId,
          spaceId: subject.owner.spaceId,
        }
        yield* environments.bind(chat, Seed.version(template))
        yield* environments.access(chat, { _tag: "Remote" })
        yield* database.db
          .update(Database.Schema.space)
          .set({ shutdown_state: "running", shutdown_epoch: 1 })
          .where(eq(Database.Schema.space.id, subject.owner.spaceId))
        yield* Layer.build(SpaceShutdown.layer.pipe(Layer.provide(Layer.succeedContext(host))))
        const space = yield* database.db
          .select({ state: Database.Schema.space.shutdown_state, report: Database.Schema.space.shutdown_report })
          .from(Database.Schema.space)
          .where(eq(Database.Schema.space.id, subject.owner.spaceId))
          .pipe(
            Effect.map((rows) => rows.at(0)),
            Effect.repeat({ until: (row) => row?.state === null, schedule: Schedule.spaced("20 millis") }),
            Effect.timeout("10 seconds"),
          )
        const binding = (yield* database.db
          .select({ environmentId: Database.Schema.session_environment.environment_id })
          .from(Database.Schema.session_environment)
          .where(eq(Database.Schema.session_environment.session_id, subject.sessionId))).at(0)
        expect({ problems: space?.report?.problems, binding }).toEqual({
          problems: [`Brain ${Brain.ofSession(subject.sessionId)} runs in a cell, which Ren cannot shut down`],
          binding: { environmentId: null },
        })
      }),
  )
})
