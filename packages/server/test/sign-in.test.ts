import { afterAll, expect, test } from "bun:test"
import { Auth } from "@ren/schema/auth"
import { Layer } from "effect"
import { exportJWK, exportPKCS8, generateKeyPair, jwtVerify, SignJWT } from "jose"
import { AppleSignIn } from "../src/apple-sign-in.js"
import { Routes } from "../src/routes.js"
import { authRequest, call, makeApp, origin, sessionCookie, signUp } from "./lib/app.js"
import { base, finishAuthorization, organizationOf, startAuthorization } from "./lib/mcp.js"

const app = makeApp()

const clientKey = await generateKeyPair("ES256", { extractable: true })
const appleKey = await generateKeyPair("RS256")
const publicKey = await exportJWK(appleKey.publicKey)
const revoked = Promise.withResolvers<string>()
const allowRevocation = Promise.withResolvers<void>()
const nonce = crypto.randomUUID()
const appleUsers = new Map([
  ["returning", { sub: "apple-user" }],
  ["unverified", { sub: "unverified-user", email: "eve@privaterelay.appleid.com", email_verified: "false" }],
  ["notify", { sub: "notify-user", email: "grace@private.icloud.com", email_verified: "true" }],
  ["nameless", { sub: "nameless-user", email: "nameless@privaterelay.appleid.com", email_verified: "true" }],
  ["existing", { sub: "existing-user", email: "existing@example.org", email_verified: "true" }],
])
const appleErrors = new Map([
  ["used", "invalid_grant"],
  ["misconfigured", "invalid_client"],
])
const appleServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    const path = new URL(request.url).pathname
    if (path === "/auth/keys") return Response.json({ keys: [{ ...publicKey, kid: "apple" }] })
    const body = new URLSearchParams(await request.text())
    const verified = await jwtVerify(body.get("client_secret") ?? "", clientKey.publicKey, {
      audience: "https://appleid.apple.com",
      issuer: "test-team",
      subject: "test.ren.ios",
    })
    if (verified.protectedHeader.kid !== "test-key" || body.get("client_id") !== "test.ren.ios")
      return new Response(null, { status: 401 })
    if (path === "/auth/revoke") {
      await allowRevocation.promise
      revoked.resolve(body.get("token") ?? "")
      return new Response(null, { status: 200 })
    }
    const code = body.get("code") ?? ""
    const error = appleErrors.get(code)
    if (error) return Response.json({ error }, { status: 400 })
    const user = appleUsers.get(code) ?? {
      sub: "apple-user",
      email: "ada@privaterelay.appleid.com",
      email_verified: "true",
    }
    const token = await new SignJWT({
      nonce: new Bun.CryptoHasher("sha256").update(nonce).digest("hex"),
      ...user,
    })
      .setProtectedHeader({ alg: "RS256", kid: "apple" })
      .setIssuedAt()
      .setExpirationTime("5m")
      .setAudience(code === "other-app" ? "other.app" : "test.ren.ios")
      .setIssuer("https://appleid.apple.com")
      .sign(appleKey.privateKey)
    return Response.json({ id_token: token, refresh_token: `refresh-${code}` })
  },
})

const logs: Array<string> = []
const withApple = makeApp(
  Routes.layer.pipe(Layer.provide(Layer.succeed(AppleSignIn.Endpoint, appleServer.url.origin))),
  {
    config: {
      APPLE_CLIENT_ID: "test.ren.web",
      APPLE_APP_BUNDLE_IDENTIFIER: "test.ren.ios",
      APPLE_TEAM_ID: "test-team",
      APPLE_KEY_ID: "test-key",
      APPLE_PRIVATE_KEY: await exportPKCS8(clientKey.privateKey),
    },
    logs,
  },
)

const slackServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    const path = new URL(request.url).pathname
    if (path === "/api/openid.connect.token") {
      const code = new URLSearchParams(await request.text()).get("code")
      return Response.json({ ok: true, access_token: `xoxp-${code}`, token_type: "Bearer" })
    }
    const person = request.headers.get("authorization")?.replace("Bearer xoxp-", "")
    if (path === "/api/openid.connect.userInfo" && person) {
      const id = person === "ana" ? "U01" : person
      return Response.json({
        ok: true,
        sub: id,
        email: `${person}-${crypto.randomUUID()}@acme.test`,
        email_verified: true,
        name: "Ana",
        "https://slack.com/team_id": "T01",
        "https://slack.com/user_id": id,
      })
    }
    return new Response(null, { status: 404 })
  },
})

