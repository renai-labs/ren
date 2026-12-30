import { expect } from "bun:test"
import { Plugin } from "@opencode/plugin/effect"
import { Mcp } from "@opencode/schema/mcp"
import { SessionID } from "@opencode/schema/session-id"
import { testEffect } from "@ren/executor/testing"
import type { AppCatalog } from "@ren/schema/app-catalog"
import { SessionMessage } from "@ren/schema/session/message"
import { App } from "@ren/schema/app"
import { Clock, Effect, Fiber, Layer, Option, Queue } from "effect"
import { TestClock } from "effect/testing"
import { OpenCodeMcp } from "../src/harness/opencode/mcp.js"
import { BrainTest } from "./lib/brain.js"
import { McpPeer } from "./lib/mcp.js"
import { Shared } from "./lib/shared.js"

const it = testEffect(Layer.empty)

const observed = Effect.fnUntraced(function* (apps?: AppCatalog.Info) {
  const tools = yield* Queue.unbounded<ReadonlyArray<{ readonly id: string; readonly description: string }>>()
  const brain = yield* BrainTest.make({
    ...(apps && { apps }),
    plugin: Plugin.define({
      id: "tool-catalog",
      effect: (context) =>
        context.tool
          .transform((editor) => {
            Queue.offerUnsafe(
              tools,
              editor.list().map((tool) => ({ id: tool.id, description: tool.description })),
            )
          })
          .pipe(Effect.asVoid),
    }),
  })
  yield* brain.start()
  return {
    brain,
    sessionID: SessionID.make(brain.id),
    tools: (until: (tools: ReadonlyArray<{ readonly id: string; readonly description: string }>) => boolean) =>
      Queue.take(tools).pipe(Effect.repeat({ until })),
    prompt: (text: string) =>
      brain.chat.session["session.prompt"]({
        params: { sessionID: brain.id },
        payload: { id: SessionMessage.ID.create(), text, delivery: "steer" },
      }),
  }
})

it.live("two profiles of one app are two servers, each with its own placeholder; a no-auth MCP is one server", () =>
  Effect.gen(function* () {
    const acme = yield* McpPeer.make()
    const globex = yield* McpPeer.make()
    const docs = yield* McpPeer.make()
    yield* globex.change("globex")
    const test = yield* observed()
    const oauth = { type: "oauth", tokenEndpointAuth: "none" } as const
    yield* test.brain.configureApps(
      McpPeer.catalog(
        "first",
        [
          { slug: "gmail", url: acme.url, auth: oauth, profile: { slug: "acme", name: "Acme client" } },
          { slug: "gmail", url: globex.url, auth: oauth, profile: { slug: "globex", name: "Globex client" } },
          { slug: "docs", url: docs.url },
        ],
        { unavailable: [{ appSlug: "docs", mcp: "sheets", profile: "Acme client", reason: "provider" }] },
      ),
    )
    const script = McpPeer.execute("gmail__globex.marker")
    yield* test.prompt(`${script.marker} read the globex marker`)
    yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
    expect(McpPeer.result(script)).toBe("globex")
    const system = script.calls.at(0)?.system ?? ""
    yield* test.tools((all) =>
      ["gmail__acme_marker", "gmail__globex_marker", "docs_marker"].every((id) => all.some((tool) => tool.id === id)),
    )
    for (const namespace of ["gmail__acme", "gmail__globex", "docs"])
      expect(system).toMatch(new RegExp(`^- ${namespace}\\b`, "mu"))
    expect(system).toContain("Docs for the profile “Acme client”")
    expect(system).not.toContain("unavailable")
    expect(acme.headers.at(0)?.get("authorization")).toBe("Bearer ren:MCP_GMAIL__ACME")
    expect(globex.headers.at(0)?.get("authorization")).toBe("Bearer ren:MCP_GMAIL__GLOBEX")
    expect(docs.headers.at(0)?.get("authorization")).toBeNull()

    yield* test.brain.configureApps(McpPeer.catalog("second", []))
    const removed = McpPeer.execute("gmail__acme.marker")
    yield* test.prompt(`${removed.marker} read the marker after removal`)
    yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
    expect(McpPeer.result(removed)).toContain("Unknown tool 'gmail__acme.marker'")
  }),
)

