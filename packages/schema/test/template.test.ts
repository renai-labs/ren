import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { Template } from "../src/template.js"

const fragment = Schema.decodeUnknownSync(Template.Fragment, { onExcessProperty: "error" })

describe("template install choices", () => {
  const entry = {
    slug: "example-review",
    name: "Example Review",
    description: "Review a pull request.",
    publisher: "ren",
    fragment: {
      agents: { reviewer: { description: "Read the diff." } },
      channels: {
        repository: { kind: "github", purpose: "Review", agent: "reviewer", triggers: { pull_request_ready: {} } },
      },
    },
  }
  const compile = (settings: Record<string, unknown>) =>
    Schema.decodeUnknownSync(Template.Entry, { onExcessProperty: "error" })({ ...entry, listing: { setup: settings } })
  const mode = {
    type: "choice",
    label: "When should the reviewer run?",
    target: { kind: "channel.triggers", resource: "repository" },
    options: {
      ready: { label: "When ready", value: ["pull_request_ready"] },
      mention: { label: "On mention", value: [] },
    },
  }
  test("offers mention-only without inventing a trigger or changing the source", () => {
    expect(compile({ mode }).kind).toBe("space")
    expect(compile({ mode }).fragment.channels.repository?.triggers).toEqual({ pull_request_ready: {} })
    expect(() =>
      compile({ mode: { ...mode, options: { ...mode.options, push: { label: "On push", value: ["push"] } } } }),
    ).toThrow("undeclared trigger")
  })
  test("rejects a repeated trigger and ambiguous defaults", () => {
    expect(() =>
      compile({
        mode: { ...mode, options: { ready: { label: "Ready", value: ["pull_request_ready", "pull_request_ready"] } } },
      }),
    ).toThrow()
    expect(() => compile({ mode: { ...mode, options: { ...mode.options, again: mode.options.ready } } })).toThrow(
      "One option must match",
    )
  })
  test("requires an agent preference to name a real option", () => {
    const detail = {
      type: "choice",
      label: "Report length",
      target: { kind: "agent.preference", resource: "reviewer" },
      options: { short: { label: "Short", value: "brief" } },
    }
    expect(compile({ detail: { ...detail, default: "short" } }).listing.setup?.detail).toBeDefined()
    expect(() => compile({ detail: { ...detail, default: "missing" } })).toThrow("listed default")
  })
})

describe("template fragments", () => {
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