const withSlack = makeApp(undefined, {
  config: {
    SLACK_CLIENT_ID: "slack-client",
    SLACK_CLIENT_SECRET: "slack-secret",
    SLACK_SIGNING_SECRET: "slack-signing",
    SLACK_API_URL: `${slackServer.url.origin}/api`,
    SLACK_URL: slackServer.url.origin,
  },
})

afterAll(async () => {
  allowRevocation.resolve()
  await Promise.all([app.dispose(), withApple.dispose(), withSlack.dispose()])
  await slackServer.stop(true)
  await appleServer.stop(true)
})

test("the sign-in providers need no login, and GitHub and Slack are not ones when the server has neither", async () => {
  const answered = await app.handler(new Request("http://localhost:4000/sign-in-providers"))
  expect(answered.status).toBe(200)
  expect(await answered.json()).toEqual({ items: ["google"] })
})

test("Apple uses the web Services ID and returns a cancelled form post to the original page", async () => {
  const providers = await withApple.handler(new Request("http://localhost:4000/sign-in-providers"))
  expect(await providers.json()).toEqual({ items: ["google", "apple"] })
  const back = "http://localhost:5173/app/login?redirect=%2Fsettings"
  const started = await withApple.handler(
    authRequest("/sign-in/social", { provider: "apple", callbackURL: back, errorCallbackURL: back }),
  )
  const authorize = new URL((await started.json()).url)
  expect(authorize.origin).toBe("https://appleid.apple.com")
  expect(authorize.searchParams.get("client_id")).toBe("test.ren.web")
  const callback = "http://localhost:4000/auth/callback/apple"
  expect(authorize.searchParams.get("redirect_uri")).toBe(callback)
  const post = await withApple.handler(
    new Request(callback, {
      method: "POST",
      headers: { origin: authorize.origin, cookie: sessionCookie(started) },
      body: new URLSearchParams({
        error: "user_cancelled_authorize",
        state: authorize.searchParams.get("state") ?? "",
      }),
    }),
  )
  const returned = await withApple.handler(
    new Request(post.headers.get("location") ?? "", { headers: { cookie: sessionCookie(started) } }),
  )
  expect(returned.headers.get("location")).toBe(`${back}&error=user_cancelled_authorize`)
})

test("Apple can post its callback but is not an app redirect destination", async () => {
  const result = await withApple.handler(
    authRequest("/sign-in/social", { provider: "apple", callbackURL: AppleSignIn.issuer }),
  )
  expect(result.status).toBe(403)
})

const nativeApple = (authorizationCode: string, rawNonce = nonce) =>
  withApple.handler(
    authRequest("/sign-in/apple", {
      authorizationCode,
      nonce: rawNonce,
      ...(authorizationCode === "first" && { name: "Ada Lovelace" }),
    }),
  )

test("native Apple sign-in requires the right app, nonce and a verified email for a new user", async () => {
  expect((await nativeApple("other-app")).status).toBe(401)
  expect((await nativeApple("wrong-nonce", crypto.randomUUID())).status).toBe(401)
  expect((await nativeApple("unverified")).status).toBe(401)
})

test("native Apple sign-in tells a refused code, an existing account and an Apple failure apart", async () => {
  expect((await nativeApple("used")).status).toBe(401)
  expect(logs.filter((log) => log.includes("invalid_grant"))).toEqual([])

  await signUp(withApple, "existing@example.org")
  const existing = await nativeApple("existing")
  expect(existing.status).toBe(401)
  expect(await existing.json()).toMatchObject({ code: "ACCOUNT_NOT_LINKED" })

  const failed = await nativeApple("misconfigured")
  expect(failed.status).toBe(503)
  expect(await failed.json()).toMatchObject({ code: "APPLE_UNAVAILABLE" })
  expect(logs.filter((log) => log.includes("invalid_client"))).toHaveLength(1)
})

test("a new Apple user without a name gets a personal organization that is not named after Apple", async () => {
  const cookie = sessionCookie(await nativeApple("nameless"))
  expect(await (await call(withApple, cookie, "GET", "/me")).json()).toMatchObject({
    user: { name: "" },
    organization: { name: "Personal Org" },
  })
})

test("a signed-in user can start linking Apple with the web Services ID", async () => {
  const cookie = sessionCookie(await signUp(withApple, "link@example.org"))
  const request = authRequest("/link-social", { provider: "apple", callbackURL: "http://localhost:5173/app" }, cookie)
  const result = await withApple.handler(request)
  expect(result.status).toBe(200)
  const url = new URL((await result.json()).url)
  expect(url.origin).toBe(AppleSignIn.issuer)
  expect(url.searchParams.get("client_id")).toBe("test.ren.web")
})

