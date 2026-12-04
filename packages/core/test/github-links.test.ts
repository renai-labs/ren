import { afterAll, describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Auth } from "@ren/schema/auth"
import { ChannelInstall } from "@ren/schema/channel-install"
import { and, eq } from "drizzle-orm"
import { ConfigProvider, Effect, Layer, Option } from "effect"
import { FetchHttpClient } from "effect/http"
import { Access } from "../src/access.js"
import type { Actor } from "../src/actor.js"
import { EgressControl } from "../src/egress-control.js"
import { Envelope } from "../src/envelope.js"
import { GitHubAccounts } from "../src/github-accounts.js"
import { GitHubApp } from "../src/github-app.js"
import { GitHubLinks } from "../src/github-links.js"
import { PersonCredentials } from "../src/person-credentials.js"
import { testEffect } from "./lib/effect.js"
import { GitHubServer } from "./lib/github-server.js"
import { Seed } from "./lib/seed.js"

const github = GitHubServer.start()
afterAll(() => github.stop())

const renUrl = "https://api.ren.test"

const it = testEffect(
  GitHubLinks.layer.pipe(
    Layer.provideMerge(Access.layer),
    Layer.provideMerge(GitHubAccounts.layer),
    Layer.provideMerge(GitHubApp.layer),
    Layer.provideMerge(
      PersonCredentials.layer.pipe(Layer.provideMerge(Layer.mergeAll(Envelope.layerLocal, EgressControl.layerNone))),
    ),
    Layer.provideMerge(Testing.layer),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          ...GitHubServer.config(github.url),
          REN_URL: renUrl,
          ENVELOPE_KEYS: JSON.stringify([
            { id: "local:test", key: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url") },
          ]),
        }),
      ),
    ),
  ),
)

const account = Database.Schema.account

const signedIn = Effect.fnUntraced(function* (actor: Actor.Info, options: { readonly minutesAgo?: number } = {}) {
  const database = yield* Database.Service
  const sessionId = Auth.SessionID.create()
  const createdAt = new Date(Date.now() - (options.minutesAgo ?? 1) * 60_000)
  yield* database.db.insert(Database.Schema.session).values({
    id: sessionId,
    token: crypto.randomUUID(),
    userId: actor.userId,
    expiresAt: new Date(Date.now() + 86_400_000),
    createdAt,
    updatedAt: createdAt,
  })
  return { userId: actor.userId, sessionId, authenticatedAt: createdAt.getTime() }
})

const member = Effect.fnUntraced(function* (role = "member") {
  return yield* Seed.actor(yield* Seed.organization(), role)
})

const approve = (redirectUrl: string, profile: { readonly id: number; readonly login: string }) => {
  const url = new URL(redirectUrl)
  const code = `code-${crypto.randomUUID()}`
  github.users.set(code, [])
  github.profiles.set(code, profile)
  github.challenges.set(code, url.searchParams.get("code_challenge") ?? "")
  return { state: url.searchParams.get("state") ?? "", code }
}

const githubOf = (userId: Auth.UserID) =>
  Effect.flatMap(Database.Service, (database) =>
    database.db
      .select({ accountId: account.accountId, accessToken: account.accessToken })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, "github"))),
  )

const githubId = () => Math.floor(Math.random() * 1e9)

