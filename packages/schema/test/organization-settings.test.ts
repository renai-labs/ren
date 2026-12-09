import { describe, expect, test } from "bun:test"
import { Exit, Schema } from "effect"
import { OrganizationSettings } from "../src/organization-settings.js"

const decode = Schema.decodeUnknownExit(OrganizationSettings.SettingsInput)

describe("OrganizationSettings.SettingsInput", () => {
  test("accepts an IANA time zone", () => {
    expect(Exit.isSuccess(decode({ timezone: "Asia/Kolkata" }))).toBe(true)
  })

  test("refuses a misspelled time zone, as in the deployment's settings file", () => {
    expect(Exit.isFailure(decode({ timezone: "Asia/Kolkatta" }))).toBe(true)
  })
})