const notifyApple = async (event: { sub: string; event_time: number }, audience = "test.ren.ios") => {
  const payload = await new SignJWT({ events: { type: "consent-revoked", ...event } })
    .setProtectedHeader({ alg: "RS256", kid: "apple" })
    .setIssuer(AppleSignIn.issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setJti(crypto.randomUUID())
    .sign(appleKey.privateKey)
  return withApple.handler(authRequest("/apple/notifications", { payload }))
}

const signedInAt = async (cookie: string) => {
  const session = await withApple.handler(new Request(`${base}/auth/get-session`, { headers: { cookie } }))
  return new Date((await session.json()).session.createdAt).getTime()
}

test("Apple consent revocation signs the user out only after verification", async () => {
  const cookie = sessionCookie(await nativeApple("notify"))
  const event = { sub: "notify-user", event_time: Math.floor(Date.now() / 1000) }
  expect((await notifyApple(event, "unrelated.app")).status).toBe(401)
  expect((await call(withApple, cookie, "GET", "/me")).status).toBe(200)
  expect((await notifyApple(event)).status).toBe(200)
  expect((await call(withApple, cookie, "GET", "/me")).status).toBe(401)
})

test("a late Apple consent revocation ends what came before it and keeps the sign-in that came after", async () => {
  const before = sessionCookie(await nativeApple("notify"))
  const client = { id: Auth.cliClient.client_id, redirectUri: Auth.cliClient.redirect_uris[0] }
  const started = await startAuthorization(withApple, { cookie: before, client })
  const organizationId = await organizationOf(withApple, before)
  const flow = await finishAuthorization(withApple, before, started.page, started.verifier, organizationId)
  const refresh = (token: string) =>
    withApple.handler(
      new Request(`${base}/auth/oauth2/token`, {
        method: "POST",
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token, client_id: client.id }),
      }),
    )
  const refreshed = await refresh((await flow.token.json()).refresh_token)
  expect(refreshed.status).toBe(200)
  const revokedAt = await signedInAt(before)
  const after = sessionCookie(await nativeApple("notify"))

  expect((await notifyApple({ sub: "notify-user", event_time: revokedAt })).status).toBe(200)

  expect((await call(withApple, before, "GET", "/me")).status).toBe(401)
  expect((await refresh((await refreshed.json()).refresh_token)).status).toBe(400)
  expect((await call(withApple, after, "GET", "/me")).status).toBe(200)
})

test("a private Apple account reuses its organization without a second email and revokes on deletion", async () => {
  const first = await nativeApple("first")
  expect(first.status).toBe(200)
  const me = await (await call(withApple, sessionCookie(first), "GET", "/me")).json()
  expect(me).toMatchObject({
    user: { name: "Ada Lovelace", email: "ada@privaterelay.appleid.com", emailVerified: true },
    organization: { name: "Ada's Org" },
  })
  const returning = await nativeApple("returning")
  const cookie = sessionCookie(returning)
  expect(await (await call(withApple, cookie, "GET", "/me")).json()).toEqual(me)
  expect(await (await call(withApple, cookie, "GET", "/me/github")).json()).toMatchObject({
    signInMethods: ["apple", "email"],
  })
  expect((await call(withApple, cookie, "POST", "/me/deletion")).status).toBe(204)
  allowRevocation.resolve()
  expect(await revoked.promise).toBe("refresh-returning")
})

const scheme = "ren-dev"

test("the mobile app, which sends no Origin header, signs in, calls Ren and signs out with its stored cookie", async () => {
  const email = `ada-${crypto.randomUUID()}@acme.test`
  await signUp(app, email)
  const mobile = (path: string, cookie?: string) =>
    new Request(`http://localhost:4000${path}`, {
      method: path.startsWith("/auth/") ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        "expo-origin": `${scheme}://192.168.1.20:8081`,
        ...(cookie && { cookie }),
      },
      ...(path.startsWith("/auth/") && {
        body: JSON.stringify(path === "/auth/sign-out" ? {} : { email, password: "correct horse battery staple" }),
      }),
    })
  const cookie = sessionCookie(await app.handler(mobile("/auth/sign-in/email")))
  expect((await app.handler(mobile("/me", cookie))).status).toBe(200)
  expect((await app.handler(mobile("/auth/sign-out", cookie))).status).toBe(200)
  expect((await app.handler(mobile("/me", cookie))).status).toBe(401)
})

const mobileSocial = (provider: string) =>
  new Request("http://localhost:4000/auth/sign-in/social", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:4000", "expo-origin": `${scheme}://` },
    body: JSON.stringify({
      provider,
      callbackURL: `${scheme}:///`,
      newUserCallbackURL: `${scheme}:///`,
      errorCallbackURL: `${scheme}:///`,
    }),
  })

