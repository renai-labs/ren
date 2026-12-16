import { afterAll, describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Auth } from "@ren/schema/auth"
import { ChannelInstall } from "@ren/schema/channel-install"
import { and, eq } from "drizzle-orm"
import { ConfigProvider, Effect, Layer, Redacted } from "effect"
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
          ENVELOPE_KEYS: JSON.stringify([
            { id: "local:test", key: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url") },
          ]),
        }),
      ),
    ),
  ),
)

const account = Database.Schema.account

const caller = (actor: Actor.Info, minutesAgo = 1) => ({
  userId: actor.userId,
  authenticatedAt: Date.now() - minutesAgo * 60_000,
})

const member = Effect.fnUntraced(function* (role = "member") {
  return yield* Seed.actor(yield* Seed.organization(), role)
})

const githubId = () => Math.floor(Math.random() * 1e9)

const linkGitHub = Effect.fnUntraced(function* (userId: Auth.UserID, login: string) {
  const database = yield* Database.Service
  const accounts = yield* GitHubAccounts.Service
  const code = `code-${crypto.randomUUID()}`
  const id = githubId()
  github.users.set(code, [])
  github.profiles.set(code, { id, login })
  yield* database.transaction((transaction) =>
    GitHubAccounts.bind(transaction, {
      userId,
      accountId: String(id),
      token: { accessToken: Redacted.make(`user:${code}`) },
    }),
  )
  yield* accounts.sync(userId)
  return id
})

const githubOf = (userId: Auth.UserID) =>
  Effect.flatMap(Database.Service, (database) =>
    database.db
      .select({ accountId: account.accountId, accessToken: account.accessToken })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, "github"))),
  )

describe("GitHubLinks", () => {
  it.live(
    "a GitHub ID linked to another Ren user is refused and stays theirs; binding the same ID again changes nothing",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const owner = yield* member()
        const taker = yield* member()
        const id = String(yield* linkGitHub(owner.userId, "ana"))
        const bind = (userId: Auth.UserID) =>
          database.transaction((transaction) => GitHubAccounts.bind(transaction, { userId, accountId: id }))
        expect(yield* Effect.flip(bind(taker.userId))).toMatchObject({ message: GitHubAccounts.conflicts.taken })
        expect(yield* githubOf(taker.userId)).toEqual([])
        yield* bind(owner.userId)
        expect(yield* githubOf(owner.userId)).toEqual([{ accountId: id, accessToken: null }])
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
    "a link shows the login from the person's GitHub credential; unlink removes GitHub sign-in and personal access in every organization and keeps installs, and needs a recent sign-in and another way to sign in",
    () =>
      Effect.gen(function* () {
        const links = yield* GitHubLinks.Service
        const database = yield* Database.Service
        const actor = yield* member()
        const second = yield* Seed.organization()
        yield* Seed.member(second, actor.userId, "member")
        yield* linkGitHub(actor.userId, "ana")
        expect(yield* links.status(caller(actor))).toMatchObject({ linked: { login: "ana" } })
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
        expect(yield* Effect.flip(links.unlink(caller(actor, 11)))).toMatchObject({ _tag: "GitHubLinks.NotRecent" })
        yield* database.db
          .update(Database.Schema.user)
          .set({ emailVerified: false })
          .where(eq(Database.Schema.user.id, actor.userId))
        expect(yield* Effect.flip(links.unlink(caller(actor)))).toMatchObject({ _tag: "GitHubLinks.LastSignIn" })
        yield* database.db
          .update(Database.Schema.user)
          .set({ emailVerified: true })
          .where(eq(Database.Schema.user.id, actor.userId))
        yield* links.unlink(caller(actor))
        expect(yield* githubOf(actor.userId)).toEqual([])
        expect(yield* credentials()).toEqual([])
        expect(yield* links.status(caller(actor))).toMatchObject({ linked: null })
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
        yield* linkGitHub(linked.userId, "ana")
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