it.effect(
  "a local entry runs with its declared env and the profile's placeholders; a header, bearer or query MCP sends its field",
  () =>
    Effect.sync(() => {
      const acme = { slug: "acme", name: "Acme client" }
      const catalog = McpPeer.catalog("local", [
        {
          slug: "sheets",
          transport: { type: "local", command: ["sheets"], env: { MODE: "read" } },
          profile: acme,
          env: { SHEETS_KEY: "ren:SHEETS_KEY__ACME" },
        },
        {
          slug: "crm",
          url: "https://crm.example.com/mcp",
          auth: { type: "header", name: "X-Api-Key", credential: "apiKey" },
          profile: acme,
        },
        {
          slug: "wiki",
          url: "https://wiki.example.com/mcp",
          auth: { type: "bearer", credential: "apiToken" },
          profile: acme,
        },
        {
          slug: "maps",
          url: "https://maps.example.com/mcp?region=eu",
          auth: { type: "query", name: "key", credential: "apiKey" },
          profile: acme,
        },
      ])
      const rendered = OpenCodeMcp.servers(Option.some(catalog), { local: true, speakerHeaders: {} })
      expect(rendered.map((server) => [server.name, server.config])).toMatchObject([
        ["sheets__acme", { type: "local", environment: { MODE: "read", SHEETS_KEY: "ren:SHEETS_KEY__ACME" } }],
        ["crm__acme", { type: "remote", headers: { "X-Api-Key": "ren:MCP_CRM__ACME.apiKey" } }],
        ["wiki__acme", { type: "remote", headers: { Authorization: "Bearer ren:MCP_WIKI__ACME.apiToken" } }],
        [
          "maps__acme",
          { type: "remote", url: "https://maps.example.com/mcp?region=eu&key=ren%3AMCP_MAPS__ACME.apiKey" },
        ],
      ])
      expect(
        OpenCodeMcp.servers(Option.some(catalog), { local: false, speakerHeaders: {} }).map((server) => server.name),
      ).toEqual(["crm__acme", "wiki__acme", "maps__acme"])
    }),
)

it.effect(
  "on a person's own device a server that names a placeholder is left out, and an optional key stays behind",
  () =>
    Effect.sync(() => {
      const catalog = McpPeer.catalog("device", [
        { slug: "literal", transport: { type: "local", command: ["run"], env: { TOKEN: "ren:STRIPE_API_KEY" } } },
        { slug: "argument", transport: { type: "local", command: ["run", "--key=ren:STRIPE_API_KEY"] } },
        {
          slug: "optional",
          transport: { type: "local", command: ["run"], env: { MODE: "read" } },
          env: { NOTES_KEY: "ren:NOTES_KEY" },
        },
      ])
      const on = (isDevice: boolean) =>
        OpenCodeMcp.servers(Option.some(catalog), { local: true, isDevice, speakerHeaders: {} }).map((server) => [
          server.name,
          server.config.type === "local" ? server.config.environment : undefined,
        ])
      expect(on(true)).toEqual([["optional", { MODE: "read" }]])
      expect(on(false)).toEqual([
        ["literal", { TOKEN: "ren:STRIPE_API_KEY" }],
        ["argument", undefined],
        ["optional", { MODE: "read", NOTES_KEY: "ren:NOTES_KEY" }],
      ])
    }),
)

