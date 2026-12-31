import { expect, test } from "bun:test"
import { Route } from "../src/route.js"

test("a route keeps the names of query parameters and none of their values", () => {
  expect(Route.from(new URL("https://app.test/reset?token=secret&tab=2&tab=3#key=secret"))).toBe("/reset?tab&token")
  expect(Route.from(new URL("https://app.test/invite?eyJhbGci&tab=2"))).toBe("/invite?tab")
})
