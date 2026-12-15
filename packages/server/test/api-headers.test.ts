import { afterAll, expect, test } from "bun:test"
import { makeApp } from "./lib/app.js"

const app = makeApp()
const limited = makeApp(undefined, { config: { RATE_LIMIT: "2000" } })

afterAll(() => Promise.all([app.dispose(), limited.dispose()]))

test("names the API version on REST responses and tells caches it depends on the requested version", async () => {
  const health = await app.handler(new Request("http://localhost/health", { headers: { "Ren-Api-Version": "1" } }))
  const unauthorized = await app.handler(new Request("http://localhost/me"))
  expect([health.status, unauthorized.status]).toEqual([200, 401])
  for (const response of [health, unauthorized]) {
    expect(response.headers.get("ren-api-version")).toBe("1")
    expect(response.headers.get("vary")).toContain("Ren-Api-Version")
  }
})

test("refuses a request that asks for an API version Ren does not serve", async () => {
  const response = await app.handler(new Request("http://localhost/health", { headers: { "Ren-Api-Version": "2" } }))
  expect({ status: response.status, type: response.headers.get("content-type") }).toEqual({
    status: 400,
    type: "application/problem+json",
  })
  expect(await response.json()).toMatchObject({
    status: 400,
    code: "unsupported_api_version",
    detail: expect.stringContaining("2"),
  })
})

test("leaves the MCP route outside the REST version contract", async () => {
  const response = await limited.handler(new Request("http://localhost/mcp", { headers: { "Ren-Api-Version": "2" } }))
  expect(response.status).toBe(401)
  expect(response.headers.get("www-authenticate")).toContain("Bearer")
  expect(response.headers.get("ren-api-version")).toBeNull()
  expect(response.headers.get("ratelimit-policy")).toBeNull()
})

test("advertises the rate limit on REST responses when the deployment sets one", async () => {
  const unset = await app.handler(new Request("http://localhost/health"))
  const set = await limited.handler(new Request("http://localhost/health"))
  expect([unset.headers.get("ratelimit-policy"), set.headers.get("ratelimit-policy")]).toEqual([
    null,
    `"ip";q=2000;w=300`,
  ])
})