it.effect("a provider MCP names its credential only in its path, so the egress can route it", () =>
  Effect.sync(() => {
    const catalog = McpPeer.catalog("provider", [
      {
        slug: "sheets",
        transport: { type: "provider", provider: "composio", integration: "googlesheets" },
        url: "https://backend.composio.dev/ren:MCP_SHEETS__ACME/",
        auth: { type: "oauth", tokenEndpointAuth: "none" },
        profile: { slug: "acme", name: "Acme client" },
      },
    ])
    const rendered = OpenCodeMcp.servers(Option.some(catalog), { local: false, speakerHeaders: {} })
    expect(rendered.map((server) => server.config)).toEqual([
      new Mcp.RemoteConfig({ type: "remote", url: "https://backend.composio.dev/ren:MCP_SHEETS__ACME/", oauth: false }),
    ])
  }),
)

it.effect("the env note: one line per app with connected env items, in catalog order", () =>
  Effect.sync(() => {
    const catalog = McpPeer.catalog("env", [], {
      apps: [
        {
          appId: App.ID.create(),
          appSlug: "google",
          name: "Google",
          profiles: [
            {
              slug: "acme",
              name: "Acme client",
              kind: "shared",
              env: { GOOGLE_PROJECT_ID: "GOOGLE_PROJECT_ID__ACME" },
            },
            {
              slug: "globex",
              name: "Globex client",
              kind: "shared",
              env: { GOOGLE_PROJECT_ID: "GOOGLE_PROJECT_ID__GLOBEX" },
            },
          ],
        },
        {
          appId: App.ID.create(),
          appSlug: "docs",
          name: "Docs",
          profiles: [{ slug: "acme", name: "Acme", kind: "shared", env: {} }],
        },
      ],
    })
    expect(OpenCodeMcp.notes(Option.some(catalog))).toEqual([
      "google profiles: Acme client → keys end in `__ACME` (`GOOGLE_PROJECT_ID__ACME`); Globex client → `__GLOBEX`. Env keys exist only with the suffix.",
    ])
    expect(OpenCodeMcp.notes(Option.some(catalog), { isDevice: true })).toEqual([])
  }),
)

it.effect("a bundle in the catalog tells the agent which apps an @mention of it means", () =>
  Effect.sync(() => {
    const catalog = McpPeer.catalog("env", [], {
      apps: [
        {
          appId: App.ID.create(),
          appSlug: "sales-kit",
          name: "Sales Kit",
          includes: ["apollo", "attio", "gmail", "google-calendar"],
          profiles: [{ slug: "sales", name: "Sales · Sales Kit", kind: "shared", env: {} }],
        },
        {
          appId: App.ID.create(),
          appSlug: "gmail",
          name: "Gmail",
          profiles: [{ slug: "sales", name: "Sales · Sales Kit", kind: "shared", env: {} }],
        },
      ],
    })
    expect(OpenCodeMcp.notes(Option.some(catalog))).toEqual([
      "@sales-kit (Sales Kit) is a bundle of the apps apollo, attio, gmail, google-calendar: it has no tools of its own. When someone mentions it, use the tools of those apps, and ask them to connect any of those apps this chat cannot use.",
    ])
  }),
)

it.effect("after a failure, retries come at 10 s, 1 min and 5 min, and stop once no server is down", () =>
  Effect.gen(function* () {
    const at: Array<number> = []
    const state = { down: true }
    const fiber = yield* OpenCodeMcp.retrying({
      down: Effect.sync(() => state.down),
      retry: Effect.flatMap(Clock.currentTimeMillis, (now) => Effect.sync(() => at.push(now))),
    }).pipe(Effect.forkChild)
    yield* TestClock.adjust("10 seconds")
    yield* TestClock.adjust("1 minute")
    state.down = false
    yield* TestClock.adjust("5 minutes")
    yield* Fiber.join(fiber)
    expect(at).toEqual([10_000, 70_000])
  }),
)

