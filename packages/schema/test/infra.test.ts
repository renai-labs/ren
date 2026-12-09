import { describe, expect, test } from "bun:test"
import { Exit, Schema } from "effect"
import { Infra } from "../src/infra.js"
import { App } from "../src/app.js"

const agent = { description: "Writes the code." }

const app = (fields: Record<string, unknown> = {}) => ({
  name: "Release notes",
  description: "Writes notes.",
  ...fields,
})

const decode = (spaces: Record<string, unknown>) =>
  Schema.decodeUnknownExit(Infra.Spec)({ org: { settings: {} }, spaces })

describe("Infra.Spec", () => {
  test("rejects a Linear channel and a Linear binding: the spec maps GitHub and Slack, not Linear", () => {
    expect(
      Exit.isFailure(decode({ home: { name: "Home", channels: { tickets: { kind: "linear", purpose: "T" } } } })),
    ).toBe(true)
    expect(
      Exit.isFailure(
        Schema.decodeUnknownExit(Infra.Bindings)({
          organization: "acme",
          spaces: { home: { channels: { tickets: { kind: "linear", projectId: "P1" } } } },
        }),
      ),
    ).toBe(true)
  })

  test("a space uses an agent that another space owns", () => {
    const exit = decode({
      engineering: { name: "Engineering", agents: { build: agent } },
      support: { name: "Support", uses: { agents: ["build"] } },
    })
    expect(Exit.isSuccess(exit)).toBe(true)
  })

  test("rejects an agent that two spaces define", () => {
    const exit = decode({
      engineering: { name: "Engineering", agents: { build: agent } },
      support: { name: "Support", agents: { build: agent } },
    })
    expect(String(exit)).toContain('Agent "build" is defined in engineering and support.')
  })

  test("rejects an agent with a reserved name", () => {
    const exit = decode({ engineering: { name: "Engineering", agents: { ren: agent } } })
    expect(String(exit)).toContain("The name ren is reserved.")
  })

  test("rejects a timezone in a space or an agent, and one in org.yaml that is not IANA", () => {
    const settings = { timezone: "Asia/Kolkata" }
    const exit = decode({ engineering: { name: "Engineering", settings, agents: { build: { ...agent, settings } } } })
    expect(String(exit).split("Timezone is an organization setting. Set it in org.yaml.")).toHaveLength(3)
    const org = (timezone: string) =>
      Schema.decodeUnknownExit(Infra.Spec)({ org: { settings: { timezone } }, spaces: {} })
    expect(Exit.isSuccess(org("Asia/Kolkata"))).toBe(true)
    expect(String(org("IST"))).toContain('Use an IANA time zone, for example "Europe/Berlin".')
  })

  test("rejects a use of an agent that no space defines", () => {
    const exit = decode({ support: { name: "Support", uses: { agents: ["build"] } } })
    expect(String(exit)).toContain('Space "support" uses agent "build", which no space defines.')
  })

  test("rejects a use of an agent that the space owns", () => {
    const exit = decode({ engineering: { name: "Engineering", agents: { build: agent }, uses: { agents: ["build"] } } })
    expect(String(exit)).toContain('Space "engineering" owns agent "build", so it does not list it in uses.')
  })

  test("rejects an app that two spaces define", () => {
    const exit = decode({
      engineering: { name: "Engineering", apps: { "release-notes": app() } },
      support: { name: "Support", apps: { "release-notes": app() } },
    })
    expect(String(exit)).toContain('App "release-notes" is defined in engineering and support.')
  })

  test("rejects a skill that two apps define", () => {
    const skill = { type: "upstream", upstream: { url: "https://github.com/acme/skills.git", path: "." } }
    const exit = decode({
      engineering: { name: "Engineering", apps: { "release-notes": app({ skills: { changelog: skill } }) } },
      support: { name: "Support", apps: { "support-notes": app({ skills: { changelog: skill } }) } },
    })
    expect(String(exit)).toContain(
      'Skill "changelog" is defined in apps release-notes and support-notes. Move it into an app that both depend on.',
    )
  })

  test("rejects a schedule on an agent that is not in its space", () => {
    const exit = decode({
      engineering: { name: "Engineering", agents: { build: agent } },
      support: {
        name: "Support",
        schedules: { digest: { agent: "build", cron: "0 9 * * *", timeZone: "Europe/Berlin", message: "Post." } },
      },
    })
    expect(String(exit)).toContain(
      'Schedule "digest" in space "support" runs on agent "build", which is not in the space.',
    )
  })

  test("a space's brain and hand name environment templates that the spec declares", () => {
    const runtime = (environments: Record<string, unknown>) =>
      Schema.decodeUnknownExit(Infra.Spec)({
        org: { settings: {} },
        environments,
        spaces: {
          engineering: {
            name: "Engineering",
            brain: { environment: "Python" },
            hand: { placement: "remote", environment: "Node" },
          },
        },
      })
    const declared = { provider: "docker", config: { image: "python:3.13" } }
    expect(Exit.isSuccess(runtime({ Python: declared, Node: declared }))).toBe(true)
    const exit = runtime({ Python: declared })
    expect(String(exit)).toContain(
      'The hand of space "engineering" names environment template "Node", which the folder does not declare.',
    )
    expect(String(exit)).not.toContain('"Python"')
  })

  test("a factory names the agents of its space, ren included", () => {
    const factory = (agents: ReadonlyArray<unknown>) =>
      decode({
        engineering: { name: "Engineering", agents: { build: agent, review: agent } },
        support: { name: "Support", agents: { triage: agent }, factory: { agents } },
      })
    expect(Exit.isSuccess(factory([{ agent: "ren", to: [{ agent: "triage" }] }, { agent: "triage" }]))).toBe(true)
    expect(String(factory([{ agent: "build" }]))).toContain(
      'The factory of space "support" names agent "build", which is not in the space.',
    )
  })

  test("a subagent has a description and no references, and runs no factory, schedule, webhook or channel", () => {
    const helper = { isSubagent: true, description: "Checks the work." }
    const runner = { agent: "helper" }
    const declared = (fields: Record<string, unknown>) =>
      decode({ engineering: { name: "Engineering", agents: { build: agent, helper }, ...fields } })
    expect(Exit.isSuccess(declared({ factory: { agents: [{ agent: "build" }] } }))).toBe(true)
    const exit = String(
      declared({
        factory: { agents: [{ agent: "build" }, { agent: "helper" }] },
        schedules: { nightly: { ...runner, cron: "0 3 * * *", timeZone: "UTC", message: "Check." } },
        webhooks: { builds: { ...runner, message: "Check." } },
        channels: { ren: { ...runner, kind: "github", purpose: "GitHub acme/ren" } },
      }),
    )
    expect(exit).toContain('Agent "helper" is a subagent, so it cannot be in the factory. Pick another agent.')
    for (const kind of ["schedule", "webhook", "channel"])
      expect(exit).toContain(`Agent "helper" is a subagent, so it cannot run a ${kind}. Pick another agent.`)
    const reference = { alias: "docs", repository: "https://github.com/acme/docs", description: "Docs." }
    const subagent = String(
      decode({
        engineering: {
          name: "Engineering",
          agents: { helper: { isSubagent: true, description: " ", settings: { references: [reference] } } },
        },
      }),
    )
    expect(subagent).toContain("A subagent needs a description, so other agents know when to use it.")
    expect(subagent).toContain("A subagent cannot have references.")
  })

  test("rejects two references with one alias, in the org, a space or an agent", () => {
    const reference = { alias: "docs", repository: "https://github.com/acme/docs", description: "Docs." }
    const settings = { references: [reference, { ...reference, repository: "https://github.com/acme/site" }] }
    for (const exit of [
      Schema.decodeUnknownExit(Infra.Spec)({ org: { settings }, spaces: {} }),
      decode({ engineering: { name: "Engineering", settings } }),
      decode({ engineering: { name: "Engineering", agents: { build: { ...agent, settings } } } }),
    ])
      expect(String(exit)).toContain("Two references use the alias docs.")
    expect(
      Exit.isSuccess(decode({ engineering: { name: "Engineering", settings: { references: [reference] } } })),
    ).toBe(true)
  })

  test("rejects a renamedFrom name that the spec still defines", () => {
    const exit = decode({
      engineering: {
        name: "Engineering",
        renamedFrom: ["support"],
        agents: { build: { ...agent, renamedFrom: ["qa"] }, qa: agent },
      },
      support: { name: "Support" },
    })
    expect(String(exit)).toContain('Space "engineering" is renamed from "support", which the folder still defines.')
    expect(String(exit)).toContain('Agent "build" is renamed from "qa", which the folder still defines.')
  })

  const mcp = (fields: Record<string, unknown>) =>
    decode({
      engineering: {
        name: "Engineering",
        apps: {
          langfuse: app({
            mcps: {
              langfuse: {
                name: "Langfuse",
                description: "Read traces.",
                transport: { type: "remote", url: "https://cloud.langfuse.com/api/public/mcp" },
                ...fields,
              },
            },
          }),
        },
      },
    })

  const tokenAuths = [
    { type: "bearer", credential: "LANGFUSE_SECRET_KEY" },
    { type: "query", name: "key", credential: "LANGFUSE_SECRET_KEY" },
  ]

  test("an MCP authenticates with credentials it requires, by env name", () => {
    const exit = mcp({
      auth: { type: "basic", username: "LANGFUSE_PUBLIC_KEY", password: "LANGFUSE_SECRET_KEY" },
      requiredCredentials: [
        { kind: "env", name: "LANGFUSE_PUBLIC_KEY" },
        { kind: "env", name: "LANGFUSE_SECRET_KEY" },
      ],
    })
    expect(Exit.isSuccess(exit)).toBe(true)
    for (const auth of tokenAuths)
      expect(Exit.isSuccess(mcp({ auth, requiredCredentials: [{ kind: "env", name: "LANGFUSE_SECRET_KEY" }] }))).toBe(
        true,
      )
  })

  test("rejects MCP auth that names a credential the MCP does not require", () => {
    const exit = mcp({
      auth: { type: "basic", username: "LANGFUSE_PUBLIC_KEY", password: "LANGFUSE_SECRET_KEY" },
      requiredCredentials: [{ kind: "env", name: "LANGFUSE_PUBLIC_KEY" }],
    })
    expect(String(exit)).toContain('The auth uses credential "LANGFUSE_SECRET_KEY", which the MCP does not require.')
    for (const auth of tokenAuths)
      expect(String(mcp({ auth }))).toContain(
        'The auth uses credential "LANGFUSE_SECRET_KEY", which the MCP does not require.',
      )
  })

  test("custom dependency cycles report their path", () => {
    const exit = decode({
      engineering: {
        name: "Engineering",
        apps: {
          first: app({ dependsOn: ["second"] }),
          second: app({ dependsOn: ["first"] }),
        },
      },
    })
    expect(String(exit)).toContain("first -> second -> first")
    expect(
      App.dependencyIssues(
        new Map([
          ["first", { dependsOn: ["second"] }],
          ["second", { dependsOn: ["first"] }],
        ]),
      ),
    ).toEqual([{ kind: "cycle", path: ["first", "second", "first"] }])
  })

  test("an app's dependencies may have dependencies, but no deeper", () => {
    const chain = (length: number) =>
      Object.fromEntries(
        Array.from({ length }, (_, index) => [
          `level-${index + 1}`,
          app({ dependsOn: index + 1 < length ? [`level-${index + 2}`] : [] }),
        ]),
      )
    expect(Exit.isSuccess(decode({ engineering: { name: "Engineering", apps: chain(3) } }))).toBe(true)
    expect(String(decode({ engineering: { name: "Engineering", apps: chain(4) } }))).toContain(
      "level-1 -> level-2 -> level-3 -> level-4",
    )
  })

  test("an upstream skill requires one safe explicit source directory", () => {
    for (const path of [undefined, "..", "../tools", "tools/../notes", "/tools", "tools\\notes", "tools/./notes"]) {
      const exit = decode({
        engineering: {
          name: "Engineering",
          apps: {
            notes: app({
              skills: { notes: { type: "upstream", upstream: { url: "https://github.com/acme/skills", path } } },
            }),
          },
        },
      })
      expect(Exit.isFailure(exit)).toBe(true)
    }
  })

  test("a memory folder has memory.md, and each file has a relative path that a folder can hold", () => {
    const memory = (files: Record<string, string>) => decode({ engineering: { name: "Engineering", memory: files } })
    expect(Exit.isSuccess(memory({}))).toBe(true)
    expect(Exit.isSuccess(memory({ "memory.md": "", "people/ana.md": "Ana leads design." }))).toBe(true)
    expect(String(memory({ "people/ana.md": "Ana leads design." }))).toContain("A memory folder needs memory.md.")
    for (const path of ["/people.md", "../people.md", "people//ana.md", "people/../ana.md", "people/.ana.md"])
      expect(Exit.isFailure(memory({ "memory.md": "", [path]: "Ana." }))).toBe(true)
  })
})

