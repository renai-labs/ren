export * as OpenCodeMcp from "./mcp.js"

import type { Plugin } from "@opencode/plugin/effect"
import { Tool } from "@opencode/schema/tool"
import { Mcp } from "@opencode/schema/mcp"
import { AppMcp } from "@ren/brain/app-mcp"
import { UsageClaims } from "@ren/brain/usage-claims"
import { BrainToken } from "@ren/host-api/brain-token"
import { HostMcp } from "@ren/host-api/host-mcp"
import type { AppCatalog } from "@ren/schema/app-catalog"
import type { Channel } from "@ren/schema/channel"
import { Models } from "@ren/schema/models"
import {
  Clock,
  Duration,
  Effect,
  Equal,
  FiberHandle,
  Option,
  Predicate,
  Ref,
  Schedule,
  Schema,
  Semaphore,
} from "effect"
import { HostToken } from "../../host-token.js"
import type { McpSchema } from "effect/ai"
import { Base64 } from "effect/encoding"
import { OpenCodeChat } from "./chat.js"
import { OpenCodeRenTools } from "./ren-tools.js"
import type { OpenCodeExecution } from "./execution.js"

export const renServer = "ren"

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

export interface RenAccess {
  readonly address: Effect.Effect<Option.Option<string>>
  readonly token: Effect.Effect<Option.Option<string>>
  readonly tools?: OpenCodeRenTools.Interface
}

export interface Ren extends RenAccess {
  readonly lastSpeaker: (sessionId: string) => Effect.Effect<Option.Option<OpenCodeChat.Speaker>>
  readonly startingSpeaker: (sessionId: string) => Effect.Effect<Option.Option<OpenCodeChat.Speaker>>
  readonly tools: OpenCodeRenTools.Interface
}

// oxlint-disable-next-line ren/no-comments -- OpenCode 2.0.27 waits 30 seconds for each of startup and tools/list when a server declares no timeout.
const openCodeTimeout = 30_000

// oxlint-disable-next-line ren/no-comments -- OpenCode publishes a connected server's tools about 100 ms after it connects, and sends no event when it does.
const published = "1 second"

const checks = Schedule.spaced("25 millis")

// oxlint-disable-next-line ren/no-comments -- After a failure, Ren connects its failed servers again 10 s, 1 min and 5 min later.
const retryDelays: ReadonlyArray<Duration.Input> = ["10 seconds", "1 minute", "5 minutes"]

interface Server {
  readonly name: string
  readonly config: Mcp.RemoteConfig | Mcp.LocalConfig
  readonly within: number
}

const catalogOf = (apps: Option.Option<AppCatalog.Info>) => Option.map(apps, (info) => info.catalog)

const entries = (apps: Option.Option<AppCatalog.Info>): ReadonlyArray<AppCatalog.McpEntry> =>
  Option.match(catalogOf(apps), { onNone: () => [], onSome: (catalog) => catalog.mcps })

interface Options {
  readonly local: boolean
  readonly speakerHeaders: Readonly<Record<string, string>>
}

const configOf = (entry: AppCatalog.McpEntry, options: Options): Option.Option<Mcp.RemoteConfig | Mcp.LocalConfig> => {
  const timeouts = entry.declaration.timeouts
  const timeout = timeouts && { timeout: new Mcp.TimeoutConfig(timeouts) }
  const transport = entry.declaration.transport
  if (transport.type === "local") {
    if (!options.local) return Option.none()
    const environment = { ...transport.env, ...entry.env }
    return Option.some(
      new Mcp.LocalConfig({
        type: "local",
        command: transport.command,
        ...(transport.cwd && { cwd: transport.cwd }),
        ...(Object.keys(environment).length > 0 && { environment }),
        ...timeout,
      }),
    )
  }
  return Option.map(AppMcp.remoteOf(entry), (remote) => {
    const headers = { ...remote.headers, ...(remote.sendsSpeaker && options.speakerHeaders) }
    return new Mcp.RemoteConfig({
      type: "remote",
      url: remote.url,
      oauth: false,
      ...(Object.keys(headers).length > 0 && { headers }),
      ...timeout,
    })
  })
}

