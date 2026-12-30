import { afterAll, expect, test } from "bun:test"
import { Layer } from "effect"
import { exportJWK, exportPKCS8, generateKeyPair, jwtVerify, SignJWT } from "jose"
import { AppleSignIn } from "../src/apple-sign-in.js"
import { Routes } from "../src/routes.js"
import { authRequest, call, makeApp, sessionCookie, signUp } from "./lib/app.js"

const app = makeApp()

const clientKey = await generateKeyPair("ES256", { extractable: true })
const appleKey = await generateKeyPair("RS256")
const publicKey = await exportJWK(appleKey.publicKey)
const revoked = Promise.withResolvers<string>()
const allowRevocation = Promise.withResolvers<void>()
const nonce = crypto.randomUUID()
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
    const code = body.get("code")
    const token = await new SignJWT({
      nonce: new Bun.CryptoHasher("sha256").update(nonce).digest("hex"),
      ...(code === "returning"
        ? {}
        : {
            email: code === "notify" ? "grace@private.icloud.com" : "ada@privaterelay.appleid.com",
            email_verified: code === "unverified" ? "false" : "true",
          }),
    })
      .setProtectedHeader({ alg: "RS256", kid: "apple" })
      .setIssuedAt()
      .setExpirationTime("5m")
      .setAudience(code === "other-app" ? "other.app" : "test.ren.ios")
      .setIssuer("https://appleid.apple.com")
      .setSubject(code === "notify" ? "notify-user" : "apple-user")
      .sign(appleKey.privateKey)
    return Response.json({ id_token: token, refresh_token: `refresh-${code}` })
  },
})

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
  },
)

const slackServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) => {
    const path = new URL(request.url).pathname
    if (path === "/api/openid.connect.token")
      return Response.json({ ok: true, access_token: "xoxp-ana", token_type: "Bearer" })
    if (path === "/api/openid.connect.userInfo" && request.headers.get("authorization") === "Bearer xoxp-ana")
      return Response.json({
        ok: true,
        sub: "U01",
        email: `ana-${crypto.randomUUID()}@acme.test`,
        email_verified: true,
        name: "Ana",
        "https://slack.com/team_id": "T01",
        "https://slack.com/user_id": "U01",
      })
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

test("a signed-in user can start linking Apple with the web Services ID", async () => {
  const cookie = sessionCookie(await signUp(withApple, "link@example.org"))
  const request = authRequest("/link-social", { provider: "apple", callbackURL: "http://localhost:5173/app" }, cookie)
  const result = await withApple.handler(request)
  expect(result.status).toBe(200)
  const url = new URL((await result.json()).url)
  expect(url.origin).toBe(AppleSignIn.issuer)
  expect(url.searchParams.get("client_id")).toBe("test.ren.web")
})

test("Apple consent revocation signs the user out only after verification", async () => {
  const cookie = sessionCookie(await nativeApple("notify"))
  const notify = async (audience: string) => {
    const payload = await new SignJWT({
      events: { type: "consent-revoked", sub: "notify-user", event_time: Math.floor(Date.now() / 1000) },
    })
      .setProtectedHeader({ alg: "RS256", kid: "apple" })
      .setIssuer(AppleSignIn.issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setJti(crypto.randomUUID())
      .sign(appleKey.privateKey)
    return withApple.handler(authRequest("/apple/notifications", { payload }))
  }
  expect((await notify("unrelated.app")).status).toBe(401)
  expect((await call(withApple, cookie, "GET", "/me")).status).toBe(200)
  expect((await notify("test.ren.ios")).status).toBe(200)
  expect((await call(withApple, cookie, "GET", "/me")).status).toBe(401)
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
