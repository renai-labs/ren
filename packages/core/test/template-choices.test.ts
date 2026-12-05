import { describe, expect, test } from "bun:test"
import { Space } from "@ren/schema/space"
import { Template } from "@ren/schema/template"
import { TemplateInstall } from "@ren/schema/template-install"
import { Schema } from "effect"
import { TemplateChoices } from "../src/template-choices.js"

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

const onboarding = {
  "review-mode": {
    title: "Choose when to review",
    agent: "reviewer",
    description: "Ask whether to review automatically or on mention.",
  },
  "brief-time": { title: "Choose a brief time", agent: "writer", description: "Ask for a time zone." },
}

const spaceId = Space.ID.create()

const entry = (source: Record<string, unknown> = fragment) =>
  Schema.decodeUnknownSync(Template.Entry, { onExcessProperty: "error" })({
    slug: "example",
    name: "Example",
    description: "An example template.",
    publisher: "ren",
    fragment: source,
    listing: {},
    onboarding,
  })

const input = (overrides: Partial<TemplateInstall.Input> = {}): TemplateInstall.Input => ({
  slug: "example",
  destination: { kind: "new", name: "Example", slug: "example" },
  ...overrides,
})

describe("template choices", () => {
  test("installs the declared triggers and schedules, and the onboarding of the selected agents", () => {
    const all = TemplateChoices.resolve(entry(), input())
    expect(all.problems).toEqual([])
    expect(all.channels[0]?.triggers).toEqual([{ id: "pull_request_ready", prompt: "Review this pull request." }])
    expect(all.schedules[0]?.declaration).toMatchObject({ cron: "0 9 * * 1-5", timeZone: "UTC" })
    expect(all.onboarding.map((item) => item.slug)).toEqual(["review-mode", "brief-time"])

    const writer = TemplateChoices.resolve(
      entry(),
      input({ destination: { kind: "existing", spaceId }, agents: ["writer"] }),
    )
    expect(writer.agents.map((agent) => agent.name)).toEqual(["writer"])
    expect(writer.channels).toEqual([])
    expect(writer.schedules).toEqual([])
    expect(writer.onboarding.map((item) => item.slug)).toEqual(["brief-time"])
  })

  test("keeps channels that do not name an agent, and chat only removes every channel", () => {
    const withGeneral = entry({
      ...fragment,
      channels: { ...fragment.channels, general: { kind: "slack", purpose: "Talk to Ren" } },
    })
    const existing = TemplateChoices.resolve(
      withGeneral,
      input({ destination: { kind: "existing", spaceId }, agents: ["writer"] }),
    )
    expect(existing.channels.map((channel) => channel.slug)).toEqual(["general"])
    const chatOnly = TemplateChoices.resolve(
      withGeneral,
      input({ destination: { kind: "existing", spaceId }, agents: ["writer"], chatOnly: true }),
    )
    expect(chatOnly.channels).toEqual([])
  })

  test("remaps installed names but keeps source slugs in declarations", () => {
    const result = TemplateChoices.resolve(
      entry(),
      input({
        destination: { kind: "existing", spaceId },
        agents: ["reviewer"],
        names: { reviewer: "critic" },
      }),
    )
    expect(result.problems).toEqual([])
    expect(result.agents).toMatchObject([{ source: "reviewer", name: "critic", declaration: fragment.agents.reviewer }])
    expect(result.channels[0]?.declaration.agent).toBe("reviewer")
  })

  test("reports duplicate mapped names, reserved names and unknown names", () => {
    const result = TemplateChoices.resolve(
      entry(),
      input({
        destination: { kind: "existing", spaceId },
        agents: ["reviewer", "writer", "missing"],
        names: { reviewer: "critic", writer: "critic" },
      }),
    )
    expect(result.problems).toContainEqual({
      code: "unknown-agent",
      subject: "missing",
      message: "Unknown agent “missing”.",
    })
    expect(result.problems).toContainEqual({
      code: "duplicate-agent-name",
      subject: "critic",
      message: "Two agents are named “critic”.",
    })
    const reserved = TemplateChoices.resolve(
      entry(),
      input({
        destination: { kind: "existing", spaceId },
        agents: ["reviewer"],
        names: { reviewer: "ren" },
      }),
    )
    expect(reserved.problems).toContainEqual({
      code: "reserved-agent-name",
      subject: "ren",
      message: "The name “ren” is reserved.",
    })
  })

  test("rejects a subset of agents for a new space", () => {
    const result = TemplateChoices.resolve(entry(), input({ agents: ["reviewer"] }))
    expect(result.problems).toContainEqual({
      code: "agent-subset",
      message: "The new space installs every agent in the template.",
    })
    expect(result.agents.map((agent) => agent.name)).toEqual(["reviewer", "writer"])
  })
})
