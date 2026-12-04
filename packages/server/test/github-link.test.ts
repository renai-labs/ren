import { afterAll, afterEach, expect, setSystemTime, test } from "bun:test"
import { GitHubServer } from "@ren/core/testing"
import { authRequest, call, config, makeApp, sessionCookie, signUp } from "./lib/app.js"
import { joinOrganization, organizationOf } from "./lib/mcp.js"

const github = GitHubServer.start()

const app = makeApp(undefined, {
  config: { ...GitHubServer.config(github.url), REN_URL: "http://localhost:4000" },
})

afterEach(() => setSystemTime())

afterAll(async () => {
  await app.dispose()
  github.stop()
})

const approve = (redirectUrl: string, profile: { readonly id: number; readonly login: string }) => {
  const url = new URL(redirectUrl)
  const code = `code-${crypto.randomUUID()}`
  github.users.set(code, [])
  github.profiles.set(code, profile)
  github.challenges.set(code, url.searchParams.get("code_challenge") ?? "")
  return { state: url.searchParams.get("state") ?? "", code }
}

const back = (cookie: string, query: Record<string, string>) =>
  app.handler(
    new Request(`http://localhost:4000/channels/github/callback?${new URLSearchParams(query).toString()}`, {
      headers: { cookie },
    }),
  )

const link = async (cookie: string) => {
  const started = await call(app, cookie, "POST", "/me/github/link")
  expect(started.status).toBe(200)
  const body: { readonly redirectUrl: string } = await started.json()
  return body.redirectUrl
}

const person = async () => sessionCookie(await signUp(app, `ana-${crypto.randomUUID()}@private.test`, "Ana"))

test("a person signed in by email links GitHub with another email and lands on the Accounts tab of their organization", async () => {
  const cookie = await person()
  const organizationId = await organizationOf(app, cookie)
  expect(await (await call(app, cookie, "GET", "/me/github")).json()).toEqual({
    configured: true,
    linked: null,
    recentSignIn: true,
    signInMethods: ["password"],
  })
  const approved = approve(await link(cookie), { id: 41_000_001, login: "shreyansh-private" })
  const returned = await back(cookie, approved)
  expect(returned.status).toBe(302)
  const location = new URL(returned.headers.get("location") ?? "")
  expect(`${location.origin}${location.pathname}`).toBe(`${config.APP_URL}/settings/channels/github`)
  expect(Object.fromEntries(location.searchParams)).toEqual({
    tab: "accounts",
    linked: "shreyansh-private",
    org: organizationId,
  })
  expect(await (await call(app, cookie, "GET", "/me/github")).json()).toMatchObject({
    linked: { login: "shreyansh-private" },
  })
  const replayed = new URL((await back(cookie, approved)).headers.get("location") ?? "")
  expect(replayed.searchParams.get("error")).toContain("already used")
  expect(await (await call(app, cookie, "GET", "/github/members")).json()).toMatchObject({
    total: 1,
    linked: 1,
    items: [{ name: "Ana", linked: true, login: "shreyansh-private" }],
  })
})

test("a cancelled approval returns to the Accounts tab with an error and keeps the link as it was", async () => {
  const cookie = await person()
  const approved = approve(await link(cookie), { id: 41_000_002, login: "ana" })
  const returned = new URL(
    (await back(cookie, { state: approved.state, error: "access_denied" })).headers.get("location") ?? "",
  )
  expect(returned.searchParams.get("tab")).toBe("accounts")
  expect(returned.searchParams.get("error")).toContain("cancelled")
  expect(await (await call(app, cookie, "GET", "/me/github")).json()).toMatchObject({ linked: null })
})

test("a GitHub account another Ren account linked is refused without naming that account", async () => {
  const first = await person()
  await back(first, approve(await link(first), { id: 41_000_003, login: "shared" }))
  const second = await person()
  const returned = new URL(
    (await back(second, approve(await link(second), { id: 41_000_003, login: "shared" }))).headers.get("location") ??
      "",
  )
  expect(returned.searchParams.get("error")).toBe("This GitHub account is linked to another Ren account.")
  expect(await (await call(app, second, "GET", "/me/github")).json()).toMatchObject({ linked: null })
})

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
  expect((await call(app, stale, "POST", "/me/github/link")).status).toBe(403)
  expect((await call(app, stale, "DELETE", "/me/github")).status).toBe(403)
  expect((await call(app, stale, "POST", "/channel-installs/start", { provider: "github" })).status).toBe(403)
  expect((await app.handler(authRequest("/unlink-account", { providerId: "credential" }, stale))).status).toBe(403)
  expect((await app.handler(authRequest("/link-social", { provider: "github" }, stale))).status).toBe(400)
  const fresh = sessionCookie(
    await app.handler(authRequest("/sign-in/email", { email, password: "correct horse battery staple" })),
  )
  expect(await (await call(app, fresh, "GET", "/me/github")).json()).toMatchObject({ recentSignIn: true })
  expect((await call(app, fresh, "POST", "/me/github/link")).status).toBe(200)
  expect((await app.handler(authRequest("/link-social", { provider: "github" }, fresh))).status).toBe(400)
})

test("unlink removes the link, and unlinking again changes nothing", async () => {
  const cookie = await person()
  await back(cookie, approve(await link(cookie), { id: 41_000_004, login: "ana" }))
  expect((await call(app, cookie, "DELETE", "/me/github")).status).toBe(204)
  expect(await (await call(app, cookie, "GET", "/me/github")).json()).toMatchObject({ linked: null })
  expect((await call(app, cookie, "DELETE", "/me/github")).status).toBe(204)
})
