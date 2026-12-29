import { expect, test } from "bun:test"
import { Signoff } from "./signoff.js"

test("only a version comparison against the current local baseline is evidence", () => {
  const run: Signoff.Run = { package: "ren", script: "test:versions", passed: false, durationMs: 1 }
  const baseline = "a".repeat(40)
  const recorded = { ...run, baseline }
  expect(Signoff.versions(recorded, baseline)).toBe(recorded)
  expect(Signoff.versions(run, baseline)).toBeUndefined()
  expect(Signoff.versions(recorded, "b".repeat(40))).toBeUndefined()
  expect(Signoff.versions(recorded, undefined)).toBeUndefined()
  expect(Signoff.versions(run, undefined)).toBeUndefined()
})
