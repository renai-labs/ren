import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { Template } from "../src/template.js"

const fragment = Schema.decodeUnknownSync(Template.Fragment, { onExcessProperty: "error" })

describe("template entries", () => {
  const entry = {
    slug: "example-review",
    name: "Example Review",
    description: "Review a pull request.",
    publisher: "ren",
    fragment: { agents: { reviewer: { description: "Read the diff." } } },
    listing: {},
  }
  const compile = (extra: Record<string, unknown>) =>
    Schema.decodeUnknownSync(Template.Entry, { onExcessProperty: "error" })({ ...entry, ...extra })
  const task = { title: "Choose when to review", agent: "reviewer", description: "Ask, then apply the answer." }

  test("is a space template with no onboarding by default", () => {
    expect(compile({})).toMatchObject({ kind: "space", onboarding: {} })
  })

  test("gives each onboarding task to an agent of the template", () => {
    expect(compile({ onboarding: { "review-mode": task } }).onboarding["review-mode"]?.agent).toBe("reviewer")
    expect(() => compile({ onboarding: { "review-mode": { ...task, agent: "missing" } } })).toThrow(
      'declares no agent "missing"',
    )
  })
})

describe("template fragments", () => {
  test("repository triggers belong to GitHub and unknown events stay invalid", () => {
    const channel = (kind: string, event: string) =>
      fragment({
        channels: { releases: { kind, purpose: "Track releases", triggers: { [event]: {} } } },
      })
    expect(channel("github", "release_published").channels.releases?.kind).toBe("github")
    expect(channel("github", "issue_opened").channels.releases?.kind).toBe("github")
    expect(() => channel("slack", "release_published")).toThrow("Unsupported channel trigger")
    expect(() => channel("github", "push")).toThrow("Unsupported channel trigger")
  })

  test("GitHub belongs to channels, not app dependencies or webhook presets", () => {
    expect(() => fragment({ uses: { apps: ["github"] } })).toThrow("GitHub channel")
    expect(() => fragment({ webhooks: { issues: { app: "github", preset: "issue-opened" } } })).toThrow(
      "GitHub channel",
    )
  })

  test("accepts an agent without requiring a space name or a factory", () => {
    const result = fragment({ agents: { writer: { description: "Write a brief." } }, uses: { apps: ["notion"] } })
    expect(result.name).toBeUndefined()
    expect(result.factory).toBeUndefined()
    expect(result.uses.apps).toEqual(["notion"])
  })

  test("rejects a destination wrapper, a rename and the space's runtime", () => {
    expect(() => fragment({ spaces: { briefing: {} } })).toThrow()
    expect(() => fragment({ hand: { placement: "none" } })).toThrow()
    expect(() => fragment({ brain: {} })).toThrow()
    expect(() => fragment({ agents: { writer: { renamedFrom: ["other"] } } })).toThrow()
    expect(() => fragment({ uses: { apps: ["notion", "notion"] } })).toThrow()
  })

  describe("custom apps", () => {
    const skill = { type: "content", description: "Check a diff.", instructions: "Read the diff first." }
    const app = { name: "Review Tools", description: "Review skills.", skills: { "review-diff": skill } }
    const reject = (changes: Record<string, unknown>, slug = "review-tools", message = "holds only skills") =>
      expect(() => fragment({ apps: { [slug]: { ...app, ...changes } } })).toThrow(message)

    test("accepts an app that holds only skills written in the template", () => {
      expect(Object.keys(fragment({ apps: { "review-tools": app } }).apps["review-tools"]?.skills ?? {})).toEqual([
        "review-diff",
      ])
    })

    test("rejects anything else an app can hold", () => {
      reject({ skills: {} })
      reject({
        mcps: {
          docs: {
            name: "Docs",
            description: "Docs search.",
            transport: { type: "remote", url: "https://mcp.example.com" },
            auth: { type: "none" },
          },
        },
      })
      reject({ requiredCredentials: [{ kind: "env", name: "TOKEN" }] })
      reject({ dependsOn: ["notion"] })
      reject({ skills: { "review-diff": { type: "upstream", upstream: { url: "https://example.com/x", path: "." } } } })
      reject({ skills: { "review-diff": { ...skill, requiredCredentials: [{ kind: "env", name: "TOKEN" }] } } })
    })

    test("leaves room for the install suffix and keeps registry slugs apart", () => {
      reject({}, "a".repeat(58), "characters or fewer for a template app slug")
      expect(() => fragment({ apps: { notion: app }, uses: { apps: ["notion"] } })).toThrow()
    })

    test("rejects a skill that two apps define", () => {
      expect(() => fragment({ apps: { "review-tools": app, "more-tools": app } })).toThrow("Move it into an app")
    })
  })

  test("checks native references and install defaults", () => {
    const schedule = { cron: "0 9 * * 1-5", timeZone: "UTC", message: "Draft a brief." }
    expect(() => fragment({ schedules: { brief: schedule } })).toThrow()
    expect(() => fragment({ schedules: { brief: { ...schedule, enabled: false, agent: "missing" } } })).toThrow()
    expect(() => fragment({ webhooks: { alerts: { message: "Read the event.", mode: "live" } } })).toThrow()
    expect(() => fragment({ factory: { agents: [{ agent: "ren" }] } })).toThrow()
  })
})