describe("Infra.bindingIssues", () => {
  const spec = Schema.decodeUnknownSync(Infra.Spec)({
    org: { settings: {} },
    spaces: {
      engineering: {
        name: "Engineering",
        channels: {
          ren: { kind: "github", purpose: "GitHub acme/ren" },
          chat: { kind: "slack", purpose: "Slack #eng" },
          help: { kind: "slack", purpose: "Slack #help" },
        },
      },
    },
  })
  const issues = (bindings: unknown) =>
    Infra.bindingIssues(spec, Schema.decodeUnknownSync(Infra.Bindings)(bindings))
      .map((found) => `${found.path.join(".")}: ${found.issue}`)
      .toSorted()

  test("binds each channel of the spec once to a place of its kind, and only the spaces and channels it declares", () => {
    expect(
      issues({
        organization: "acme",
        spaces: {
          engineering: {
            channels: {
              ren: { kind: "slack", channelId: "C1" },
              chat: { kind: "slack", channelId: "C2" },
              gone: { kind: "github", repository: "acme/gone" },
            },
          },
          ops: {},
        },
      }),
    ).toEqual([
      'spaces.engineering.channels.gone: spaces/engineering/channels.yaml declares no channel "gone".',
      'spaces.engineering.channels.help: Bind channel "help" to a Slack place.',
      'spaces.engineering.channels.ren: Channel "ren" is a GitHub channel, so bind it to a GitHub place.',
      'spaces.ops: The folder declares no space "ops".',
    ])
  })

  test("a space does not list a profile that deploy.yaml shares with every space", () => {
    expect(
      issues({
        organization: "acme",
        profiles: { github: { everyone: { name: "Everyone", allSpaces: true }, acme: { name: "Acme" } } },
        spaces: {
          engineering: {
            channels: {
              ren: { kind: "github", repository: "acme/ren" },
              chat: { kind: "slack", channelId: "C2" },
              help: { kind: "slack", channelId: "C3" },
            },
            profiles: { github: ["acme", "everyone"] },
          },
        },
      }),
    ).toEqual([
      "spaces.engineering.profiles.github.1: Profile everyone of github is shared with every space. Remove it from this list.",
    ])
  })
})

describe("Infra.SpaceBindings", () => {
  test("binds the shared profiles that list a space by app and profile slug; credentials is gone (P36)", () => {
    const decoded = Schema.decodeUnknownSync(Infra.SpaceBindings)({
      profiles: { "meta-ads": ["acme", "globex"] },
      credentials: { "meta-ads": { META_TOKEN: "META_TOKEN" } },
    })
    expect(decoded.profiles).toEqual({ "meta-ads": ["acme", "globex"] })
    expect("credentials" in decoded).toBe(false)
  })
})
