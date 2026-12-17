import { describe, expect } from "bun:test"
import type { Space as SpaceSchema } from "@ren/schema/space"
import { Session } from "@ren/schema/session"
import { Template } from "@ren/schema/template"
import { TemplateInstall } from "@ren/schema/template-install"
import { ChannelInstall } from "@ren/schema/channel-install"
import { Database } from "@ren/db/database"
import { eq } from "drizzle-orm"
import { ConfigProvider, Context, Effect, Layer, Option, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { Agent } from "../src/agent.js"
import { AppProfiles } from "../src/app/profiles.js"
import { AppRegistry } from "../src/app/registry.js"
import { AppResolve } from "../src/app/resolve.js"
import { ChannelNotice } from "../src/channel-notice.js"
import { GitHubApp } from "../src/github-app.js"
import { PullRequest } from "../src/pull-request.js"
import { Task } from "../src/task.js"
import { TaskCard } from "../src/task-card.js"
import { TaskFiles } from "../src/task/files.js"
import type { Actor } from "../src/actor.js"
import { ChannelMappings } from "../src/channel-mappings.js"
import { ChannelProvider } from "../src/channel-provider.js"
import { Schedules } from "../src/schedules.js"
import { Space } from "../src/space.js"
import { Webhooks } from "../src/webhooks.js"
import { Memory } from "../src/memory.js"
import { SessionRunner } from "../src/session/runner.js"
import { TemplateCatalog } from "../src/template-catalog.js"
import { TemplateInstaller } from "../src/template-installer.js"
import { testEffect } from "./lib/effect.js"
import { FakeChannelProvider } from "./lib/fake-channel-provider.js"
import { InfraFixture } from "./lib/infra.js"
import { ProfilesFixture } from "./lib/profiles.js"
import { Seed } from "./lib/seed.js"

type Served = { readonly templates: ReadonlyArray<Template.Entry>; readonly unreadable?: ReadonlyArray<unknown> }
class CatalogFixture extends Context.Service<CatalogFixture, (batch: Served) => Effect.Effect<void>>()(
  "test/TemplateCatalog",
) {}
const source = Layer.effectContext(
  Effect.gen(function* () {
    let batch: Served = { templates: [] }
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: () =>
            Response.json({
              templates: [
                ...(batch.unreadable ?? []),
                ...batch.templates.map((entry) => Schema.encodeSync(Template.Entry)(entry)),
              ],
            }),
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    )
    const catalog = yield* Layer.build(
      TemplateCatalog.layer.pipe(
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              REN_TEMPLATE_CATALOG_URL: server.url.href,
              REN_TEMPLATE_CATALOG_TTL: "0 millis",
            }),
          ),
        ),
        Layer.provide(FetchHttpClient.layer),
      ),
    )
    return Context.add(catalog, CatalogFixture, (next) =>
      Effect.sync(() => {
        batch = next
      }),
    )
  }),
)
type Start = { readonly spaceId: string; readonly agentId: string | undefined; readonly text: string }
class Starts extends Context.Service<Starts, Array<Start>>()("test/Starts") {}
// oxlint-disable-next-line ren/no-comments -- The chats that installs start, recorded where InfraFixture's runner would drop them.
const runner = Layer.effectContext(
  Effect.gen(function* () {
    const base = yield* SessionRunner.Service
    const starts: Array<Start> = []
    return Context.add(
      Context.make(
        SessionRunner.Service,
        SessionRunner.Service.of({
          ...base,
          create: (owner, start, options) =>
            Effect.sync(() => {
              starts.push({
                spaceId: owner.spaceId,
                agentId: options?.agentId,
                text: start.initialMessage?.prompt.text ?? "",
              })
            }),
        }),
      ),
      Starts,
      starts,
    )
  }),
).pipe(Layer.provide(InfraFixture.runner))

const repositories = [
  { id: "101", name: "acme/web", private: true, anyoneCanWrite: false },
  { id: "102", name: "acme/api", private: true, anyoneCanWrite: false },
]

