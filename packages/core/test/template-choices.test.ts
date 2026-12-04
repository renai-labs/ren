import { describe, expect, test } from "bun:test"
import { Template } from "@ren/schema/template"
import { TemplateInstall } from "@ren/schema/template-install"
import { Schema } from "effect"
import { TemplateChoices } from "../src/template-choices.js"

const entry = (fragment: Record<string, unknown>, setup?: Record<string, unknown>) =>
  Schema.decodeUnknownSync(Template.Entry, { onExcessProperty: "error" })({
    slug: "example",
    name: "Example",
    description: "An example template.",
    publisher: "ren",
    fragment,
    listing: setup === undefined ? {} : { setup },
  })

const input = (overrides: Partial<TemplateInstall.Input> = {}): TemplateInstall.Input => ({
  slug: "example",
  destination: { kind: "new", name: "Example", slug: "example" },
  ...overrides,
})

const setup = {
  mode: {
    type: "choice",
    label: "When should the reviewer run?",
    target: { kind: "channel.triggers", resource: "repository" },
    options: {
      ready: { label: "When ready", value: ["pull_request_ready"] },
      mention: { label: "On mention", value: [] },
    },
  },
  time: {
    type: "timezone",
    label: "Time zone",
    target: { kind: "schedule.timeZone", resource: "brief" },
  },
  cron: {
    type: "choice",
    label: "How often?",
    target: { kind: "schedule.cron", resource: "brief" },
    options: {
      weekdays: { label: "Weekdays", value: "0 9 * * 1-5" },
      daily: { label: "Daily", value: "0 8 * * *" },
    },
  },
  detail: {
    type: "choice",
    label: "How much detail?",
    target: { kind: "agent.preference", resource: "reviewer" },
    default: "short",
    options: {
      short: { label: "Short", value: "brief" },
      long: { label: "Long", value: "detailed" },
    },
  },
}

const fragment = {
  agents: {
    reviewer: { description: "Review the change." },
    writer: { description: "Write the summary." },
  },
  channels: {
    repository: {
      kind: "github",
      purpose: "Review pull requests",
      agent: "reviewer",
      triggers: { pull_request_ready: { prompt: "Review this pull request." } },
    },
  },
  schedules: {
    brief: {
      cron: "0 9 * * 1-5",
      timeZone: "UTC",
      message: "Draft a brief.",
      enabled: false,
    },
  },
}

describe("template choices", () => {
  test("resolves defaults and applies typed answers for a new space", () => {
    const result = TemplateChoices.resolve(
      entry(fragment, setup),
      input({
        answers: { mode: "mention", time: "Europe/Berlin", cron: "daily", detail: "long" },
      }),
    )
    expect(result.problems).toEqual([])
    expect(result.agents.map((agent) => agent.name)).toEqual(["reviewer", "writer"])
    expect(result.channels[0]?.triggers).toEqual([])
    expect(result.channels[0]?.declaration.triggers).toBeUndefined()
    expect(result.schedules[0]?.declaration.cron).toBe("0 8 * * *")
    expect(result.schedules[0]?.declaration.timeZone).toBe("Europe/Berlin")
    expect(result.preferences).toEqual({ reviewer: { detail: "detailed" } })
  })

  test("skips unselected resources and rejects answers for them", () => {
    const result = TemplateChoices.resolve(
      entry(fragment, setup),
      input({
        destination: { kind: "existing", spaceId: "space" },
        agents: ["writer"],
        answers: { mode: "mention", time: "Not/AZone", detail: "long" },
      }),
    )
    expect(result.problems).toEqual([
      "Answer “mode” applies to a skipped resource.",
      "Answer “time” applies to a skipped resource.",
      "Answer “detail” applies to a skipped resource.",
    ])
    expect(result.agents.map((agent) => agent.name)).toEqual(["writer"])
    expect(result.channels).toEqual([])
    expect(result.schedules).toEqual([])
    expect(result.preferences).toEqual({})
  })

  test("keeps channels that do not name an agent, and chat only removes every channel", () => {
    const withGeneral = entry(
      {
        ...fragment,
        channels: {
          ...fragment.channels,
          general: { kind: "slack", purpose: "Talk to Ren" },
        },
      },
      setup,
    )
    const existing = TemplateChoices.resolve(
      withGeneral,
      input({ destination: { kind: "existing", spaceId: "space" }, agents: ["writer"] }),
    )
    expect(existing.channels.map((channel) => channel.slug)).toEqual(["general"])
    const chatOnly = TemplateChoices.resolve(
      withGeneral,
      input({ destination: { kind: "existing", spaceId: "space" }, agents: ["writer"], chatOnly: true }),
    )
    expect(chatOnly.channels).toEqual([])
  })

  test("remaps installed names but keeps source slugs in declarations", () => {
    const result = TemplateChoices.resolve(
      entry(fragment, setup),
      input({
        destination: { kind: "existing", spaceId: "space" },
        agents: ["reviewer"],
        names: { reviewer: "critic" },
      }),
    )
    expect(result.problems).toEqual([])
    expect(result.agents).toMatchObject([{ source: "reviewer", name: "critic", declaration: fragment.agents.reviewer }])
    expect(result.channels[0]?.declaration.agent).toBe("reviewer")
    expect(result.preferences).toEqual({ reviewer: { detail: "brief" } })
  })

  test("reports duplicate mapped names, reserved names, unknown names and unknown answers", () => {
    const result = TemplateChoices.resolve(
      entry(fragment, setup),
      input({
        destination: { kind: "existing", spaceId: "space" },
        agents: ["reviewer", "writer", "missing"],
        names: { reviewer: "critic", writer: "critic" },
        answers: { nope: "value" },
      }),
    )
    expect(result.problems).toContain("Unknown agent “missing”.")
    expect(result.problems).toContain("Two agents are named “critic”.")
    expect(result.problems).toContain("Unknown answer “nope”.")
    const reserved = TemplateChoices.resolve(
      entry(fragment, setup),
      input({
        destination: { kind: "existing", spaceId: "space" },
        agents: ["reviewer"],
        names: { reviewer: "ren" },
      }),
    )
    expect(reserved.problems).toContain("The name “ren” is reserved.")
  })

  test("rejects a subset of agents for a new space", () => {
    const result = TemplateChoices.resolve(entry(fragment, setup), input({ agents: ["reviewer"] }))
    expect(result.problems).toContain("The new space installs every agent in the template.")
    expect(result.agents.map((agent) => agent.name)).toEqual(["reviewer", "writer"])
  })

  test("rejects an invalid IANA time zone and keeps the declared default", () => {
    const result = TemplateChoices.resolve(entry(fragment, setup), input({ answers: { time: "Mars/Base" } }))
    expect(result.problems.some((problem) => problem.includes("IANA"))).toBe(true)
    expect(result.schedules[0]?.declaration.timeZone).toBe("UTC")
  })
})
