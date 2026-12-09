import { afterAll, expect, test } from "bun:test"
import { testEffect } from "@ren/core/testing"
import { ApiFixture } from "@ren/server/testing/api"
import { Effect } from "effect"
import { makeApp } from "./lib/app.js"

const app = makeApp()

afterAll(() => app.dispose())

test("answers a path with no operation with a problem document", async () => {
  const response = await app.handler(new Request("http://localhost/does-not-exist"))
  expect({ status: response.status, type: response.headers.get("content-type") }).toEqual({
    status: 404,
    type: "application/problem+json",
  })
  expect(await response.json()).toMatchObject({
    type: "about:blank",
    title: "Not Found",
    status: 404,
    detail: "No operation matches GET /does-not-exist.",
    code: "not_found",
    resolution: expect.stringContaining("/openapi.json"),
  })
})

test("gives an empty error response a problem document and keeps its headers", async () => {
  const response = await app.handler(new Request("http://localhost/mcp"))
  expect({
    status: response.status,
    type: response.headers.get("content-type"),
    challenge: response.headers.get("www-authenticate"),
  }).toMatchObject({ status: 401, type: "application/problem+json", challenge: expect.stringContaining("Bearer") })
  expect(await response.json()).toMatchObject({
    title: "Unauthorized",
    status: 401,
    detail: "GET /mcp failed with 401 Unauthorized.",
    code: "unauthorized",
  })
})

test("leaves a HEAD response without a body", async () => {
  const response = await app.handler(new Request("http://localhost/does-not-exist", { method: "HEAD" }))
  expect({ status: response.status, body: await response.text() }).toEqual({ status: 404, body: "" })
})

test("leaves typed API errors and successful responses as they are", async () => {
  const unauthorized = await app.handler(new Request("http://localhost/me"))
  const health = await app.handler(new Request("http://localhost/health"))
  expect({
    unauthorized: [unauthorized.status, unauthorized.headers.get("content-type"), await unauthorized.json()],
    health: [health.status, health.headers.get("content-type")],
  }).toEqual({
    unauthorized: [401, "application/json", { _tag: "UnauthorizedError", message: "Sign in to continue." }],
    health: [200, "application/json"],
  })
})

const it = testEffect(ApiFixture.layer)

it.live("answers a request that does not match the operation's schema with a problem document", () =>
  Effect.gen(function* () {
    const owner = yield* ApiFixture.owner()
    const response = yield* owner.request("GET", `/artifacts?spaceId=${owner.spaceId}&pageSize=many`)
    expect({ status: response.status, type: response.headers.get("content-type") }).toEqual({
      status: 400,
      type: "application/problem+json",
    })
    expect(yield* Effect.promise(() => response.json())).toMatchObject({
      title: "Bad Request",
      status: 400,
      code: "bad_request",
      resolution: expect.stringContaining("/openapi.json"),
    })
  }),
)