it.live("a server whose connect got a 403 is connected again at the next turn; a connected server keeps running", () =>
  Effect.gen(function* () {
    const good = yield* McpPeer.make()
    const bad = yield* McpPeer.make()
    yield* bad.change("reconnected")
    yield* bad.refuse(403)
    const test = yield* observed()
    const oauth = { type: "oauth", tokenEndpointAuth: "none" } as const
    yield* test.brain.configureApps(
      McpPeer.catalog("first", [
        { slug: "good", url: good.url },
        { slug: "bad", url: bad.url, auth: oauth, profile: { slug: "acme", name: "Acme" } },
      ]),
    )
    const first = McpPeer.execute("good.marker")
    yield* test.prompt(`${first.marker} read the marker`)
    yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
    expect(first.calls.at(0)?.system).not.toContain("tools.bad__acme.marker()")
    yield* Queue.clear(good.requests)
    yield* bad.refuse(200)
    const second = McpPeer.execute("bad__acme.marker")
    yield* test.prompt(`${second.marker} read the marker again`)
    yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
    expect(McpPeer.result(second)).toBe("reconnected")
    expect((yield* Queue.clear(good.requests)).filter((request) => request.method === "initialize")).toEqual([])
  }),
)

it.live("an app server that cannot connect leaves the chat and another app's tools usable", () =>
  Effect.gen(function* () {
    const peer = yield* McpPeer.make()
    const test = yield* observed()
    yield* test.brain.configureApps(
      McpPeer.catalog("first", [
        { slug: "docs", url: peer.url },
        { slug: "broken", url: "http://127.0.0.1:1", timeouts: { startup: 500 } },
      ]),
    )
    const script = McpPeer.execute("docs.marker")
    yield* test.prompt(`${script.marker} read the marker`)
    yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
    expect(McpPeer.result(script)).toBe("first")
    const broken = McpPeer.execute("broken.marker")
    yield* test.prompt(`${broken.marker} read the broken marker`)
    yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
    expect(McpPeer.result(broken)).toContain("Unknown tool 'broken.marker'")
  }),
)

it.live("the first turn in a brain that opens with an installed app waits for the app's server to connect", () =>
  Effect.gen(function* () {
    const peer = yield* McpPeer.make({ holdInitialization: true })
    const test = yield* observed(McpPeer.catalog("first", [{ slug: "docs", url: peer.url }]))
    const script = McpPeer.execute("docs.marker")
    yield* test.prompt(`${script.marker} read the marker`)
    yield* Queue.take(peer.requests).pipe(Effect.repeat({ until: (request) => request.method === "initialize" }))
    peer.release()
    yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
    expect(McpPeer.result(script)).toBe("first")
  }),
)

it.live(
  "the first step of a message from Ren to a chat whose location is not booted waits for the app's server to connect",
  () =>
    Effect.gen(function* () {
      const peer = yield* McpPeer.make({ holdInitialization: true })
      const test = yield* observed(McpPeer.catalog("first", [{ slug: "docs", url: peer.url }]))
      const script = McpPeer.execute("docs.marker")
      yield* test.brain.send(`${script.marker} read the marker`, {
        synthetic: { source: "channel", description: "A reminder from Ren" },
      })
      yield* Queue.take(peer.requests).pipe(Effect.repeat({ until: (request) => request.method === "initialize" }))
      peer.release()
      yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
      expect(McpPeer.result(script)).toBe("first")
    }),
)

