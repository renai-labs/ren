import { afterAll, describe, expect, test } from "bun:test"
import { Signature } from "@ren/schema/signature"
import { Effect, Schema } from "effect"
import { call, makeApp, origin, sessionCookie, signUp } from "./lib/app.js"
import { accessToken, makeMcpApp, organizationOf } from "./lib/mcp.js"

const key = await Effect.runPromise(Signature.generate("hands"))

const logs: Array<string> = []

// oxlint-disable-next-line ren/no-comments -- The address of the app ends with a slash, as people write it in a setting. A browser sends its origin without one.
const app = makeMcpApp({
  config: {
    DEVICE_RELAY: "server",
    TRUSTED_ORIGINS: `${origin}/`,
    REN_URL: "http://127.0.0.1:9",
    HAND_KEYS: Schema.encodeSync(Signature.PrivateKeys)([key.privateKey]),
  },
  logs,
})

const withoutRelay = makeApp()

afterAll(() => Promise.all([app.dispose(), withoutRelay.dispose()]))

const json = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost:4000${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })

const laptop = { name: "Ada’s MacBook", os: "macos", arch: "arm64" }

const start = async (address: string) =>
  (await app.handler(json("/device-pairings", laptop, { "x-forwarded-for": address }))).json()

const leave = (token: string) => app.handler(json("/device/leave", {}, { authorization: `Bearer ${token}` }))

const tick = async (cookie: string) => ({
  isOwnComputer: true,
  organizationId: await organizationOf(app, cookie),
  keepsCheckpoints: true,
  letsAgentsMove: true,
})

const inBrowser = (cookie: string, path: string, body: unknown = {}) =>
  app.handler(json(path, body, { cookie, origin }))

