import { afterAll, expect, test } from "bun:test"
import { makeApp } from "./lib/app.js"

const app = makeApp()
const limited = makeApp(undefined, { config: { RATE_LIMIT: "2000" } })

afterAll(() => Promise.all([app.dispose(), limited.dispose()]))

test("names the API version on every response, errors included", async () => {
  const health = await app.handler(new Request("http://localhost/health"))
  const missing = await app.handler(new Request("http://localhost/does-not-exist"))
  expect([health.headers.get("ren-api-version"), missing.headers.get("ren-api-version")]).toEqual(["1", "1"])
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

test("advertises the rate limit when the deployment sets one, except on paths the limit skips", async () => {
  const unset = await app.handler(new Request("http://localhost/health"))
  const set = await limited.handler(new Request("http://localhost/does-not-exist"))
  const mcp = await limited.handler(new Request("http://localhost/mcp"))
  expect([unset, set, mcp].map((response) => response.headers.get("ratelimit-policy"))).toEqual([
    null,
    `"ip";q=2000;w=300`,
    null,
  ])
})