const it = testEffect(
  TemplateInstaller.layer.pipe(
    Layer.provideMerge(source),
    Layer.provideMerge(runner),
    Layer.provideMerge(
      Task.layer.pipe(
        Layer.provide([
          InfraFixture.runner,
          TaskCard.layerNone,
          ChannelNotice.layerLog,
          TaskFiles.layerNone,
          PullRequest.layer.pipe(Layer.provide(GitHubApp.layerNone)),
        ]),
      ),
    ),
    Layer.provideMerge(AppRegistry.layer),
    Layer.provideMerge(AppResolve.layer),
    Layer.provideMerge(
      InfraFixture.layer(
        ChannelProvider.layer(
          Effect.succeed([Option.some(FakeChannelProvider.make("github", repositories, [FakeChannelProvider.ready]))]),
        ),
      ),
    ),
  ),
)

const page = { page: 1, pageSize: 50 }

const template = (slug: string, fragment: Record<string, unknown>, listing: Record<string, unknown> = {}) =>
  Schema.decodeUnknownSync(Template.Entry)({
    slug,
    name: "Review Crew",
    description: "Reviews pull requests.",
    publisher: "ren",
    fragment,
    listing: { body: "A reviewer for pull requests.", ...listing },
  })

const standalone = (slug: string, extra: Record<string, unknown> = {}) =>
  template(slug, {
    agents: { reviewer: { description: "Reviews pull requests." } },
    factory: { agents: [{ agent: "reviewer", to: [] }] },
    ...extra,
  })

const input = (slug: string, destination: TemplateInstall.Input["destination"], agents?: ReadonlyArray<string>) =>
  Schema.decodeUnknownSync(TemplateInstall.Input)({
    slug,
    destination,
    ...(agents && { agents }),
  })

const agentsIn = Effect.fnUntraced(function* (actor: Actor.Info, spaceId: SpaceSchema.ID) {
  const agents = yield* Agent.Service
  return (yield* agents.list(actor, { spaceId, ...page })).items
})

const spacesWithSlug = Effect.fnUntraced(function* (actor: Actor.Info, slug: string) {
  const spaces = yield* Space.Service
  return (yield* spaces.list(actor, page)).items.filter((space) => space.slug === slug)
})