export const servers = (apps: Option.Option<AppCatalog.Info>, options: Options): ReadonlyArray<Server> =>
  entries(apps).flatMap((entry) => {
    const config = configOf(entry, options)
    const timeouts = entry.declaration.timeouts
    return Option.isSome(config)
      ? [
          {
            name: entry.server,
            config: config.value,
            within: (timeouts?.startup ?? openCodeTimeout) + (timeouts?.catalog ?? openCodeTimeout),
          },
        ]
      : []
  })

const namespace = (name: string) => name.replaceAll(/[^A-Za-z0-9_-]/gu, "_")

// oxlint-disable-next-line ren/no-comments -- The profile of a server goes into the description of its tool namespace; OpenCode sends a change of the tool catalog as a short message, so the system prompt and its cache stay.
const namespaces = (apps: Option.Option<AppCatalog.Info>, options: { readonly local: boolean }) =>
  entries(apps).flatMap((entry) =>
    options.local || entry.declaration.transport.type !== "local"
      ? Option.toArray(
          Option.map(AppMcp.descriptionOf(entry), (description) => ({ name: namespace(entry.server), description })),
        )
      : [],
  )

// oxlint-disable-next-line ren/no-comments -- A bundle has no tools of its own: @<bundle> means the apps it includes, so the agent uses their tools and asks to connect the ones it lacks.
const bundleNotes = (catalog: AppCatalog.Catalog) =>
  catalog.apps.flatMap((app) =>
    app.includes?.length
      ? [
          `@${app.appSlug} (${app.name}) is a bundle of the apps ${app.includes.join(", ")}: it has no tools of its own. When someone mentions it, use the tools of those apps, and ask them to connect any of those apps this chat cannot use.`,
        ]
      : [],
  )