it.live("two app MCPs at one URL stay distinct, list every tool page and follow the server's tool changes", () =>
  Effect.gen(function* () {
    const peer = yield* McpPeer.make()
    const test = yield* observed()
    yield* test.brain.configureApps(
      McpPeer.catalog("first", [
        { slug: "docs", url: peer.url },
        { slug: "shared", url: peer.url },
      ]),
    )
    const script = McpPeer.execute("shared.second")
    yield* test.prompt(`${script.marker} read the marker`)
    yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
    yield* test.tools((all) =>
      ["docs_marker", "docs_second", "shared_marker", "shared_second"].every((id) =>
        all.some((tool) => tool.id === id),
      ),
    )
    expect(McpPeer.result(script)).toBe("first")
    expect(script.calls.at(0)?.system).toContain("Use the test tools")

    yield* peer.listening.pipe(
      Effect.timeout("2 seconds"),
      Effect.mapError(() => new Error("No MCP notification stream")),
    )
    yield* Queue.clear(peer.requests)
    yield* peer.change("changed")
    yield* Queue.take(peer.requests).pipe(
      Effect.repeat({ until: (request) => request.method === "tools/list" }),
      Effect.timeout("2 seconds"),
      Effect.mapError(() => new Error("No tools list request after notification")),
    )
    yield* test.tools((all) => all.some((tool) => tool.id === "docs_marker" && tool.description === "changed"))
    const changed = Shared.stub().script({
      tools: [
        {
          name: "execute",
          input: { code: `return (await search({ namespace: "docs" })).items.map((item) => item.description)` },
        },
      ],
    })
    yield* test.prompt(`${changed.marker} check the tool list`)
    yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
    expect(McpPeer.result(changed)).toContain("changed")
  }),
)

it.live(
  "a server that changes during a call to it ends that call with a tool error, and the turn goes on with the new server",
  () =>
    Effect.gen(function* () {
      const first = yield* McpPeer.make({ hold: true })
      const second = yield* McpPeer.make()
      yield* second.change("replacement")
      const contexts = yield* Queue.unbounded<Plugin.Context>()
      const state = { url: first.url }
      const tools = yield* Queue.unbounded<{ readonly directory: string; readonly ids: ReadonlyArray<string> }>()
      const brain = yield* BrainTest.make({
        plugin: Plugin.define({
          id: "held-mcp-test",
          effect: (context) =>
            Effect.gen(function* () {
              yield* context.mcp.transform((editor) => {
                editor.set(
                  "docs",
                  new Mcp.RemoteConfig({ type: "remote", url: state.url, oauth: false, codemode: false }),
                )
              })
              yield* context.tool.transform((editor) => {
                Queue.offerUnsafe(tools, {
                  directory: context.location.directory,
                  ids: editor.list().map((tool) => tool.id),
                })
              })
              yield* Queue.offer(contexts, context)
            }),
        }),
      })
      yield* brain.start()
      const held = Shared.stub().script({ tools: [{ name: "docs_marker", input: {} }] })
      yield* brain.send(`${held.marker} read the marker`)
      const context = yield* Queue.take(contexts).pipe(
        Effect.repeat({ until: (context) => context.location.directory === brain.directory }),
      )
      const sessionID = SessionID.make(brain.id)
      yield* Queue.take(tools).pipe(
        Effect.repeat({
          until: (catalog) => catalog.directory === brain.directory && catalog.ids.includes("docs_marker"),
        }),
      )
      yield* Queue.take(first.requests).pipe(Effect.repeat({ until: (request) => request.method === "tools/call" }))
      state.url = second.url
      yield* context.mcp.reload().pipe(Effect.orDie)
      yield* brain.opencode.experimental.session.wait({ sessionID })
      const messages = JSON.stringify((yield* brain.opencode.message.list({ sessionID })).data)
      expect(messages).toContain("failed: Connection closed")
      expect(yield* brain.opencode.session.get({ sessionID })).toMatchObject({ outcome: "succeeded" })
      const next = Shared.stub().script({ tools: [{ name: "docs_marker", input: {} }] })
      yield* brain.send(`${next.marker} read again`)
      yield* brain.opencode.experimental.session.wait({ sessionID })
      expect(JSON.stringify(next.calls.at(-1)?.body.messages)).toContain("replacement")
    }),
)