test("the mobile app can start Sign in with Google", async () => {
  const started = await app.handler(mobileSocial("google"))
  expect(started.status).toBe(200)
  expect(new URL((await started.json()).url).origin).toBe("https://accounts.google.com")
})

test("the mobile app signs in with Slack in the browser and gets its session back on the app's own link", async () => {
  const started = await withSlack.handler(mobileSocial("slack"))
  const authorize = new URL((await started.json()).url)
  const oauthState = started.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0] ?? "")
    .find((cookie) => cookie.includes(".oauth_state="))
    ?.split("=")
    .slice(1)
    .join("=")
  const slack = `https://slack.com${authorize.pathname}${authorize.search}`
  const proxy = await withSlack.handler(
    new Request(
      `http://localhost:4000/auth/expo-authorization-proxy?${new URLSearchParams({
        authorizationURL: slack,
        ...(oauthState && { oauthState }),
      })}`,
    ),
  )
  expect(proxy.headers.get("location")).toBe(slack)
  const callback = await withSlack.handler(
    new Request(`http://localhost:4000/auth/callback/slack?code=ana&state=${authorize.searchParams.get("state")}`, {
      headers: { cookie: sessionCookie(proxy) },
    }),
  )
  const back = new URL(callback.headers.get("location") ?? "")
  expect(back.href.startsWith(`${scheme}:///`)).toBe(true)
  const session = back.searchParams.get("cookie")?.match(/[\w.-]*session_token=[^;]+/)?.[0] ?? ""
  expect((await call(withSlack, session, "GET", "/me")).status).toBe(200)
})

test("Sign in with Slack keeps the account as team:user, since a Slack user id is unique only in its workspace", async () => {
  expect(await (await withSlack.handler(new Request("http://localhost:4000/sign-in-providers"))).json()).toEqual({
    items: ["google", "slack"],
  })
  const started = await withSlack.handler(
    authRequest("/sign-in/social", { provider: "slack", callbackURL: "http://localhost:5173/app" }),
  )
  const authorize = new URL((await started.json()).url)
  expect(`${authorize.origin}${authorize.pathname}`).toBe(`${slackServer.url.origin}/openid/connect/authorize`)
  const callback = await withSlack.handler(
    new Request(`http://localhost:4000/auth/callback/slack?code=ana&state=${authorize.searchParams.get("state")}`, {
      headers: { cookie: sessionCookie(started) },
    }),
  )
  expect(callback.status).toBe(302)
  const accounts = await withSlack.handler(
    new Request("http://localhost:4000/auth/list-accounts", { headers: { cookie: sessionCookie(callback) } }),
  )
  expect(await accounts.json()).toMatchObject([{ providerId: "slack", accountId: "T01:U01" }])
})

const slackSignIn = async (code: string, callbackURL: string, cookie = "") => {
  const back = `${origin}/login`
  const started = await withSlack.handler(
    authRequest("/sign-in/social", { provider: "slack", callbackURL, errorCallbackURL: back }, cookie),
  )
  const state = new URL((await started.json()).url).searchParams.get("state") ?? ""
  return withSlack.handler(
    new Request(`${base}/auth/callback/slack?${new URLSearchParams({ code, state })}`, {
      headers: { cookie: [cookie, sessionCookie(started)].filter(Boolean).join("; ") },
    }),
  )
}

test("a provider sign-in joins through the invite link it started from, not one the person left before", async () => {
  const owner = sessionCookie(await signUp(withSlack, "owner@northstar.test", "Owner"))
  const link = await (
    await call(withSlack, owner, "POST", "/organization-invite-links", { spaceIds: [], expiresIn: "7d" })
  ).json()
  const organization = async (response: Response) =>
    (await (await call(withSlack, sessionCookie(response), "GET", "/me")).json()).organization

  expect(await organization(await slackSignIn("invited", `${origin}/join/${link.token}`))).toBeNull()

  const left = sessionCookie(await withSlack.handler(authRequest("/join-link/remember", { token: link.token })))
  expect(await organization(await slackSignIn("later", `${origin}/`, left))).toMatchObject({ name: "Acme" })
})

test("a provider sign-in to an account being deleted returns to the page with the reason", async () => {
  const cookie = sessionCookie(await slackSignIn("deleted", `${origin}/`))
  expect((await call(withSlack, cookie, "POST", "/me/deletion")).status).toBe(204)
  const refused = await slackSignIn("deleted", `${origin}/`)
  const back = new URL(refused.headers.get("location") ?? "")
  expect(back.pathname).toBe("/login")
  expect(back.searchParams.get("error")).toBe("ACCOUNT_BEING_DELETED")
})
