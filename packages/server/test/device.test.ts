import { afterAll, describe, expect, test } from "bun:test"
import { call, makeApp, sessionCookie, signUp } from "./lib/app.js"
import { accessToken, makeMcpApp } from "./lib/mcp.js"

const logs: Array<string> = []

const app = makeMcpApp({ config: { DEVICE_RELAY: "server" }, logs })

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

const isOwnComputer = { isOwnComputer: true }

describe("device pairing", () => {
  test("a person sees which computer asks and from where, and connects it only with the tick", async () => {
    const ada = sessionCookie(await signUp(app, "ada@device.dev", "Ada"))
    const pairing = await start("203.0.113.20")
    const found = await call(app, ada, "POST", "/device-pairings/find", { code: pairing.code })
    expect(await found.json()).toMatchObject({ ...laptop, id: pairing.id, address: "203.0.113.20" })

    const approve = `/device-pairings/${pairing.id}/approve`
    expect((await call(app, ada, "POST", approve, {})).status).toBe(400)
    expect((await call(app, ada, "POST", approve, { isOwnComputer: false })).status).toBe(400)
    const claim = () => app.handler(json(`/device-pairings/${pairing.id}/claim`, { secret: pairing.secret }))
    expect(await (await claim()).json()).toEqual({ status: "waiting" })

    expect((await call(app, ada, "POST", approve, isOwnComputer)).status).toBe(200)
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
    expect((await app.handler(json(approve, isOwnComputer))).status).toBe(401)
    const authorization = `Bearer ${grace.token}`
    expect((await app.handler(new Request("http://localhost:4000/me", { headers: { authorization } }))).status).toBe(
      200,
    )
    expect((await app.handler(json(approve, isOwnComputer, { authorization }))).status).toBe(403)
    expect((await call(app, grace.cookie, "POST", approve, isOwnComputer)).status).toBe(200)
  })

  test("no log has a code, a secret or a device token", async () => {
    const owner = sessionCookie(await signUp(app, "katherine@device.dev", "Katherine"))
    const pairing = await start("203.0.113.22")
    await call(app, owner, "POST", "/device-pairings/find", { code: pairing.code })
    await call(app, owner, "POST", `/device-pairings/${pairing.id}/approve`, isOwnComputer)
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