it.live("a tool call whose reply stream closes and cannot be resumed fails at once and is not sent again", () =>
  Effect.gen(function* () {
    const peer = yield* McpPeer.make({ loseReply: true })
    const test = yield* observed()
    yield* test.brain.configureApps(
      McpPeer.catalog("first", [{ slug: "docs", url: peer.url, timeouts: { execution: 2_000 } }]),
    )
    const script = McpPeer.execute("docs.marker")
    yield* test.prompt(`${script.marker} read the marker`)
    yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
    expect(McpPeer.result(script)).toContain("lost its reply before it finished. It may already have run")
    expect((yield* Queue.clear(peer.requests)).filter((request) => request.method === "tools/call")).toHaveLength(1)
  }),
)

it.live(
  "a slow server added by a pull does not hold the pull: settings that come with it apply before it connects (HR19)",
  () =>
    Effect.gen(function* () {
      const slow = yield* McpPeer.make({ holdInitialization: true })
      const test = yield* observed()
      const booted = Shared.stub().script()
      yield* test.prompt(`${booted.marker} boot the chat`)
      yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
      yield* test.brain
        .configure({ apps: Option.some(McpPeer.catalog("slow", [{ slug: "slow", url: slow.url }])) })
        .pipe(Effect.timeout("1 second"))
      yield* Queue.take(slow.requests).pipe(Effect.repeat({ until: (request) => request.method === "initialize" }))
      expect((yield* test.brain.configuration).some((location) => location.appsReloading)).toBe(true)
      slow.release()
      yield* Shared.appsSettled({ configuration: test.brain.configuration })
      const script = McpPeer.execute("slow.marker")
      yield* test.prompt(`${script.marker} read the marker`)
      yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
      expect(McpPeer.result(script)).toBe("first")
    }),
)

it.live(
  "a server added or removed while a call to it or to another server runs: the other call ends normally, the removed one ends (HR1)",
  () =>
    Effect.gen(function* () {
      const held = yield* McpPeer.make({ hold: true })
      const added = yield* McpPeer.make()
      yield* added.change("added")
      const test = yield* observed()
      yield* test.brain.configureApps(McpPeer.catalog("first", [{ slug: "held", url: held.url }]))
      const call = McpPeer.execute("held.marker")
      yield* test.prompt(`${call.marker} read the held marker`)
      yield* Queue.take(held.requests).pipe(Effect.repeat({ until: (request) => request.method === "tools/call" }))
      yield* test.brain.configureApps(
        McpPeer.catalog("second", [
          { slug: "held", url: held.url },
          { slug: "added", url: added.url },
        ]),
      )
      held.release()
      yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
      const ended = JSON.stringify((yield* test.brain.opencode.message.list({ sessionID: test.sessionID })).data)
      expect(ended).toContain('"toolCalls":[{"tool":"held.marker","status":"completed"}]')
      expect(ended).toContain(
        JSON.stringify("Added or updated namespaces (replaces any earlier entry):\n- added").slice(1, -1),
      )
      expect(call.calls).toHaveLength(1)
      const next = McpPeer.execute("added.marker")
      yield* test.prompt(`${next.marker} read the added marker`)
      yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
      expect(McpPeer.result(next)).toBe("added")
      const stuck = yield* McpPeer.make({ hold: true })
      yield* test.brain.configureApps(McpPeer.catalog("third", [{ slug: "stuck", url: stuck.url }]))
      const removed = McpPeer.execute("stuck.marker")
      yield* test.prompt(`${removed.marker} read the stuck marker`)
      yield* Queue.take(stuck.requests).pipe(Effect.repeat({ until: (request) => request.method === "tools/call" }))
      yield* test.brain.configureApps(McpPeer.catalog("fourth", []))
      yield* test.brain.opencode.experimental.session
        .wait({ sessionID: test.sessionID })
        .pipe(Effect.timeout("10 seconds"))
      const gone = McpPeer.execute("stuck.marker")
      yield* test.prompt(`${gone.marker} read the stuck marker again`)
      yield* test.brain.opencode.experimental.session.wait({ sessionID: test.sessionID })
      expect(McpPeer.result(gone)).toContain("Unknown tool 'stuck.marker'")
    }),
)
