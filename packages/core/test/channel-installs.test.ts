import { afterAll, describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { AgentMembership } from "@ren/schema/agent-membership"
import { Auth } from "@ren/schema/auth"
import { ChannelInstall } from "@ren/schema/channel-install"
import { Session } from "@ren/schema/session"
import { Testing } from "@ren/db/testing"
import { and, eq } from "drizzle-orm"
import { ConfigProvider, Effect, Layer, Option, Redacted } from "effect"
import { FetchHttpClient } from "effect/http"
import { Access } from "../src/access.js"
import type { Actor } from "../src/actor.js"
import { ChannelInstalls } from "../src/channel-installs.js"
import { ChannelProvider } from "../src/channel-provider.js"
import { GitHub } from "../src/channel-provider/github.js"
import { Slack } from "../src/channel-provider/slack.js"
import { ChannelSecrets } from "../src/channel-secrets.js"
import { EgressControl } from "../src/egress-control.js"
import { Envelope } from "../src/envelope.js"
import { GitHubAccounts } from "../src/github-accounts.js"
import { GitHubApp } from "../src/github-app.js"
import { PersonCredentials } from "../src/person-credentials.js"
import { SlackApp } from "../src/slack-app.js"
import { testEffect } from "./lib/effect.js"
import { GitHubServer } from "./lib/github-server.js"
import { Seed } from "./lib/seed.js"
import { SlackServer } from "./lib/slack-server.js"
import { Onboarding } from "../src/onboarding.js"

const github = GitHubServer.start()
const slack = SlackServer.start()
afterAll(() => {
  github.stop()
  slack.stop()
})

const settings = (overrides: Record<string, string> = {}) =>
  ConfigProvider.layer(
    ConfigProvider.fromUnknown({
      ...GitHubServer.config(github.url, overrides),
      ...SlackServer.config(slack.url),
      ENVELOPE_KEYS: JSON.stringify([
        { id: "local:test", key: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url") },
      ]),
    }),
  )

const it = testEffect(
  ChannelInstalls.layer.pipe(
    Layer.provideMerge(Onboarding.layer),
    Layer.provideMerge(
      Layer.mergeAll(ChannelProvider.layer(Effect.all([GitHub.provider, Slack.provider])), Access.layer),
    ),
    Layer.provideMerge(GitHubAccounts.layer),
    Layer.provideMerge(Layer.mergeAll(GitHubApp.layer, SlackApp.layer)),
    Layer.provideMerge(
      Layer.mergeAll(PersonCredentials.layer, ChannelSecrets.layer).pipe(
        Layer.provideMerge(Layer.mergeAll(Envelope.layerLocal, EgressControl.layerNone)),
      ),
    ),
    Layer.provideMerge(Testing.layer),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(settings()),
  ),
)

const installation = (login: string) => {
  const id = String(Math.floor(Math.random() * 1e9))
  github.installations.set(id, login)
  return id
}

const authorized = (...installations: ReadonlyArray<string>) => {
  const code = `code-${crypto.randomUUID()}`
  github.users.set(code, installations)
  return code
}

const started = Effect.fnUntraced(function* (actor: Actor.Info) {
  const installs = yield* ChannelInstalls.Service
  const redirect = yield* installs.start(actor, { provider: "github" })
  const url = new URL(redirect.redirectUrl)
  return url.searchParams.get("state") ?? ""
})

const finish = Effect.fnUntraced(function* (state: string, query: Record<string, string>) {
  const installs = yield* ChannelInstalls.Service
  const database = yield* Database.Service
  const starter = (yield* database.db
    .select({ userId: Database.Schema.channel_install_state.initiator_user_id })
    .from(Database.Schema.channel_install_state)
    .where(eq(Database.Schema.channel_install_state.state, state))).at(0)?.userId
  return yield* installs.complete("github", { state, setup_action: "install", ...query }, Option.fromNullishOr(starter))
})

const startedExisting = Effect.fnUntraced(function* (actor: Actor.Info, workspace?: string) {
  const installs = yield* ChannelInstalls.Service
  const redirect = yield* installs.start(actor, {
    provider: "github",
    existing: true,
    ...(workspace && { workspace }),
  })
  const url = new URL(redirect.redirectUrl)
  expect(`${url.origin}${url.pathname}`).toBe(`${github.url}/login/oauth/authorize`)
  return url.searchParams.get("state") ?? ""
})

const member = Effect.fnUntraced(function* (role = "member") {
  const organizationId = yield* Seed.organization()
  return yield* Seed.actor(organizationId, role)
})

describe("ChannelInstalls.requestConnect", () => {
  it.live("asks for a link in the agent's own space, with an agent of that space and the provider's triggers", () =>
    Effect.gen(function* () {
      const installs = yield* ChannelInstalls.Service
      const person = yield* member()
      const spaceId = yield* Seed.space(person.organizationId)
      const elsewhere = yield* Seed.space(person.organizationId)
      const reviewer = yield* Seed.agent({ organizationId: person.organizationId, spaceId }, "reviewer", {
        isSubagent: false,
      })
      const outside = yield* Seed.agent({ organizationId: person.organizationId, spaceId: elsewhere }, "other", {
        isSubagent: false,
      })
      const agent = { ...person, agent: { agentId: reviewer, sessionId: Session.ID.create(), spaceId, fence: null } }
      const triggers = [
        { id: "issue_opened" },
        { id: "pull_request_ready" },
        { id: "pull_request_merged" },
        { id: "release_published" },
        { id: "tag_created" },
        { id: "deployment_succeeded" },
      ]

      expect(yield* installs.requestConnect(agent, { provider: "github", agentId: reviewer, triggers })).toEqual({
        provider: "github",
        spaceId,
        agentId: reviewer,
        triggers,
      })
      expect((yield* Effect.flip(installs.requestConnect(person, { provider: "github" })))._tag).toBe(
        "Primitive.Forbidden",
      )
      expect((yield* Effect.flip(installs.requestConnect(agent, { provider: "github", agentId: outside })))._tag).toBe(
        "Primitive.NotFound",
      )
      const shared = yield* Seed.agent({ organizationId: person.organizationId, spaceId: elsewhere }, "shared", {
        isSubagent: false,
      })
      const database = yield* Database.Service
      yield* database.db
        .insert(Database.Schema.agent_membership)
        .values({ id: AgentMembership.ID.create(), space_id: spaceId, agent_id: shared })
      expect(yield* installs.requestConnect(agent, { provider: "github", agentId: shared })).toEqual({
        provider: "github",
        spaceId,
        agentId: shared,
        triggers: [],
      })
      const subagent = yield* Seed.agent({ organizationId: person.organizationId, spaceId }, "helper", {
        isSubagent: true,
      })
      expect((yield* Effect.flip(installs.requestConnect(agent, { provider: "github", agentId: subagent })))._tag).toBe(
        "Primitive.NotFound",
      )
      expect(
        (yield* Effect.flip(installs.requestConnect(agent, { provider: "github", triggers: [{ id: "push" }] })))._tag,
      ).toBe("Primitive.Invalid")
    }),
  )
})

describe("ChannelInstalls with GitHub", () => {
  it.live("an installer cannot link a GitHub account owned by another Ren user", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const actor = yield* member()
      const other = yield* Seed.user()
      const id = installation("acme")
      const code = authorized(id)
      yield* database.db.insert(Database.Schema.account).values({
        id: Auth.AccountID.create(),
        providerId: "github",
        accountId: String(7000 + code.length),
        userId: other.id,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      expect(yield* finish(yield* started(actor), { installation_id: id, code })).toMatchObject({ ok: false })
      expect(
        yield* database.db
          .select()
          .from(Database.Schema.credential)
          .where(eq(Database.Schema.credential.user_id, actor.userId)),
      ).toEqual([])
    }),
  )

  it.live(
    "an installer whose Ren account links another GitHub account keeps that link, and Ren stores no install or token",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const installs = yield* ChannelInstalls.Service
        const actor = yield* member()
        yield* database.db.insert(Database.Schema.account).values({
          id: Auth.AccountID.create(),
          providerId: "github",
          accountId: "1",
          userId: actor.userId,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        const id = installation("acme")
        expect(yield* finish(yield* started(actor), { installation_id: id, code: authorized(id) })).toEqual({
          ok: false,
          reason: `${GitHubAccounts.conflicts.other} Ren did not connect the installation; it stays on GitHub until you remove it there.`,
        })
        expect(
          yield* database.db
            .select({ accountId: Database.Schema.account.accountId })
            .from(Database.Schema.account)
            .where(eq(Database.Schema.account.userId, actor.userId)),
        ).toEqual([{ accountId: "1" }])
        expect((yield* installs.list(actor, { page: 1, pageSize: 50 })).items).toEqual([])
        expect(
          yield* database.db
            .select()
            .from(Database.Schema.credential)
            .where(eq(Database.Schema.credential.user_id, actor.userId)),
        ).toEqual([])
      }),
  )

  it.live(
    "connecting an existing installation offers only installations the person owns that no other Ren organization holds, and connects the only one",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const installs = yield* ChannelInstalls.Service
        const actor = yield* member()
        const other = yield* member()
        const owned = installation("acme")
        const notOwned = installation("other-org")
        const someoneElses = installation("someone")
        const taken = installation("taken")
        github.personal.set(someoneElses, 1)
        yield* database.db.insert(Database.Schema.channel_install).values({
          id: ChannelInstall.ID.create(),
          organization_id: other.organizationId,
          provider: "github",
          workspace: taken,
          name: "taken",
          installed_by: other.userId,
        })
        const code = authorized(owned, notOwned, someoneElses, taken)
        github.roles.set(`${code} other-org`, "member")
        expect(yield* finish(yield* startedExisting(actor), { code })).toEqual({
          ok: true,
          provider: "github",
          name: "acme",
        })
        expect((yield* installs.list(actor, { page: 1, pageSize: 50 })).items.map((item) => item.workspace)).toEqual([
          owned,
        ])
        expect(
          yield* database.db
            .select({ providerId: Database.Schema.account.providerId })
            .from(Database.Schema.account)
            .where(eq(Database.Schema.account.userId, actor.userId)),
        ).toEqual([{ providerId: "github" }])
      }),
  )

  it.live("with several free installations Ren asks which one to connect, and connects the one the person picks", () =>
    Effect.gen(function* () {
      const installs = yield* ChannelInstalls.Service
      const actor = yield* member()
      const organization = installation("acme")
      const personal = installation("ana")
      const reach = () => {
        const code = authorized(organization, personal)
        github.profiles.set(code, { id: 4242, login: "ana" })
        return code
      }
      github.personal.set(personal, 4242)
      expect(yield* finish(yield* startedExisting(actor), { code: reach() })).toEqual({
        ok: false,
        reason: "Pick the installation to connect.",
        choices: [
          { workspace: organization, name: "acme" },
          { workspace: personal, name: "ana" },
        ],
      })
      expect((yield* installs.list(actor, { page: 1, pageSize: 50 })).items).toEqual([])
      expect(yield* finish(yield* startedExisting(actor, personal), { code: reach() })).toEqual({
        ok: true,
        provider: "github",
        name: "ana",
      })
      expect((yield* installs.list(actor, { page: 1, pageSize: 50 })).items.map((item) => item.workspace)).toEqual([
        personal,
      ])
    }),
  )

  it.live(
    "a member who can reach an organization's installation but does not own it cannot connect it, even by naming it in the callback",
    () =>
      Effect.gen(function* () {
        const installs = yield* ChannelInstalls.Service
        const actor = yield* member()
        const id = installation("acme")
        const asMember = () => {
          const code = authorized(id)
          github.roles.set(`${code} acme`, "member")
          return code
        }
        expect(yield* finish(yield* started(actor), { installation_id: id, code: asMember() })).toEqual({
          ok: false,
          reason:
            "Only an owner of this GitHub account can connect it to Ren. If you are one, the GitHub App needs the Members (read) organization permission.",
        })
        expect(yield* finish(yield* startedExisting(actor), { code: asMember() })).toEqual({
          ok: false,
          reason:
            "None of the GitHub installations you own is free to connect. Install Ren there, or disconnect it in the Ren organization that has it.",
        })
        expect((yield* installs.list(actor, { page: 1, pageSize: 50 })).items).toEqual([])
      }),
  )

  it.live(
    "with no Ren session in the browser, Ren accepts an install only from the GitHub account linked to the person who started it",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const installs = yield* ChannelInstalls.Service
        const actor = yield* member()
        const id = installation("acme")
        const approvedBy = (githubId: number) => {
          const code = authorized(id)
          github.profiles.set(code, { id: githubId, login: "approver" })
          return code
        }
        const unsigned = (code: string) =>
          Effect.flatMap(started(actor), (state) =>
            installs.complete("github", { state, setup_action: "install", installation_id: id, code }, Option.none()),
          )
        expect(yield* unsigned(approvedBy(Math.floor(Math.random() * 1e9)))).toEqual({
          ok: false,
          reason: "Sign in to Ren in this browser, then start the install again.",
        })
        expect((yield* installs.list(actor, { page: 1, pageSize: 50 })).items).toEqual([])
        expect(
          yield* database.db
            .select()
            .from(Database.Schema.account)
            .where(eq(Database.Schema.account.userId, actor.userId)),
        ).toEqual([])
        expect(
          yield* database.db
            .select()
            .from(Database.Schema.credential)
            .where(eq(Database.Schema.credential.user_id, actor.userId)),
        ).toEqual([])
        const own = Math.floor(Math.random() * 1e9)
        yield* database.db.insert(Database.Schema.account).values({
          id: Auth.AccountID.create(),
          providerId: "github",
          accountId: String(own),
          userId: actor.userId,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        expect(yield* unsigned(approvedBy(own))).toMatchObject({ ok: true })
      }),
  )

  it.live(
    "start sends the person to the App's install page with a one-time state; the callback stores the install and completes github.connected",
    () =>
      Effect.gen(function* () {
        const installs = yield* ChannelInstalls.Service
        const actor = yield* member()
        const redirect = yield* installs.start(actor, { provider: "github" })
        const url = new URL(redirect.redirectUrl)
        expect(`${url.origin}${url.pathname}`).toBe(`${github.url}/apps/ren-test/installations/new`)
        const state = url.searchParams.get("state") ?? ""
        const id = installation("acme")
        const code = authorized(id)
        expect(yield* finish(state, { installation_id: id, code })).toEqual({
          ok: true,
          provider: "github",
          name: "acme",
        })
        expect(yield* finish(state, { installation_id: id, code })).toEqual({
          ok: false,
          reason: "This install link was already used, or Ren did not make it. Start the install again.",
        })
        expect((yield* installs.list(actor, { page: 1, pageSize: 50 })).items).toMatchObject([
          { provider: "github", workspace: id, name: "acme", installedBy: { id: actor.userId, name: "Ada" } },
        ])
        expect(
          (yield* Effect.flatMap(Onboarding.Service, (onboarding) => onboarding.get(actor))).organization.steps.find(
            (state) => state.step === Onboarding.steps.organization.githubConnected,
          )?.completedAt,
        ).not.toBeNull()
      }),
  )

  it.live(
    "the install links the installer's GitHub account and keeps their sealed token as their GITHUB credential",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const envelope = yield* Envelope.Service
        const actor = yield* member()
        const id = installation("acme")
        const code = authorized(id)
        yield* finish(yield* started(actor), { installation_id: id, code })
        const login = `person-${code.slice(-6)}`
        expect(
          yield* database.db
            .select({ providerId: Database.Schema.account.providerId, accountId: Database.Schema.account.accountId })
            .from(Database.Schema.account)
            .where(eq(Database.Schema.account.userId, actor.userId)),
        ).toEqual([{ providerId: "github", accountId: String(7000 + code.length) }])
        const credential = (yield* database.db
          .select()
          .from(Database.Schema.credential)
          .where(eq(Database.Schema.credential.user_id, actor.userId))).at(0)
        expect(credential).toMatchObject({
          owner: "person",
          organization_id: actor.organizationId,
          label: "GITHUB",
          type: "oauth",
          name: login,
          provider_account_id: String(7000 + code.length),
          hosts: ["api", "", "codeload", "uploads"].map((sub) =>
            [sub, new URL(github.url).hostname].filter(Boolean).join("."),
          ),
        })
        if (!credential) return yield* Effect.die(new Error("No credential"))
        expect(JSON.stringify(credential.value)).not.toContain(`user:${code}`)
        const opened = yield* envelope.open(credential.value, {
          organizationId: actor.organizationId,
          kind: "credential",
          id: credential.id,
        })
        expect(JSON.parse(Redacted.value(opened))).toMatchObject({
          type: "oauth",
          accessToken: `user:${code}`,
          refresh: { refreshToken: `refresh:${code}`, tokenEndpoint: `${github.url}/login/oauth/access_token` },
        })
      }),
  )

  it.live("an expired link, another signed-in person or a person who left the organization cannot finish", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const actor = yield* member()
      const id = installation("acme")
      const expired = yield* started(actor)
      yield* database.db
        .update(Database.Schema.channel_install_state)
        .set({ expires_at: new Date(Date.now() - 1000) })
        .where(eq(Database.Schema.channel_install_state.state, expired))
      expect(yield* finish(expired, { installation_id: id, code: authorized(id) })).toEqual({
        ok: false,
        reason: "This install link expired. Start the install again.",
      })
      const other = yield* Seed.user()
      const installs = yield* ChannelInstalls.Service
      const state = yield* started(actor)
      expect(
        yield* installs.complete("github", { state, installation_id: id, code: authorized(id) }, Option.some(other.id)),
      ).toEqual({
        ok: false,
        reason: "You are signed in to Ren as someone other than the person who started this install.",
      })
      const left = yield* started(actor)
      yield* database.db.delete(Database.Schema.member).where(eq(Database.Schema.member.userId, actor.userId))
      expect(yield* finish(left, { installation_id: id, code: authorized(id) })).toEqual({
        ok: false,
        reason: "You are no longer a member of the organization that started this install.",
      })
      expect(yield* database.db.select().from(Database.Schema.channel_install)).toEqual([])
    }),
  )

  it.live("GitHub must confirm that the person reaches the installation", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const actor = yield* member()
      const id = installation("acme")
      expect(yield* finish(yield* started(actor), { installation_id: id, code: "unknown-code" })).toEqual({
        ok: false,
        reason: "GitHub did not confirm the install. Try again.",
      })
      expect(
        yield* finish(yield* started(actor), { installation_id: id, code: authorized(installation("other")) }),
      ).toEqual({ ok: false, reason: "Your GitHub account cannot reach this installation." })
      expect(yield* finish(yield* started(actor), { installation_id: id })).toMatchObject({ ok: false })
      expect(
        yield* finish(yield* started(actor), { installation_id: id, code: authorized(id), setup_action: "request" }),
      ).toMatchObject({ ok: false })
      expect(yield* database.db.select().from(Database.Schema.channel_install)).toEqual([])
    }),
  )

  it.live("a return from GitHub after a change of repository access, with no state, installs nothing", () =>
    Effect.gen(function* () {
      const installs = yield* ChannelInstalls.Service
      const database = yield* Database.Service
      expect(
        yield* installs.complete(
          "github",
          { installation_id: installation("acme"), setup_action: "update" },
          Option.none(),
        ),
      ).toEqual({ ok: true, provider: "github", name: null })
      expect(
        yield* installs.complete("github", { installation_id: "1", setup_action: "install" }, Option.none()),
      ).toMatchObject({ ok: false })
      expect(yield* database.db.select().from(Database.Schema.channel_install)).toEqual([])
    }),
  )

  it.live("a user code that reaches more than one page of installations still finds the installation", () =>
    Effect.gen(function* () {
      const actor = yield* member()
      const ids = Array.from({ length: 150 }, () => installation("many"))
      const last = ids.at(-1) ?? ""
      expect(yield* finish(yield* started(actor), { installation_id: last, code: authorized(...ids) })).toMatchObject({
        ok: true,
      })
    }),
  )

  it.live(
    "a workspace of another organization is refused, a second GitHub of one organization is refused, and a reinstall keeps its row",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const first = yield* member()
        const id = installation("acme")
        yield* finish(yield* started(first), { installation_id: id, code: authorized(id) })
        const stranger = yield* member()
        expect(yield* finish(yield* started(stranger), { installation_id: id, code: authorized(id) })).toEqual({
          ok: false,
          reason:
            "This GitHub workspace is connected to another organization. Switch to that organization, then try again.",
        })
        const colleague = yield* Seed.actor(first.organizationId, "member")
        const second = installation("other")
        expect(yield* finish(yield* started(colleague), { installation_id: second, code: authorized(second) })).toEqual(
          { ok: false, reason: "This organization already has GitHub connected: acme." },
        )
        github.installations.set(id, "acme-renamed")
        expect(yield* finish(yield* started(first), { installation_id: id, code: authorized(id) })).toMatchObject({
          ok: true,
          name: "acme-renamed",
        })
        expect(
          (yield* database.db.select().from(Database.Schema.channel_install)).map((row) => [row.workspace, row.name]),
        ).toEqual([[id, "acme-renamed"]])
      }),
  )

  it.live(
    "a member who did not install cannot remove it; the installer can, and Ren deletes the installation on GitHub",
    () =>
      Effect.gen(function* () {
        const installs = yield* ChannelInstalls.Service
        const installer = yield* member()
        const id = installation("acme")
        yield* finish(yield* started(installer), { installation_id: id, code: authorized(id) })
        const install = (yield* installs.list(installer, { page: 1, pageSize: 50 })).items.at(0)
        if (!install) return yield* Effect.die(new Error("No install"))
        const colleague = yield* Seed.actor(installer.organizationId, "member")
        expect(yield* Effect.flip(installs.remove(colleague, install.id, {}))).toMatchObject({
          _tag: "Primitive.Forbidden",
        })
        expect(yield* installs.remove(installer, install.id, {})).toMatchObject({ id: install.id, name: "acme" })
        expect(github.deleted).toContain(id)
        expect((yield* installs.list(installer, { page: 1, pageSize: 50 })).items).toEqual([])
      }),
  )

  it.live("an admin removes an install even when GitHub fails or no longer has the installation", () =>
    Effect.gen(function* () {
      const installs = yield* ChannelInstalls.Service
      const installer = yield* member()
      const admin = yield* Seed.actor(installer.organizationId, "admin")
      const id = installation("acme")
      yield* finish(yield* started(installer), { installation_id: id, code: authorized(id) })
      const install = (yield* installs.list(admin, { page: 1, pageSize: 50 })).items.at(0)
      if (!install) return yield* Effect.die(new Error("No install"))
      github.options.failDelete = true
      yield* installs
        .remove(admin, install.id, {})
        .pipe(Effect.ensuring(Effect.sync(() => (github.options.failDelete = false))))
      expect((yield* installs.list(admin, { page: 1, pageSize: 50 })).items).toEqual([])
      const gone = installation("gone")
      yield* finish(yield* started(installer), { installation_id: gone, code: authorized(gone) })
      github.installations.delete(gone)
      const again = (yield* installs.list(admin, { page: 1, pageSize: 50 })).items.at(0)
      if (!again) return yield* Effect.die(new Error("No install"))
      expect(yield* installs.remove(admin, again.id, {})).toMatchObject({ id: again.id })
    }),
  )
})