describe("device pairing", () => {
  test("a person sees which computer asks and from where, and connects it only with the tick", async () => {
    const ada = sessionCookie(await signUp(app, "ada@device.dev", "Ada"))
    const pairing = await start("203.0.113.20")
    const found = await call(app, ada, "POST", "/device-pairings/find", { code: pairing.code })
    expect(await found.json()).toMatchObject({ ...laptop, id: pairing.id, address: "203.0.113.20" })

    const approve = `/device-pairings/${pairing.id}/approve`
    const ticked = await tick(ada)
    expect((await inBrowser(ada, approve, { ...ticked, isOwnComputer: undefined })).status).toBe(400)
    expect((await inBrowser(ada, approve, { ...ticked, isOwnComputer: false })).status).toBe(400)
    const claim = () => app.handler(json(`/device-pairings/${pairing.id}/claim`, { secret: pairing.secret }))
    expect(await (await claim()).json()).toEqual({ status: "waiting" })

    expect((await inBrowser(ada, approve, ticked)).status).toBe(200)
    const claimed = await (await claim()).json()
    expect(claimed).toMatchObject({ status: "approved", deviceName: laptop.name, approvedBy: "Ada (ada@device.dev)" })
    expect((await (await call(app, ada, "GET", "/devices")).json()).items).toHaveLength(1)

    expect((await leave(claimed.deviceToken)).status).toBe(204)
    expect((await leave(claimed.deviceToken)).status).toBe(401)
    expect((await (await call(app, ada, "GET", "/devices")).json()).items).toEqual([])
  })

  test("only a sign-in in the browser approves a computer, not an access token of another program", async () => {
    const grace = await accessToken(app, "grace@device.dev")
    const pairing = await start("203.0.113.21")
    const approve = `/device-pairings/${pairing.id}/approve`
    expect((await app.handler(json("/device-pairings/find", { code: pairing.code }))).status).toBe(401)
    const ticked = await tick(grace.cookie)
    expect((await app.handler(json(approve, ticked))).status).toBe(401)
    const authorization = `Bearer ${grace.token}`
    expect((await app.handler(new Request("http://localhost:4000/me", { headers: { authorization } }))).status).toBe(
      200,
    )
    expect((await app.handler(json(approve, ticked, { authorization, origin }))).status).toBe(403)
    expect((await inBrowser(grace.cookie, approve, ticked)).status).toBe(200)
  })

  test("a page of another origin cannot approve or deny with the person's cookie, also without a preflight", async () => {
    const owner = sessionCookie(await signUp(app, "mary@device.dev", "Mary"))
    const pairing = await start("203.0.113.24")
    const ticked = await tick(owner)
    const send = (action: string, headers: Record<string, string>) =>
      app.handler(
        new Request(`http://localhost:4000/device-pairings/${pairing.id}/${action}`, {
          method: "POST",
          headers: { cookie: owner, ...headers },
          body: new TextEncoder().encode(JSON.stringify(ticked)),
        }),
      )
    const foreign = ["http://localhost:9999", "https://sibling.example", "null"].map((each) => ({ origin: each }))
    for (const headers of [...foreign, {}]) {
      expect((await send("approve", headers)).status).toBe(403)
      expect((await send("deny", headers)).status).toBe(403)
    }
    const claim = json(`/device-pairings/${pairing.id}/claim`, { secret: pairing.secret })
    expect(await (await app.handler(claim)).json()).toEqual({ status: "waiting" })
    expect((await send("approve", { origin, "content-type": "application/json" })).status).toBe(200)
  })

  test("an approval is for the organization that the page showed", async () => {
    const owner = sessionCookie(await signUp(app, "joan@device.dev", "Joan"))
    const other = await organizationOf(app, sessionCookie(await signUp(app, "other@device.dev", "Other")))
    const pairing = await start("203.0.113.25")
    const approve = `/device-pairings/${pairing.id}/approve`
    const ticked = await tick(owner)
    expect((await inBrowser(owner, approve, { ...ticked, organizationId: other })).status).toBe(409)
    expect((await inBrowser(owner, approve, ticked)).status).toBe(200)
  })

  test("an access token takes a space away from a device but cannot add one", async () => {
    const owner = await accessToken(app, "dorothy@device.dev")
    const pairing = await start("203.0.113.26")
    const approved = await inBrowser(owner.cookie, `/device-pairings/${pairing.id}/approve`, await tick(owner.cookie))
    const device = await approved.json()
    const team = await (await call(app, owner.cookie, "POST", "/spaces", { name: "Team" })).json()
    const update = (headers: Record<string, string>, spaceIds: ReadonlyArray<string>) =>
      app.handler(
        new Request(`http://localhost:4000/devices/${device.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify({ spaceIds }),
        }),
      )
    const authorization = `Bearer ${owner.token}`
    const shared = [...device.spaceIds, team.id]
    const refused = await update({ authorization }, shared)
    expect(refused.status).toBe(403)
    expect((await refused.json()).message).toContain(`/settings/machines/${device.id}`)
    expect((await update({ cookie: owner.cookie, origin: "http://localhost:9999" }, shared)).status).toBe(403)
    expect((await update({ cookie: owner.cookie, origin }, shared)).status).toBe(200)
    const removed = await update({ authorization }, [team.id])
    expect((await removed.json()).spaceIds).toEqual([team.id])
  })

  test("the person chooses both switches when they approve, and an approval without them is refused", async () => {
    const owner = sessionCookie(await signUp(app, "karen@device.dev", "Karen"))
    const pairing = await start("203.0.113.28")
    const approve = `/device-pairings/${pairing.id}/approve`
    const ticked = await tick(owner)
    expect((await inBrowser(owner, approve, { ...ticked, keepsCheckpoints: undefined })).status).toBe(400)
    expect((await inBrowser(owner, approve, { ...ticked, letsAgentsMove: undefined })).status).toBe(400)
    const approved = await inBrowser(owner, approve, { ...ticked, keepsCheckpoints: false })
    expect(await approved.json()).toMatchObject({ keepsCheckpoints: false, letsAgentsMove: true })
  })

  test("an access token turns a switch of a device off but not on, and a page of another origin turns none on", async () => {
    const owner = await accessToken(app, "frances@device.dev")
    const pairing = await start("203.0.113.29")
    const approved = await inBrowser(owner.cookie, `/device-pairings/${pairing.id}/approve`, await tick(owner.cookie))
    const device = await approved.json()
    const update = (headers: Record<string, string>, change: unknown) =>
      app.handler(
        new Request(`http://localhost:4000/devices/${device.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(change),
        }),
      )
    const authorization = `Bearer ${owner.token}`
    for (const name of ["keepsCheckpoints", "letsAgentsMove"]) {
      expect((await update({ authorization }, { [name]: true })).status).toBe(200)
      expect((await (await update({ authorization }, { [name]: false })).json())[name]).toBe(false)
      const refused = await update({ authorization }, { name: "Renamed", [name]: true })
      expect(refused.status).toBe(403)
      expect((await refused.json()).message).toContain(`/settings/machines/${device.id}`)
      expect((await update({ cookie: owner.cookie, origin: "http://localhost:9999" }, { [name]: true })).status).toBe(
        403,
      )
      const now = await (await call(app, owner.cookie, "GET", `/devices/${device.id}`)).json()
      expect(now).toMatchObject({ name: device.name, [name]: false })
      expect((await (await update({ cookie: owner.cookie, origin }, { [name]: true })).json())[name]).toBe(true)
    }
  })

  test("a computer cannot ask with a name that hides or imitates text", async () => {
    for (const name of ["Ada\u202Eevil", "Ada\nApproved", "x".repeat(65)]) {
      const asked = json("/device-pairings", { ...laptop, name }, { "x-forwarded-for": "203.0.113.27" })
      expect((await app.handler(asked)).status).toBe(400)
    }
  })

  test("no log has a code, a secret or a device token", async () => {
    const owner = sessionCookie(await signUp(app, "katherine@device.dev", "Katherine"))
    const pairing = await start("203.0.113.22")
    await call(app, owner, "POST", "/device-pairings/find", { code: pairing.code })
    await inBrowser(owner, `/device-pairings/${pairing.id}/approve`, await tick(owner))
    const claimed = await (
      await app.handler(json(`/device-pairings/${pairing.id}/claim`, { secret: pairing.secret }))
    ).json()
    await leave(claimed.deviceToken)
    const logged = logs.join("\n")
    expect(logged).toContain(pairing.id)
    expect(logged).not.toContain(pairing.code)
    expect(logged).not.toContain(pairing.secret)
    expect(logged).not.toContain(claimed.deviceToken)
  })

  test("one network gets 429 after 10 new codes in a minute", async () => {
    const statuses = await Array.fromAsync({ length: 11 }, async () =>
      app.handler(json("/device-pairings", laptop, { "x-forwarded-for": "203.0.113.23" })),
    )
    expect(statuses.map((response) => response.status)).toEqual([...Array.from({ length: 10 }, () => 200), 429])
  })

  test("a Ren with no relay starts no pairing and says that it cannot connect a device", async () => {
    const owner = sessionCookie(await signUp(withoutRelay, "owner@device.dev", "Owner"))
    expect((await withoutRelay.handler(json("/device-pairings", laptop))).status).toBe(404)
    expect(await (await call(withoutRelay, owner, "GET", "/devices")).json()).toMatchObject({
      items: [],
      canConnect: false,
    })
  })
})
