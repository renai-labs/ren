import { afterAll, afterEach, expect, setSystemTime, test } from "bun:test"
import { GitHubAccounts } from "@ren/core/github-accounts"
import { GitHubServer, testEffect } from "@ren/core/testing"
import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { Effect } from "effect"
import { ApiFixture } from "./lib/api-fixture.js"
import { authRequest, call, config, makeApp, sessionCookie, signUp } from "./lib/app.js"
import { joinOrganization } from "./lib/mcp.js"

const github = GitHubServer.start()

const app = makeApp(undefined, { config: GitHubServer.config(github.url) })

const it = testEffect(ApiFixture.layerWith({ config: GitHubServer.config(github.url) }))

afterEach(() => setSystemTime())

afterAll(async () => {
  await app.dispose()
  github.stop()
})

const linkSocial = { provider: "github", callbackURL: `${config.APP_URL}/settings/channels/github?tab=accounts` }

const person = async () => sessionCookie(await signUp(app, `ana-${crypto.randomUUID()}@private.test`, "Ana"))

it.live("a person starts linking GitHub through Better Auth, and one who already has GitHub is refused", () =>
  Effect.gen(function* () {
    const api = yield* ApiFixture.Service
    const database = yield* Database.Service
    const owner = yield* ApiFixture.owner()
    const link = () => Effect.promise(() => api.handler(authRequest("/link-social", linkSocial, owner.cookie)))
    const started = yield* link()
    expect(started.status).toBe(200)
    const url = new URL((yield* Effect.promise<{ readonly url: string }>(() => started.json())).url)
    expect(`${url.origin}${url.pathname}`).toBe("https://github.com/login/oauth/authorize")
    yield* database.db.insert(Database.Schema.account).values({
      id: Auth.AccountID.create(),
      providerId: "github",
      accountId: String(Math.floor(Math.random() * 1e9)),
      userId: owner.createdBy,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    const refused = yield* link()
    expect(refused.status).toBe(400)
    expect(yield* Effect.promise(() => refused.json())).toMatchObject({ message: GitHubAccounts.conflicts.other })
    expect((yield* owner.request("DELETE", "/me/github")).status).toBe(204)
    const status = yield* owner.request("GET", "/me/github")
    expect(yield* Effect.promise(() => status.json())).toMatchObject({ linked: null })
    expect((yield* owner.request("DELETE", "/me/github")).status).toBe(204)
  }),
)

it.live("a person confirms it is them only with a sign-in method that this server offers", () =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    const owner = yield* ApiFixture.owner()
    yield* database.db.insert(Database.Schema.account).values(
      ["apple", "github"].map((providerId) => ({
        id: Auth.AccountID.create(),
        providerId,
        accountId: crypto.randomUUID(),
        userId: owner.createdBy,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    )
    const status = yield* owner.request("GET", "/me/github")
    const methods = (yield* Effect.promise(() => status.json())).signInMethods
    expect(methods).toContain("github")
    expect(methods).not.toContain("apple")
  }),
)

test("only an admin reads the roster of member links", async () => {
  const owner = await person()
  const member = await joinOrganization(app, owner, `bob-${crypto.randomUUID()}@acme.test`)
  expect((await call(app, member, "GET", "/github/members")).status).toBe(403)
  expect(await (await call(app, owner, "GET", "/github/members")).json()).toMatchObject({ total: 2, linked: 0 })
})

test("a session older than ten minutes cannot link, unlink, install GitHub or change sign-in methods until the person signs in again", async () => {
  const email = `ana-${crypto.randomUUID()}@private.test`
  const stale = sessionCookie(await signUp(app, email, "Ana"))
  setSystemTime(new Date(Date.now() + 11 * 60_000))
  expect((await app.handler(authRequest("/link-social", linkSocial, stale))).status).toBe(403)
  expect((await call(app, stale, "DELETE", "/me/github")).status).toBe(403)
  expect((await call(app, stale, "POST", "/channel-installs/start", { provider: "github" })).status).toBe(403)
  expect((await app.handler(authRequest("/unlink-account", { providerId: "credential" }, stale))).status).toBe(403)
  const fresh = sessionCookie(
    await app.handler(authRequest("/sign-in/email", { email, password: "correct horse battery staple" })),
  )
  expect(await (await call(app, fresh, "GET", "/me/github")).json()).toMatchObject({ recentSignIn: true })
  expect((await app.handler(authRequest("/link-social", linkSocial, fresh))).status).toBe(200)
})