const team = () => `T${crypto.randomUUID().slice(0, 8).toUpperCase()}`

const granted = (grant: SlackServer.Grant) => {
  const code = `slack-${crypto.randomUUID()}`
  slack.grants.set(code, grant)
  return code
}

const slackStart = Effect.fnUntraced(function* (actor: Actor.Info) {
  const installs = yield* ChannelInstalls.Service
  return new URL((yield* installs.start(actor, { provider: "slack" })).redirectUrl)
})

const slackFinish = Effect.fnUntraced(function* (actor: Actor.Info, grant: SlackServer.Grant) {
  const installs = yield* ChannelInstalls.Service
  const state = (yield* slackStart(actor)).searchParams.get("state") ?? ""
  return yield* installs.complete("slack", { state, code: granted(grant) }, Option.some(actor.userId))
})

const slackAccounts = (userId: Auth.UserID) =>
  Effect.flatMap(Database.Service, (database) =>
    database.db
      .select({ accountId: Database.Schema.account.accountId })
      .from(Database.Schema.account)
      .where(and(eq(Database.Schema.account.userId, userId), eq(Database.Schema.account.providerId, "slack"))),
  )

describe("ChannelInstalls with Slack", () => {
  it.live("a Slack install completes the slack.connected onboarding step; a refused one does not", () =>
    Effect.gen(function* () {
      const onboarding = yield* Onboarding.Service
      const connected = (actor: Actor.Info) =>
        Effect.map(
          onboarding.get(actor),
          (info) =>
            info.organization.steps.find((state) => state.step === Onboarding.steps.organization.slackConnected)
              ?.completedAt ?? null,
        )
      const grant = { team: team(), teamName: "Acme", user: "U01", token: `xoxb-${crypto.randomUUID()}` }
      const installer = yield* member()
      expect(yield* slackFinish(installer, grant)).toMatchObject({ ok: true })
      expect(yield* connected(installer)).not.toBeNull()
      const other = yield* member()
      expect(yield* slackFinish(other, { ...grant, user: "U02" })).toMatchObject({ ok: false })
      expect(yield* connected(other)).toBeNull()
    }),
  )

  it.live("an installer account owned by another person leaves no Slack install or token", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const secrets = yield* ChannelSecrets.Service
      const actor = yield* member()
      const other = yield* Seed.user()
      const workspace = team()
      yield* database.db.insert(Database.Schema.account).values({
        id: Auth.AccountID.create(),
        providerId: "slack",
        accountId: `${workspace}:U01`,
        userId: other.id,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      expect(
        yield* slackFinish(actor, { team: workspace, teamName: "Acme", user: "U01", token: "xoxb-conflict" }),
      ).toMatchObject({ ok: false })
      expect(yield* secrets.ofWorkspace("slack", workspace)).toEqual(Option.none())
      expect(
        yield* database.db
          .select()
          .from(Database.Schema.channel_install)
          .where(eq(Database.Schema.channel_install.workspace, workspace)),
      ).toEqual([])
    }),
  )

  it.live(
    "an install keeps the bot token sealed and links the installer as team:user; the next install names the team, and a reinstall replaces the token",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const secrets = yield* ChannelSecrets.Service
        const actor = yield* member()
        const workspace = team()
        const first = yield* slackStart(actor)
        expect(`${first.origin}${first.pathname}`).toBe(`${slack.url}/oauth/v2/authorize`)
        expect(Object.fromEntries(first.searchParams)).toMatchObject({
          client_id: "slack-client",
          scope: SlackApp.botScopes.join(","),
          redirect_uri: "https://api.ren.test/channels/slack/callback",
        })
        expect(first.searchParams.has("team")).toBe(false)
        const grant = { team: workspace, teamName: "Acme", user: "U01", token: `xoxb-${crypto.randomUUID()}` }
        expect(yield* slackFinish(actor, grant)).toEqual({ ok: true, provider: "slack", name: "Acme" })
        const row = (yield* database.db
          .select()
          .from(Database.Schema.channel_install)
          .where(eq(Database.Schema.channel_install.workspace, workspace))).at(0)
        expect(row).toMatchObject({ name: "Acme", bot_user: "UBOT" })
        expect(JSON.stringify(row?.secret)).not.toContain(grant.token)
        expect(
          Option.map(yield* secrets.ofWorkspace("slack", workspace), (found) => Redacted.value(found.secret)),
        ).toEqual(Option.some(grant.token))
        expect(yield* slackAccounts(actor.userId)).toEqual([{ accountId: `${workspace}:U01` }])
        expect((yield* slackStart(actor)).searchParams.get("team")).toBe(workspace)
        const renewed = { ...grant, token: `xoxb-${crypto.randomUUID()}` }
        expect(yield* slackFinish(actor, renewed)).toMatchObject({ ok: true })
        expect(
          Option.map(yield* secrets.ofWorkspace("slack", workspace), (found) => Redacted.value(found.secret)),
        ).toEqual(Option.some(renewed.token))
        expect(
          yield* database.db
            .select({ id: Database.Schema.channel_install.id })
            .from(Database.Schema.channel_install)
            .where(eq(Database.Schema.channel_install.workspace, workspace)),
        ).toHaveLength(1)
      }),
  )

  it.live("an install by another Slack user of the workspace than the one the person signed in with is refused", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const actor = yield* member()
      const workspace = team()
      yield* database.db.insert(Database.Schema.account).values({
        id: Auth.AccountID.create(),
        providerId: "slack",
        accountId: `${workspace}:U01`,
        userId: actor.userId,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      expect(
        yield* slackFinish(actor, { team: workspace, teamName: "Acme", user: "U02", token: "xoxb-other" }),
      ).toEqual({
        ok: false,
        reason:
          "You installed Ren as another Slack user than the one you signed in with. Sign in to Slack as yourself, then install again.",
      })
      expect(
        yield* database.db
          .select()
          .from(Database.Schema.channel_install)
          .where(eq(Database.Schema.channel_install.workspace, workspace)),
      ).toEqual([])
    }),
  )

  it.live("removing a Slack install revokes its bot token before Ren forgets it", () =>
    Effect.gen(function* () {
      const installs = yield* ChannelInstalls.Service
      const actor = yield* member()
      const token = `xoxb-${crypto.randomUUID()}`
      yield* slackFinish(actor, { team: team(), teamName: "Acme", user: "U01", token })
      const install = (yield* installs.list(actor, { page: 1, pageSize: 50 })).items.at(0)
      if (!install) return yield* Effect.die(new Error("No install"))
      yield* installs.remove(actor, install.id, {})
      expect(slack.revoked).toContain(token)
      expect((yield* installs.list(actor, { page: 1, pageSize: 50 })).items).toEqual([])
    }),
  )
})

