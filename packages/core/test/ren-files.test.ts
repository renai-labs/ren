import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { RenFiles } from "../src/settings/ren-files.js"

describe("RenFiles.read", () => {
  test("loads Ren's own files: the Ren layer's instructions, each agent's Markdown and every skill folder", async () => {
    const defaults = await Effect.runPromise(RenFiles.read())
    const skills = Object.entries(defaults.skills ?? {})
    expect([
      Boolean(defaults.settings.instructions?.trim()),
      defaults.agents.every((agent) => Boolean(agent.settings.instructions?.trim())),
      skills.length > 0,
      skills.every((entry) => entry[1].description.length > 0 && entry[1].instructions.trim().length > 0),
    ]).toEqual([true, true, true, true])
  })
})