describe("TemplateInstaller", () => {
  it.live("previews and installs a template into a new space once, even when the approved request is retried", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const installer = yield* TemplateInstaller.Service
      const spaces = yield* Space.Service
      const o = yield* InfraFixture.org
      const entry = standalone("review-crew-new", { memory: { "review-crew/memory.md": "Review notes." } })
      yield* catalog({ templates: [entry] })

      const request = input(entry.slug, { kind: "new", name: "Review Space", slug: "review-space" })
      expect(yield* spacesWithSlug(o.admin, "review-space")).toHaveLength(0)

      const preview = yield* installer.preview(o.admin, request)
      expect(preview.problems).toEqual([])
      expect(preview.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ action: "create", kind: "space" }),
          expect.objectContaining({ action: "create", kind: "agent", name: "reviewer" }),
        ]),
      )
      expect(yield* spacesWithSlug(o.admin, "review-space")).toHaveLength(0)

      const approved = { ...request, digest: preview.digest }
      const receipt = yield* installer.apply(o.admin, approved)
      expect(receipt.created.map((item) => [item.kind, item.source ?? item.name])).toEqual([
        ["space", "Review Space"],
        ["agent", "reviewer"],
        ["factory", "Review Crew"],
      ])
      expect((yield* spaces.get(o.admin, receipt.spaceId)).slug).toBe("review-space")
      expect((yield* agentsIn(o.admin, receipt.spaceId)).filter((agent) => agent.name === "reviewer")).toHaveLength(1)

      const memory = yield* Memory.Service
      expect(yield* memory.list(o.admin, { spaceId: receipt.spaceId })).toEqual(["review-crew/memory.md"])
      expect((yield* Effect.flip(installer.apply(o.admin, approved)))._tag).toBe("Primitive.Conflict")
      expect(yield* spacesWithSlug(o.admin, "review-space")).toHaveLength(1)
      expect((yield* agentsIn(o.admin, receipt.spaceId)).filter((agent) => agent.name === "reviewer")).toHaveLength(1)
    }),
  )

  it.live("adds to an existing space without removing what is there", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const installer = yield* TemplateInstaller.Service
      const agents = yield* Agent.Service
      const o = yield* InfraFixture.org
      const existing = yield* agents.create(o.admin, {
        ownerSpaceId: o.home.id,
        name: "existing",
        isSubagent: false,
        settings: { permissions: [], references: [] },
      })
      const entry = standalone("review-crew-existing", {
        settings: { instructions: "Review gently." },
        memory: { "review-crew/memory.md": "Review notes." },
      })
      yield* catalog({ templates: [entry] })

      const request = input(entry.slug, { kind: "existing", spaceId: o.home.id }, ["reviewer"])
      const preview = yield* installer.preview(o.admin, request)
      expect(preview.problems).toEqual([])
      expect(preview.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ action: "create", kind: "agent", name: "reviewer" }),
          { action: "skip", kind: "factory", name: "Keep this space’s factory" },
          { action: "skip", kind: "settings", name: "Keep this space’s settings" },
          { action: "create", kind: "memory", name: "review-crew/memory.md" },
        ]),
      )

      const approved = { ...request, digest: preview.digest }
      const receipt = yield* installer.apply(o.admin, approved)
      expect(receipt.spaceId).toBe(o.home.id)
      expect(receipt.created.map((item) => [item.kind, item.source])).toEqual([["agent", "reviewer"]])

      const listed = yield* agentsIn(o.admin, o.home.id)
      expect(listed.filter((agent) => agent.name === "reviewer")).toHaveLength(1)
      expect(listed.some((agent) => agent.id === existing.id)).toBe(true)
    }),
  )

  it.live("installs a template again by sharing its app and keeping the space's files", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const installer = yield* TemplateInstaller.Service
      const database = yield* Database.Service
      const memory = yield* Memory.Service
      const spaces = yield* Space.Service
      const tools = (instructions: string) => ({
        "review-tools": {
          name: "Review Tools",
          description: "Review skills.",
          skills: { "review-diff": { type: "content", description: "Check a diff.", instructions } },
        },
      })
      const entry = standalone("review-crew-skills", {
        apps: tools("Read it."),
        memory: { "review-crew/notes.md": "Fresh" },
      })
      yield* catalog({ templates: [entry] })
      const install = Effect.fnUntraced(function* (actor: Actor.Info, spaceId: SpaceSchema.ID) {
        const request = input(entry.slug, { kind: "existing", spaceId }, ["reviewer"])
        const preview = yield* installer.preview(actor, request)
        expect(preview.problems).toEqual([])
        const receipt = yield* installer.apply(actor, { ...request, digest: preview.digest })
        return { preview, receipt }
      })
      const skillsOf = (slug: string | undefined) =>
        database.db
          .select({ skills: Database.Schema.app.skills })
          .from(Database.Schema.app)
          .where(eq(Database.Schema.app.slug, slug ?? ""))
          .pipe(Effect.map((rows) => Object.keys(rows.at(0)?.skills ?? {})))
      const named = (receipt: TemplateInstall.Receipt, kind: string) =>
        receipt.created.find((item) => item.kind === kind)?.name
      const shared = {
        action: "reuse" as const,
        kind: "app",
        name: "Review Tools",
        description: "Skills: review-diff. Another space has this app; Ren gives this space access to it.",
      }

      const o = yield* InfraFixture.org
      const first = yield* install(o.admin, o.home.id)
      expect(first.preview.changes).toContainEqual({
        action: "create",
        kind: "app",
        name: "Review Tools",
        description: "Skills: review-diff. Every agent in this space can use them.",
      })
      expect(named(first.receipt, "agent")).toBe("reviewer")
      expect(yield* skillsOf(named(first.receipt, "app"))).toEqual(["review-diff"])
      yield* memory.write(o.admin, { spaceId: o.home.id, path: "review-crew/notes.md", content: "Configured" })

      const again = yield* install(o.admin, o.home.id)
      expect(again.preview.changes).toContainEqual(shared)
      expect(again.preview.changes).toContainEqual({ action: "skip", kind: "memory", name: "review-crew/notes.md" })
      expect(named(again.receipt, "agent")).toBe("reviewer-2")
      expect(named(again.receipt, "app")).toBeUndefined()
      expect((yield* memory.read(o.admin, { spaceId: o.home.id, path: "review-crew/notes.md" })).content).toBe(
        "Configured",
      )

      const other = yield* spaces.create(o.admin, { name: "Review Two", slug: "review-two" })
      expect((yield* install(o.admin, other.id)).preview.changes).toContainEqual(shared)
      const reached = yield* ProfilesFixture.catalog(o.organizationId, other.id)
      expect(reached.catalog.skills.map((skill) => skill.slug)).toEqual(["review-diff"])

      const changed = standalone("review-crew-skills", { apps: tools("Read it twice.") })
      yield* catalog({ templates: [changed] })
      const newer = yield* install(o.admin, o.home.id)
      expect(yield* skillsOf(named(newer.receipt, "app"))).toEqual(["review-diff-2"])
    }),
  )

  it.live("creates the onboarding tasks for the installed agent, without starting them", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const installer = yield* TemplateInstaller.Service
      const tasks = yield* Task.Service
      const o = yield* InfraFixture.org
      const entry = Schema.decodeUnknownSync(Template.Entry)({
        ...Schema.encodeSync(Template.Entry)(
          standalone("review-crew-onboarding", { agents: { writer: {}, reviewer: {} } }),
        ),
        onboarding: {
          "review-mode": {
            title: "Choose when to review",
            agent: "reviewer",
            description: "Ask whether to review automatically or on mention, then update the repository binding.",
          },
          "write-mode": { title: "Choose how to write", agent: "writer", description: "Ask about style." },
        },
      })
      yield* catalog({ templates: [entry] })
      const request = Schema.decodeUnknownSync(TemplateInstall.Input)({
        slug: entry.slug,
        destination: { kind: "existing", spaceId: o.home.id },
        agents: ["writer", "reviewer"],
        names: { reviewer: "critic" },
      })

      const preview = yield* installer.preview(o.admin, request)
      expect(preview.changes).toContainEqual({ action: "create", kind: "agent", name: "critic", source: "reviewer" })
      expect(preview.changes).toContainEqual({
        action: "create",
        kind: "task",
        name: "Choose when to review",
        description: "Onboarding for critic. critic goes through it with you after the install.",
      })
      const receipt = yield* installer.apply(o.admin, { ...request, digest: preview.digest })
      const agentId = receipt.created.find((item) => item.kind === "agent" && item.source === "reviewer")?.id
      expect(receipt.onboardingSessionId).toBeDefined()
      expect(yield* Starts).toEqual([
        {
          spaceId: o.home.id,
          agentId,
          text: expect.stringMatching(
            /Onboard me to the Review Crew template[\s\S]*Choose when to review[\s\S]*Choose how to write/u,
          ),
        },
      ])
      const taskId = receipt.created.find((item) => item.kind === "task" && item.source === "review-mode")?.id
      if (!taskId) throw new Error("No onboarding task in the receipt")

      const task = yield* tasks.get(o.admin, taskId)
      expect(task).toMatchObject({
        title: "Choose when to review",
        description: entry.onboarding["review-mode"]?.description,
        agentId,
        session: null,
      })
    }),
  )

  it.live("installs for the person an agent works for, as that person may", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const installer = yield* TemplateInstaller.Service
      const agents = yield* Agent.Service
      const o = yield* InfraFixture.org
      const ren = yield* agents.create(o.admin, {
        ownerSpaceId: o.home.id,
        name: "concierge",
        isSubagent: false,
        settings: { permissions: [], references: [] },
      })
      const entry = standalone("review-crew-by-agent")
      yield* catalog({ templates: [entry] })
      const request = input(entry.slug, { kind: "existing", spaceId: o.home.id }, ["reviewer"])
      const actor = {
        ...o.admin,
        agent: { agentId: ren.id, sessionId: Session.ID.create(), spaceId: o.home.id, fence: null },
      }

      const preview = yield* installer.preview(actor, request)
      expect(preview.problems).toEqual([])
      const receipt = yield* installer.apply(actor, { ...request, digest: preview.digest })
      expect(receipt.created.map((item) => [item.kind, item.source])).toEqual([["agent", "reviewer"]])

      const outsider = yield* Seed.actor(o.organizationId, "member")
      const denied = yield* Effect.flip(installer.preview({ ...outsider, agent: actor.agent }, request))
      expect(denied._tag).toBe("Primitive.Forbidden")
    }),
  )

  it.live("refuses a destination the actor cannot write, before installing anything", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const installer = yield* TemplateInstaller.Service
      const o = yield* InfraFixture.org
      const outsider = yield* Seed.actor(o.organizationId, "member")
      const stranger = yield* Seed.actor(yield* Seed.organization(), "admin")
      const entry = standalone("review-crew-permissions")
      yield* catalog({ templates: [entry] })

      const request = input(entry.slug, { kind: "existing", spaceId: o.home.id }, ["reviewer"])
      const denied = yield* Effect.flip(installer.preview(outsider, request))
      expect(denied._tag).toBe("Primitive.Forbidden")

      const hidden = yield* Effect.flip(installer.preview(stranger, request))
      expect(hidden._tag).toBe("Primitive.NotFound")

      const preview = yield* installer.preview(o.admin, request)
      const deniedApply = yield* Effect.flip(installer.apply(outsider, { ...request, digest: preview.digest }))
      expect(deniedApply._tag).toBe("Primitive.Forbidden")
      expect((yield* agentsIn(o.admin, o.home.id)).filter((agent) => agent.name === "reviewer")).toHaveLength(0)
    }),
  )

  it.live("a catalog update under the same slug invalidates an approved digest", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const installer = yield* TemplateInstaller.Service
      const o = yield* InfraFixture.org
      const entry = standalone("review-crew-stale")
      yield* catalog({ templates: [entry] })

      const request = input(entry.slug, { kind: "existing", spaceId: o.home.id }, ["reviewer"])
      const first = yield* installer.preview(o.admin, request)

      const updated = standalone(entry.slug, {
        schedules: {
          review: {
            agent: "reviewer",
            cron: "0 9 * * 1-5",
            timeZone: "UTC",
            message: "Review the open pull requests.",
            enabled: false,
          },
        },
      })
      yield* catalog({ templates: [updated] })

      const second = yield* installer.preview(o.admin, request)
      expect(second.digest).not.toBe(first.digest)

      const stale = yield* Effect.flip(installer.apply(o.admin, { ...request, digest: first.digest }))
      expect(stale._tag).toBe("Primitive.Conflict")
      expect((yield* agentsIn(o.admin, o.home.id)).filter((agent) => agent.name === "reviewer")).toHaveLength(0)

      const receipt = yield* installer.apply(o.admin, {
        ...request,
        digest: second.digest,
      })
      expect(receipt.created.some((item) => item.kind === "agent" && item.source === "reviewer")).toBe(true)
    }),
  )

  it.live(
    "turns on the schedules and webhooks the person starts, and refuses a webhook that needs its secret first",
    () =>
      Effect.gen(function* () {
        const catalog = yield* CatalogFixture
        const installer = yield* TemplateInstaller.Service
        const schedules = yield* Schedules.Service
        const webhooks = yield* Webhooks.Service
        const o = yield* InfraFixture.org
        const hook = (signature: Record<string, unknown>) => ({
          agent: "reviewer",
          message: "Review {{request.body}}.",
          signature,
        })
        const entry = standalone("review-crew-start", {
          schedules: {
            morning: { agent: "reviewer", cron: "0 9 * * 1-5", timeZone: "UTC", message: "Review.", enabled: false },
            evening: { agent: "reviewer", cron: "0 17 * * 1-5", timeZone: "UTC", message: "Review.", enabled: false },
          },
          webhooks: {
            open: hook({ kind: "none" }),
            signed: hook({ kind: "hmac", header: "x-signature", encoding: "hex" }),
          },
        })
        yield* catalog({ templates: [entry] })
        const destination = { kind: "new", name: "Started Space", slug: "started-space" } as const
        const request = (start: TemplateInstall.Input["start"]) =>
          Schema.decodeUnknownSync(TemplateInstall.Input)({ slug: entry.slug, destination, start })

        const refused = yield* installer.preview(o.admin, request({ webhooks: ["signed"] }))
        expect(refused.problems).toEqual([
          {
            code: "webhook-secret",
            subject: "signed",
            message: "Webhook “signed” needs its signing secret first. Turn it on after the install.",
          },
        ])
        expect(
          refused.changes
            .filter((change) => change.kind === "webhook" || change.kind === "schedule")
            .map((change) => [change.name, change.startable]),
        ).toEqual([
          ["morning", true],
          ["evening", true],
          ["open", true],
          ["signed", false],
        ])

        const approved = request({ schedules: ["morning"], webhooks: ["open"] })
        const preview = yield* installer.preview(o.admin, approved)
        expect(preview.problems).toEqual([])
        const receipt = yield* installer.apply(o.admin, { ...approved, digest: preview.digest })
        const idOf = (source: string) => receipt.created.find((item) => item.source === source)?.id ?? ""
        expect((yield* schedules.get(o.admin, idOf("morning"))).status).toBe("active")
        expect((yield* schedules.get(o.admin, idOf("evening"))).status).toBe("paused")
        expect((yield* webhooks.get(o.admin, idOf("open"))).mode).toBe("live")
        expect((yield* webhooks.get(o.admin, idOf("signed"))).mode).toBe("listening")
      }),
  )

  it.live("adds the managed apps a template uses, and gives a new space the accounts connected for it", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const installer = yield* TemplateInstaller.Service
      const registry = yield* AppRegistry.Service
      const appProfiles = yield* AppProfiles.Service
      const database = yield* Database.Service
      const o = yield* InfraFixture.org
      const published = yield* registry.publish({
        apps: [
          Schema.decodeUnknownSync(AppRegistry.Publication)({
            slug: "credits-search",
            name: "Credits Search",
            description: "Search the web on Ren credits",
            mcps: {
              personal: {
                name: "Personal Search",
                description: "Search with a connected account",
                transport: { type: "remote", url: "https://search.example.com/mcp" },
                auth: { type: "oauth", tokenEndpointAuth: "client_secret_basic" },
                requiredCredentials: [],
              },
              search: {
                name: "Search",
                description: "Search",
                transport: { type: "managed", server: "search" },
                auth: { type: "none" },
                requiredCredentials: [],
              },
            },
            listing: {},
          }),
          Schema.decodeUnknownSync(AppRegistry.Publication)({
            slug: "github",
            name: "GitHub",
            description: "Work with repositories",
            listing: {},
          }),
          Schema.decodeUnknownSync(AppRegistry.Publication)({
            slug: "design-tool",
            name: "Design Tool",
            description: "Edit design files",
            mcps: {
              design: {
                name: "Design",
                description: "Design",
                transport: { type: "remote", url: "https://design.example.com/mcp" },
                auth: { type: "none" },
                requiredCredentials: [],
              },
            },
            listing: {},
          }),
        ],
      })
      expect(yield* TemplateCatalog.appsOf(database, ["design-tool", "github", "unlisted", "credits-search"])).toEqual([
        { slug: "design-tool", name: "Design Tool", icon: null, access: "sign-in" },
        { slug: "credits-search", name: "Credits Search", icon: null, access: "credits" },
      ])
      const entry = standalone("review-crew-apps", { uses: { apps: ["credits-search", "design-tool"] } })
      yield* catalog({ templates: [entry] })
      const request = input(entry.slug, { kind: "new", name: "Apps Space", slug: "apps-space" })

      const blocked = yield* installer.preview(o.admin, request)
      expect(blocked.problems).toEqual([
        {
          code: "app-account",
          subject: "design-tool",
          message: "Registry app “design-tool” needs a connected account.",
        },
      ])
      expect(
        blocked.changes.filter((change) => change.kind === "app").map((change) => [change.action, change.name]),
      ).toEqual([
        ["create", "credits-search"],
        ["skip", "design-tool"],
      ])

      const designId = published.apps.find((app) => app.slug === "design-tool")?.appId
      if (!designId) return yield* Effect.die(new Error("design-tool was not published"))
      yield* appProfiles.create(o.admin, {
        appId: designId,
        name: "My design account",
        slug: "my-design",
        kind: "shared",
        spaceIds: [],
      })
      const preview = yield* installer.preview(o.admin, request)
      expect(preview.problems).toEqual([])

      const receipt = yield* installer.apply(o.admin, { ...request, digest: preview.digest })
      expect(receipt.created.filter((item) => item.kind === "app-account").map((item) => item.source)).toEqual([
        "credits-search",
      ])
      const reached = yield* appProfiles.reachable({
        organizationId: o.admin.organizationId,
        spaceId: Option.some(receipt.spaceId),
      })
      expect(reached.map((profile) => profile.appSlug).toSorted()).toEqual(["credits-search", "design-tool"])
    }),
  )

  it.live("shows compatible apps without requesting their accounts or linking channels at install", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const templates = yield* TemplateCatalog.Service
      const installer = yield* TemplateInstaller.Service
      const registry = yield* AppRegistry.Service
      const o = yield* InfraFixture.org
      yield* registry.publish({
        apps: ["board", "notes"].map((slug) =>
          Schema.decodeUnknownSync(AppRegistry.Publication)({
            slug,
            name: slug,
            description: "Read project updates",
            icon: `https://example.com/${slug}.png`,
            listing: {},
          }),
        ),
      })
      const entry = template(
        "briefs",
        { agents: { writer: { description: "Summarize progress." } }, uses: { apps: ["board"] } },
        { worksWith: { board: "Board", notes: "Notes", slack: "Slack" } },
      )
      yield* catalog({ templates: [entry] })
      const detail = yield* templates.detail(entry.slug)
      expect(detail.apps.map((app) => app.icon)).toEqual([
        "https://example.com/board.png",
        "https://example.com/notes.png",
      ])
      expect(detail.listing.worksWith?.slack).toBe("Slack")
      const request = input(entry.slug, { kind: "new", name: "Briefs", slug: "briefs" })
      const preview = yield* installer.preview(o.admin, request)
      expect(preview.problems).toEqual([])
      const receipt = yield* installer.apply(o.admin, { ...request, digest: preview.digest })
      expect(receipt.created.filter((item) => item.kind === "app-account").map((item) => item.source)).toEqual([
        "board",
      ])
      expect(receipt.created.some((item) => item.kind === "channel")).toBe(false)
    }),
  )

  it.live("lists the entries Ren can read when the catalog has one it cannot", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const templates = yield* TemplateCatalog.Service
      const entry = standalone("review-crew-readable")
      const newer = { ...Schema.encodeSync(Template.Entry)(standalone("review-crew-newer")), artifacts: {} }
      yield* catalog({ templates: [entry, entry], unreadable: [newer, { kind: "artifact", slug: "site" }] })

      expect((yield* templates.list()).map((item) => [item.kind, item.slug])).toEqual([["space", entry.slug]])
      expect((yield* Effect.flip(templates.get("review-crew-newer")))._tag).toBe("Primitive.NotFound")
    }),
  )

  it.live("refuses a withdrawn listing before installing anything", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const installer = yield* TemplateInstaller.Service
      const o = yield* InfraFixture.org
      const entry = standalone("review-crew-withdrawn")
      yield* catalog({ templates: [entry] })

      const request = input(entry.slug, { kind: "existing", spaceId: o.home.id }, ["reviewer"])
      const preview = yield* installer.preview(o.admin, request)
      yield* catalog({ templates: [] })

      const withdrawnPreview = yield* Effect.flip(installer.preview(o.admin, request))
      expect(withdrawnPreview._tag).toBe("Primitive.NotFound")

      const withdrawnApply = yield* Effect.flip(installer.apply(o.admin, { ...request, digest: preview.digest }))
      expect(withdrawnApply._tag).toBe("Primitive.NotFound")
      expect((yield* agentsIn(o.admin, o.home.id)).filter((agent) => agent.name === "reviewer")).toHaveLength(0)
    }),
  )

  it.live("installs without GitHub connected when the install skips the template's channels", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const installer = yield* TemplateInstaller.Service
      const o = yield* InfraFixture.org
      const entry = template("code-review-chat-only", {
        agents: { reviewer: { description: "Reviews pull requests." } },
        channels: {
          repository: {
            kind: "github",
            purpose: "Review pull requests.",
            agent: "reviewer",
            triggers: { pull_request_ready: {} },
          },
        },
      })
      yield* catalog({ templates: [entry] })
      const request = Schema.decodeUnknownSync(TemplateInstall.Input)({
        slug: entry.slug,
        destination: { kind: "new", name: "Chat Reviews", slug: "chat-reviews" },
        chatOnly: true,
      })

      const preview = yield* installer.preview(o.admin, request)
      expect(preview.problems).toEqual([])
      expect(preview.changes).toContainEqual({ action: "skip", kind: "channel", name: "repository" })

      const receipt = yield* installer.apply(o.admin, { ...request, digest: preview.digest })
      expect(receipt.created.map((item) => [item.kind, item.source ?? item.name])).toEqual([
        ["space", "Chat Reviews"],
        ["agent", "reviewer"],
      ])
    }),
  )

  it.live("needs GitHub connected, and links every repository the person chooses to the template's channel", () =>
    Effect.gen(function* () {
      const catalog = yield* CatalogFixture
      const installer = yield* TemplateInstaller.Service
      const mappings = yield* ChannelMappings.Service
      const database = yield* Database.Service
      const o = yield* InfraFixture.org
      const entry = template("code-review-many", {
        agents: { reviewer: { description: "Reviews pull requests." } },
        channels: {
          repository: {
            kind: "github",
            purpose: "Review pull requests.",
            agent: "reviewer",
            triggers: { pull_request_ready: {} },
          },
        },
      })
      yield* catalog({ templates: [entry] })
      const installId = ChannelInstall.ID.create()
      const request = Schema.decodeUnknownSync(TemplateInstall.Input)({
        slug: entry.slug,
        destination: { kind: "new", name: "Reviews", slug: "reviews" },
        bindings: { repository: { installId, places: ["101", "102"] } },
      })
      expect((yield* installer.preview(o.admin, request)).problems).toEqual([
        { code: "channel-connect", subject: "github", message: "Connect GitHub before you add the template." },
        { code: "channel-install", subject: "repository", message: "Connect GitHub before choosing a destination." },
      ])
      yield* database.db.insert(Database.Schema.channel_install).values({
        id: installId,
        organization_id: o.organizationId,
        provider: "github",
        workspace: `W${crypto.randomUUID()}`,
        name: "acme",
      })

      const preview = yield* installer.preview(o.admin, request)
      expect(preview.problems).toEqual([])
      expect(preview.changes.filter((change) => change.kind === "channel").map((change) => change.name)).toEqual([
        "acme/web",
        "acme/api",
      ])

      const receipt = yield* installer.apply(o.admin, { ...request, digest: preview.digest })
      const linked = (yield* mappings.list(o.admin, { page: 1, pageSize: 100 })).items.filter(
        (mapping) => mapping.space.id === receipt.spaceId,
      )
      expect(linked.map((mapping) => mapping.place).toSorted()).toEqual(["101", "102"])
    }),
  )
})