describe("GitHubAccounts", () => {
  it.live(
    "a GitHub sign-in becomes the person's GITHUB credential in each of their organizations, the account keeps no token, and an unlink removes it",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const accounts = yield* GitHubAccounts.Service
        const first = yield* member()
        const second = yield* Seed.organization()
        yield* Seed.member(second, first.userId, "member")
        const code = authorized()
        const account = Auth.AccountID.create()
        yield* database.db.insert(Database.Schema.account).values({
          id: account,
          providerId: "github",
          accountId: String(7000 + code.length),
          userId: first.userId,
          accessToken: `user:${code}`,
          refreshToken: `refresh:${code}`,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        yield* accounts.sync(first.userId)
        const saved = yield* database.db
          .select({ organizationId: Database.Schema.credential.organization_id, name: Database.Schema.credential.name })
          .from(Database.Schema.credential)
          .where(eq(Database.Schema.credential.user_id, first.userId))
        expect(saved.map((row) => row.organizationId).toSorted()).toEqual([first.organizationId, second].toSorted())
        expect(saved.every((row) => row.name === `person-${code.slice(-6)}`)).toBe(true)
        expect(
          yield* database.db
            .select({
              accessToken: Database.Schema.account.accessToken,
              refreshToken: Database.Schema.account.refreshToken,
            })
            .from(Database.Schema.account)
            .where(eq(Database.Schema.account.id, account)),
        ).toEqual([{ accessToken: null, refreshToken: null }])
        yield* database.db.delete(Database.Schema.account).where(eq(Database.Schema.account.id, account))
        yield* accounts.disconnect(first.userId)
        expect(
          yield* database.db
            .select()
            .from(Database.Schema.credential)
            .where(eq(Database.Schema.credential.user_id, first.userId)),
        ).toEqual([])
      }),
  )
})