describe("GitHubLinks", () => {
  it.live(
    "a person who signed in another way links a GitHub account with any email; Ren keeps their user and memberships and saves their personal GitHub access",
    () =>
      Effect.gen(function* () {
        const links = yield* GitHubLinks.Service
        const database = yield* Database.Service
        const actor = yield* member()
        const caller = yield* signedIn(actor)
        const started = yield* links.start(caller, actor.organizationId)
        const url = new URL(started.redirectUrl)
        expect(`${url.origin}${url.pathname}`).toBe(`${github.url}/login/oauth/authorize`)
        expect(url.searchParams.get("code_challenge_method")).toBe("S256")
        expect(url.searchParams.get("redirect_uri")).toBe(`${renUrl}/channels/github/callback`)
        expect(url.searchParams.has("scope")).toBe(false)
        const id = githubId()
        const approved = approve(started.redirectUrl, { id, login: "shrey-private" })
        expect(yield* links.complete(approved, Option.some(caller))).toEqual({
          ok: true,
          organizationId: actor.organizationId,
          login: "shrey-private",
        })
        expect(github.exchanges.find((exchange) => exchange.code === approved.code)).toMatchObject({
          redirectUri: `${renUrl}/channels/github/callback`,
        })
        expect(yield* githubOf(actor.userId)).toEqual([{ accountId: String(id), accessToken: null }])
        expect(yield* links.status(caller)).toMatchObject({ linked: { login: "shrey-private" }, recentSignIn: true })
        expect(
          yield* database.db
            .select({ organizationId: Database.Schema.member.organizationId })
            .from(Database.Schema.member)
            .where(eq(Database.Schema.member.userId, actor.userId)),
        ).toEqual([{ organizationId: actor.organizationId }])
        expect(
          yield* database.db
            .select({ name: Database.Schema.credential.name, label: Database.Schema.credential.label })
            .from(Database.Schema.credential)
            .where(eq(Database.Schema.credential.user_id, actor.userId)),
        ).toEqual([{ name: "shrey-private", label: "GITHUB" }])
      }),
  )

  it.live("linking needs a sign-in within ten minutes, and the account must not have GitHub yet", () =>
    Effect.gen(function* () {
      const links = yield* GitHubLinks.Service
      const actor = yield* member()
      const stale = yield* signedIn(actor, { minutesAgo: 11 })
      expect(yield* Effect.flip(links.start(stale, actor.organizationId))).toMatchObject({
        _tag: "GitHubLinks.NotRecent",
      })
      expect(yield* Effect.flip(links.start({ userId: actor.userId }, actor.organizationId))).toMatchObject({
        _tag: "GitHubLinks.NotRecent",
      })
      const fresh = yield* signedIn(actor)
      const approved = approve((yield* links.start(fresh, actor.organizationId)).redirectUrl, {
        id: githubId(),
        login: "first",
      })
      yield* links.complete(approved, Option.some(fresh))
      expect(yield* Effect.flip(links.start(fresh, actor.organizationId))).toMatchObject({
        _tag: "GitHubAccounts.Conflict",
        reason: "other",
      })
    }),
  )

  it.live(
    "a cancelled, replayed, expired or forged return, or one in another session or signed out, links nothing",
    () =>
      Effect.gen(function* () {
        const links = yield* GitHubLinks.Service
        const database = yield* Database.Service
        const actor = yield* member()
        const caller = yield* signedIn(actor)
        const other = yield* signedIn(actor)
        const begin = Effect.map(links.start(caller, actor.organizationId), (started) =>
          approve(started.redirectUrl, { id: githubId(), login: "ana" }),
        )
        const cancelled = yield* begin
        expect(
          yield* links.complete({ state: cancelled.state, error: "access_denied" }, Option.some(caller)),
        ).toMatchObject({ ok: false, reason: expect.stringContaining("cancelled") })
        expect(yield* links.complete(cancelled, Option.some(caller))).toMatchObject({
          ok: false,
          reason: expect.stringContaining("already used"),
        })
        const elsewhere = yield* begin
        expect(yield* links.complete(elsewhere, Option.some(other))).toMatchObject({ ok: false })
        const signedOut = yield* begin
        expect(yield* links.complete(signedOut, Option.none())).toMatchObject({ ok: false })
        const expired = yield* begin
        yield* database.db
          .update(Database.Schema.github_link_state)
          .set({ expires_at: new Date(Date.now() - 1000) })
          .where(eq(Database.Schema.github_link_state.state, expired.state))
        expect(yield* links.complete(expired, Option.some(caller))).toMatchObject({
          ok: false,
          reason: expect.stringContaining("expired"),
        })
        expect(
          yield* links.complete({ state: `${GitHubLinks.statePrefix}forged`, code: "x" }, Option.some(caller)),
        ).toMatchObject({ ok: false, organizationId: Option.none() })
        const tampered = yield* begin
        github.challenges.set(tampered.code, "another-challenge")
        expect(yield* links.complete(tampered, Option.some(caller))).toMatchObject({ ok: false })
        expect(yield* githubOf(actor.userId)).toEqual([])
      }),
  )

  it.live(
    "a GitHub ID linked to another Ren user is refused and stays theirs; linking the same ID again changes nothing",
    () =>
      Effect.gen(function* () {
        const links = yield* GitHubLinks.Service
        const owner = yield* member()
        const taker = yield* member()
        const id = githubId()
        const ownerCaller = yield* signedIn(owner)
        yield* links.complete(
          approve((yield* links.start(ownerCaller, owner.organizationId)).redirectUrl, { id, login: "ana" }),
          Option.some(ownerCaller),
        )
        const takerCaller = yield* signedIn(taker)
        expect(
          yield* links.complete(
            approve((yield* links.start(takerCaller, taker.organizationId)).redirectUrl, { id, login: "ana" }),
            Option.some(takerCaller),
          ),
        ).toMatchObject({ ok: false, reason: GitHubAccounts.conflicts.taken })
        expect(yield* githubOf(taker.userId)).toEqual([])
        expect(yield* githubOf(owner.userId)).toEqual([{ accountId: String(id), accessToken: null }])
        const database = yield* Database.Service
        yield* database.transaction((transaction) =>
          GitHubAccounts.bind(transaction, { userId: owner.userId, accountId: String(id) }),
        )
        expect(yield* githubOf(owner.userId)).toEqual([{ accountId: String(id), accessToken: null }])
      }),
  )

  it.live(
    "racing writers leave exactly one binding: two GitHub IDs for one person, or one GitHub ID for two people",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const ana = yield* member()
        const bob = yield* member()
        const bind = (userId: Auth.UserID, accountId: string) =>
          database
            .transaction((transaction) => GitHubAccounts.bind(transaction, { userId, accountId }))
            .pipe(Effect.result)
        const oneUser = yield* Effect.all([bind(ana.userId, "11"), bind(ana.userId, "12")], {
          concurrency: "unbounded",
        })
        expect(oneUser.filter((result) => result._tag === "Success")).toHaveLength(1)
        expect(yield* githubOf(ana.userId)).toHaveLength(1)
        const carl = yield* member()
        const shared = String(githubId())
        const oneId = yield* Effect.all([bind(bob.userId, shared), bind(carl.userId, shared)], {
          concurrency: "unbounded",
        })
        expect(oneId.filter((result) => result._tag === "Success")).toHaveLength(1)
        expect(oneId.find((result) => result._tag === "Failure")).toMatchObject({ failure: { reason: "taken" } })
        expect(
          yield* database.db
            .select({ userId: account.userId })
            .from(account)
            .where(and(eq(account.providerId, "github"), eq(account.accountId, shared))),
        ).toHaveLength(1)
      }),
  )

  it.live(
    "unlink removes GitHub sign-in and personal access in every organization and keeps installs; it needs a recent sign-in and another way to sign in",
    () =>
      Effect.gen(function* () {
        const links = yield* GitHubLinks.Service
        const database = yield* Database.Service
        const actor = yield* member()
        const second = yield* Seed.organization()
        yield* Seed.member(second, actor.userId, "member")
        const caller = yield* signedIn(actor)
        yield* links.complete(
          approve((yield* links.start(caller, actor.organizationId)).redirectUrl, { id: githubId(), login: "ana" }),
          Option.some(caller),
        )
        const credentials = () =>
          database.db
            .select({ organizationId: Database.Schema.credential.organization_id })
            .from(Database.Schema.credential)
            .where(eq(Database.Schema.credential.user_id, actor.userId))
        expect(yield* credentials()).toHaveLength(2)
        yield* database.db.insert(Database.Schema.channel_install).values({
          id: ChannelInstall.ID.create(),
          organization_id: actor.organizationId,
          provider: "github",
          workspace: String(githubId()),
          name: "acme",
          installed_by: actor.userId,
        })
        expect(
          yield* Effect.flip(links.unlink({ ...caller, authenticatedAt: Date.now() - 11 * 60_000 })),
        ).toMatchObject({ _tag: "GitHubLinks.NotRecent" })
        yield* database.db
          .update(Database.Schema.user)
          .set({ emailVerified: false })
          .where(eq(Database.Schema.user.id, actor.userId))
        expect(yield* Effect.flip(links.unlink(caller))).toMatchObject({ _tag: "GitHubLinks.LastSignIn" })
        yield* database.db
          .update(Database.Schema.user)
          .set({ emailVerified: true })
          .where(eq(Database.Schema.user.id, actor.userId))
        yield* links.unlink(caller)
        expect(yield* githubOf(actor.userId)).toEqual([])
        expect(yield* credentials()).toEqual([])
        expect(yield* links.status(caller)).toMatchObject({ linked: null })
        expect(
          yield* database.db
            .select({ id: Database.Schema.channel_install.id })
            .from(Database.Schema.channel_install)
            .where(eq(Database.Schema.channel_install.organization_id, actor.organizationId)),
        ).toHaveLength(1)
      }),
  )

  it.live(
    "an admin sees who in their organization linked GitHub, including links with no known login; a member cannot",
    () =>
      Effect.gen(function* () {
        const links = yield* GitHubLinks.Service
        const database = yield* Database.Service
        const admin = yield* member("admin")
        const linked = yield* Seed.actor(admin.organizationId, "member")
        const old = yield* Seed.actor(admin.organizationId, "member")
        yield* Seed.actor(admin.organizationId, "member")
        const elsewhere = yield* member()
        const caller = yield* signedIn(linked)
        yield* links.complete(
          approve((yield* links.start(caller, linked.organizationId)).redirectUrl, { id: githubId(), login: "ana" }),
          Option.some(caller),
        )
        yield* database.transaction((transaction) =>
          GitHubAccounts.bind(transaction, { userId: old.userId, accountId: String(githubId()) }),
        )
        yield* database.transaction((transaction) =>
          GitHubAccounts.bind(transaction, { userId: elsewhere.userId, accountId: String(githubId()) }),
        )
        const page = yield* links.members(admin, { page: 1, pageSize: 50 })
        expect({ total: page.total, linked: page.linked }).toEqual({ total: 4, linked: 2 })
        expect(page.items.find((item) => item.userId === linked.userId)).toMatchObject({ linked: true, login: "ana" })
        expect(page.items.find((item) => item.userId === old.userId)).toMatchObject({ linked: true, login: null })
        expect(page.items.find((item) => item.userId === elsewhere.userId)).toBeUndefined()
        expect(yield* Effect.flip(links.members(linked, { page: 1, pageSize: 50 }))).toMatchObject({
          _tag: "Primitive.Forbidden",
        })
      }),
  )
})