// oxlint-disable-next-line ren/no-comments -- The env keys of each app's profiles, from the catalog only and in its order, so one catalog gives the same bytes.
const envNotes = (catalog: AppCatalog.Catalog) =>
  catalog.apps.flatMap((app) => {
    const profiles = app.profiles.flatMap((profile) => {
      const first = Object.keys(profile.env).at(0)
      const example = first && profile.env[first]
      if (!first || !example) return []
      return [{ name: profile.name, suffix: example.slice(first.length), example }]
    })
    return profiles.length
      ? [
          `${app.appSlug} profiles: ${profiles
            .map((profile, index) =>
              index === 0
                ? `${profile.name} → keys end in \`${profile.suffix}\` (\`${profile.example}\`)`
                : `${profile.name} → \`${profile.suffix}\``,
            )
            .join("; ")}. Env keys exist only with the suffix.`,
        ]
      : []
  })

export const notes = (apps: Option.Option<AppCatalog.Info>) =>
  Option.match(catalogOf(apps), {
    onNone: () => [],
    onSome: (catalog) => [...envNotes(catalog), ...bundleNotes(catalog)],
  })

const isDown = (status: string) => status === "failed" || status === "needs_auth"

// oxlint-disable-next-line ren/no-comments -- Each delay, if a server is still down, connect it again; the loop stops once none is down.
export const retrying = (input: { readonly down: Effect.Effect<boolean>; readonly retry: Effect.Effect<void> }) =>
  Effect.forEach(
    retryDelays,
    (delay) =>
      Effect.sleep(delay).pipe(
        Effect.andThen(input.down),
        Effect.flatMap((down) => (down ? input.retry.pipe(Effect.as(true)) : Effect.succeed(false))),
      ),
    { discard: true },
  ).pipe(Effect.asVoid)

// oxlint-disable-next-line ren/no-comments -- What OpenCode makes of an MCP tool's answer (2.2.7 McpTool), for Ren's tools that the brain calls itself.
const resultOf = (tool: McpSchema.Tool, result: McpSchema.CallToolResult) => {
  const texts = result.content.flatMap((part) =>
    part.type === "text" && typeof part.text === "string" ? [part.text] : [],
  )
  if (result.isError)
    return Effect.fail(new Tool.Error({ message: texts.join("\n").trim() || "Ren’s tool returned an error" }))
  const content = result.content.flatMap((part): ReadonlyArray<Tool.Content> => {
    if (part.type === "text" && typeof part.text === "string") return [{ type: "text", text: part.text }]
    if (part.type === "image" || part.type === "audio")
      return [{ type: "file", uri: `data:${part.mimeType};base64,${Base64.encode(part.data)}`, mime: part.mimeType }]
    return []
  })
  const text = texts.join("\n")
  const output = () => {
    if (Predicate.isNotUndefined(result.structuredContent)) return result.structuredContent
    if (text === "") return null
    if (!tool.outputSchema && (text.startsWith("{") || text.startsWith("[")))
      return Option.getOrElse(decodeJson(text), () => text)
    return text
  }
  return Effect.succeed({ output: output(), ...(content.length > 0 && { content }) })
}

export const make = Effect.fnUntraced(function* (input: {
  readonly context: Pick<Plugin.Context, "mcp" | "tool" | "session" | "permission">
  readonly boundary: OpenCodeExecution.Boundary
  readonly isSession: boolean
  readonly hasWorkspace: boolean
  readonly apps: Option.Option<AppCatalog.Info>
  readonly channels: ReadonlyArray<Channel.Provider>
  readonly sessionId: string
  readonly ren: Option.Option<Ren>
}) {
  if (!input.isSession) return { apply: () => Effect.void, reloading: Effect.succeed(false) }
  const local = { local: input.hasWorkspace }
  const latest = yield* Ref.make(input.apps)
  const channels = yield* Ref.make(input.channels)
  // oxlint-disable-next-line ren/no-comments -- A chat that starts with a message knows its speaker before its location boots, so the Ren servers connect once with the speaker's headers. The boot never reads the chat's messages: a location boots inside a restore's import.
  const speaker = yield* Ref.make(
    Option.isSome(input.ren)
      ? yield* input.ren.value.startingSpeaker(input.sessionId)
      : Option.none<OpenCodeChat.Speaker>(),
  )
  const presented = yield* Ref.make(Option.none<string>())
  const tokenOf = (ren: Ren) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const kept = Option.filter(yield* Ref.get(presented), (token) =>
        Option.exists(BrainToken.expiry(token), (exp) => exp * 1000 - now > Duration.toMillis(HostToken.refreshBefore)),
      )
      const token = Option.isSome(kept) ? kept : yield* ren.token
      yield* Ref.set(presented, token)
      return token
    })
  const channelServers = Effect.gen(function* () {
    if (Option.isNone(input.ren)) return []
    const address = yield* input.ren.value.address
    const token = yield* tokenOf(input.ren.value)
    if (Option.isNone(address) || Option.isNone(token)) return []
    const headers = {
      Authorization: `Bearer ${token.value}`,
      [HostMcp.sessionHeader]: input.sessionId,
    }
    const base = address.value.replace(/\/$/u, "")
    return (yield* Ref.get(channels)).map((provider): Server => ({
      name: provider,
      config: new Mcp.RemoteConfig({
        type: "remote",
        url: `${base}${HostMcp.channelPath(provider)}`,
        protocol: "2026-07-28",
        oauth: false,
        headers,
      }),
      within: 2 * openCodeTimeout,
    }))
  })
  // oxlint-disable-next-line ren/no-comments -- A managed server names its chat and its speaker, as a model call does; the egress puts in the integrations token and checks the member.
  const speakerHeaders = Effect.map(Ref.get(speaker), (current) =>
    UsageClaims.speakerHeaders({
      rootSession: input.sessionId,
      ...Option.match(
        Option.flatMap(current, (found) => Option.fromUndefinedOr(found.memberID)),
        { onNone: () => ({}), onSome: (memberID) => ({ member: Models.personPlaceholder(memberID) }) },
      ),
    }),
  )
  const desired = (apps: Option.Option<AppCatalog.Info>) =>
    Effect.zipWith(speakerHeaders, channelServers, (headers, ren): ReadonlyArray<Server> => [
      ...servers(apps, { ...local, speakerHeaders: headers }),
      ...ren,
    ])
  // oxlint-disable-next-line ren/no-comments -- Ren's own tools come from the brain's one listing of them and each call is one request with this chat's headers, so a chat registers them at once instead of connecting to Ren.
  const renCatalog = yield* Ref.make(
    Option.isSome(input.ren) ? yield* input.ren.value.tools.cached : Option.none<HostMcp.Catalog>(),
  )
  const renHeaders = Effect.gen(function* () {
    if (Option.isNone(input.ren)) return Option.none<Readonly<Record<string, string>>>()
    const token = yield* tokenOf(input.ren.value)
    if (Option.isNone(token)) return Option.none<Readonly<Record<string, string>>>()
    const current = yield* Ref.get(speaker)
    return Option.some({
      Authorization: `Bearer ${token.value}`,
      [HostMcp.sessionHeader]: input.sessionId,
      ...(Option.isSome(current) && { [HostMcp.userHeader]: current.value.userID }),
    })
  })
  const callRen = (tool: McpSchema.Tool, args: unknown, invocation: Tool.Context) =>
    Effect.gen(function* () {
      yield* input.context.permission.assert({
        action: `${renServer}_${tool.name}`,
        resources: ["*"],
        save: ["*"],
        metadata: { input: args ?? {} },
        sessionID: invocation.sessionID,
        ...(invocation.agent && { agent: invocation.agent }),
        source: { type: "tool", messageID: invocation.messageID, id: invocation.id },
      })
      const headers = yield* renHeaders
      if (Option.isNone(input.ren) || Option.isNone(headers))
        return yield* new Tool.Error({ message: "Ren is not reachable from this chat" })
      const result = yield* input.ren.value.tools
        .call(headers.value, tool, args)
        .pipe(Effect.mapError((error) => new Tool.Error({ message: error.message })))
      return yield* resultOf(tool, result)
    })
  const applied = yield* Ref.make(yield* desired(input.apps))
  const skipped = yield* Ref.make<ReadonlySet<string>>(new Set())
  const retries = yield* FiberHandle.make<void>()
  const pending = yield* Ref.make(0)
  const reloads = yield* Semaphore.make(1)
  const scope = yield* Effect.scope
  yield* input.context.mcp.transform((editor) => {
    const skip = Ref.getUnsafe(skipped)
    for (const server of Ref.getUnsafe(applied)) if (!skip.has(server.name)) editor.set(server.name, server.config)
  })
  yield* input.context.tool.transform((editor) => {
    if (Option.isSome(input.ren))
      editor.namespace({
        name: renServer,
        description:
          "Work with the team’s spaces, chats, tasks, agents and apps. Publish artifacts: pages, sites, dashboards and apps, each at its own URL.",
      })
    for (const each of namespaces(Ref.getUnsafe(latest), local)) editor.namespace(each)
    for (const tool of Option.match(Ref.getUnsafe(renCatalog), { onNone: () => [], onSome: (found) => found.tools }))
      editor.add({
        name: tool.name,
        options: { namespace: renServer, codemode: true },
        description: tool.description ?? "",
        input: tool.inputSchema,
        output: tool.outputSchema ?? {},
        execute: (args, invocation) => callRen(tool, args, invocation),
      })
  })
  const statuses = input.context.mcp.list().pipe(
    Effect.orDie,
    Effect.map((listed) => new Map(listed.data.map((server) => [server.name, server.status.status]))),
  )
  const down = Effect.map(statuses, (all) =>
    Ref.getUnsafe(applied)
      .map((server) => server.name)
      .filter((name) => isDown(all.get(name) ?? "pending")),
  )

  // oxlint-disable-next-line ren/no-comments -- Until the catalog's servers connect or time out and OpenCode's tool list has their tools and not the removed ones. Only the first turn waits for it; after a change it runs in the background.
  const ready = Effect.fnUntraced(function* (before: ReadonlyArray<Server>, only?: ReadonlyArray<string>) {
    const after = Ref.getUnsafe(applied).filter((server) => !only || only.includes(server.name))
    const connecting = yield* statuses.pipe(
      Effect.map((all) => after.filter((server) => (all.get(server.name) ?? "pending") === "pending")),
      Effect.repeat({ schedule: checks, until: (pending) => pending.length === 0 }),
      Effect.timeoutOption(Math.max(0, ...after.map((server) => server.within))),
    )
    if (Option.isNone(connecting))
      yield* Effect.logWarning(
        `MCP servers did not finish connecting in time: ${after.map((server) => server.name).join(", ")}`,
      )
    const all = yield* statuses
    const connected = after
      .filter((server) => all.get(server.name) === "connected")
      .map((server) => namespace(server.name))
    const names = new Set(Ref.getUnsafe(applied).map((server) => server.name))
    const removed = before
      .filter((server) => !names.has(server.name) && (!only || only.includes(server.name)))
      .map((server) => namespace(server.name))
    yield* input.context.tool.list().pipe(
      Effect.map(
        (tools) => new Set(tools.flatMap((tool) => (tool.options?.namespace ? [tool.options.namespace] : []))),
      ),
      Effect.repeat({
        schedule: checks,
        until: (listed) => connected.every((each) => listed.has(each)) && !removed.some((each) => listed.has(each)),
      }),
      Effect.timeoutOption(published),
    )
  })

  // oxlint-disable-next-line ren/no-comments -- OpenCode reconnects a server only when its config changes (2.0.27 `reconcile`), so a reconnect takes the down servers out and puts them back; servers that work are not touched. A reload returns after its servers connect or fail.
  const reconnect = reloads.withPermit(
    Effect.gen(function* () {
      const failed = yield* down
      if (!failed.length) return
      yield* Ref.set(skipped, new Set(failed))
      yield* input.context.mcp.reload()
      yield* Ref.set(skipped, new Set())
      yield* input.context.mcp.reload()
    }),
  )

  // oxlint-disable-next-line ren/no-comments -- One timed retry runs at a time; a reconnect from a prompt meanwhile waits for it, then finds nothing down.
  const watch = FiberHandle.run(
    retries,
    retrying({ down: Effect.map(down, (failed) => failed.length > 0), retry: reconnect }).pipe(
      Effect.withErrorReporting,
    ),
    {
      onlyIfMissing: true,
    },
  ).pipe(Effect.asVoid)

  const watchIfDown = Effect.flatMap(down, (failed) => (failed.length ? watch : Effect.void))

  const retry = reconnect.pipe(
    Effect.andThen(Effect.suspend(() => ready(Ref.getUnsafe(applied)))),
    Effect.andThen(watchIfDown),
  )

  const changed = Effect.gen(function* () {
    const next = yield* desired(Ref.getUnsafe(latest))
    const before = yield* Ref.getAndSet(applied, next)
    return Equal.equals(before, next) ? Option.none<ReadonlyArray<Server>>() : Option.some(before)
  })

  const reload = (before: ReadonlyArray<Server>, only?: ReadonlyArray<string>) =>
    reloads.withPermit(input.context.mcp.reload()).pipe(Effect.andThen(ready(before, only)))

  // oxlint-disable-next-line ren/no-comments -- A chat with no listing yet asks for one before its first turn, and again at its next prompt if Ren did not answer.
  const loadRenTools = Effect.gen(function* () {
    if (Option.isNone(input.ren)) return
    const headers = yield* renHeaders
    if (Option.isNone(headers)) return
    const catalog = yield* input.ren.value.tools.load(headers.value).pipe(
      Effect.tapError((error) => Effect.logWarning("Ren’s tools are unavailable for this chat", error)),
      Effect.option,
    )
    if (Option.isNone(catalog)) return
    const previous = yield* Ref.getAndSet(renCatalog, catalog)
    if (!Equal.equals(previous, catalog)) yield* input.context.tool.reload()
  })
  if (Option.isSome(input.ren) && Option.isNone(yield* Ref.get(renCatalog)))
    yield* input.boundary
      .holdUntil(loadRenTools)
      .pipe(Effect.withErrorReporting, Effect.forkScoped({ startImmediately: true }))
  if ((yield* Ref.get(applied)).length) {
    yield* Ref.update(pending, (count) => count + 1)
    yield* input.boundary
      .holdUntil(
        ready([]).pipe(Effect.andThen(watchIfDown), Effect.ensuring(Ref.update(pending, (count) => count - 1))),
      )
      .pipe(Effect.withErrorReporting, Effect.forkScoped({ startImmediately: true }))
  }
  // oxlint-disable-next-line ren/no-comments -- A turn calls the servers that send their speaker as its speaker: when the speaker changes, the prompt waits for their new headers, so no step runs as the previous speaker. Ren's own tools read the speaker at each call. Other changes reload in the background.
  yield* input.context.session.hook("prompt", (event) =>
    Effect.gen(function* () {
      const named = OpenCodeChat.speakerOf(event.metadata)
      if (Option.isSome(named)) yield* Ref.set(speaker, named)
      else if (Option.isNone(yield* Ref.get(speaker)) && Option.isSome(input.ren))
        yield* Ref.set(speaker, yield* input.ren.value.lastSpeaker(input.sessionId))
      const before = yield* changed
      if (Option.isSome(before)) {
        const sendingSpeaker = entries(Ref.getUnsafe(latest))
          .filter((entry) => Option.exists(AppMcp.remoteOf(entry), (remote) => remote.sendsSpeaker))
          .map((entry) => entry.server)
        yield* reload(before.value, sendingSpeaker).pipe(Effect.andThen(watchIfDown))
      }
      if ((yield* down).length) yield* retry
      if (Option.isNone(input.ren)) return
      const current = yield* Ref.get(renCatalog)
      const latestCatalog = yield* input.ren.value.tools.cached
      if (Option.isSome(current) && Option.isSome(latestCatalog) && current.value === latestCatalog.value) return
      const refresh = Option.isNone(current) ? input.boundary.holdUntil(loadRenTools) : loadRenTools
      yield* refresh.pipe(Effect.withErrorReporting, Effect.forkIn(scope, { startImmediately: true }))
    }),
  )
  yield* input.context.session.hook("context", (event) =>
    Effect.sync(() => {
      for (const text of notes(Ref.getUnsafe(latest))) event.system.push({ type: "text", text })
      const instructions = Option.getOrUndefined(Ref.getUnsafe(renCatalog))?.instructions
      if (instructions)
        event.system.push({
          type: "text",
          text: [
            "<mcp_instructions>",
            `  <server name="${renServer}">`,
            `    Use tools from this server through \`execute\` under \`tools[${JSON.stringify(renServer)}]\`.`,
            ...instructions.split("\n").map((line) => `    ${line}`),
            "  </server>",
            "</mcp_instructions>",
          ].join("\n"),
        })
    }),
  )
  return {
    // oxlint-disable-next-line ren/no-comments -- A catalog change reloads OpenCode's servers in the background, so the caller (a pull) never waits for a server. A running call on a changed or removed server ends.
    apply: Effect.fnUntraced(function* (
      apps: Option.Option<AppCatalog.Info>,
      providers: ReadonlyArray<Channel.Provider>,
    ) {
      yield* Ref.set(latest, apps)
      yield* Ref.set(channels, providers)
      const before = yield* changed
      if (Option.isNone(before)) return
      yield* Ref.update(pending, (count) => count + 1)
      yield* reload(before.value).pipe(
        Effect.andThen(watchIfDown),
        Effect.ensuring(Ref.update(pending, (count) => count - 1)),
        Effect.withErrorReporting,
        Effect.forkIn(scope),
      )
    }),
    reloading: Effect.map(Ref.get(pending), (count) => count > 0),
  }
})
