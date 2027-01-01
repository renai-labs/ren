export * as OpenCodeMcp from "./mcp.js"

import type { Plugin } from "@opencode/plugin/effect"
import { Mcp } from "@opencode/schema/mcp"
import { AppMcp } from "../../app-mcp.js"
import { UsageClaims } from "../../usage-claims.js"
import { BrainToken } from "@ren/brain-api/brain-token"
import { BrainMcp } from "@ren/brain-api/brain-mcp"
import type { AppCatalog } from "@ren/schema/app-catalog"
import type { BrainSettings } from "@ren/schema/brain-settings"
import type { Channel } from "@ren/schema/channel"
import { Credential } from "@ren/schema/credential"
import { Models } from "@ren/schema/models"
import { Clock, Duration, Effect, Equal, FiberHandle, Option, Ref, Schedule, Semaphore } from "effect"
import { CurrentToken } from "../../current-token.js"
import { OpenCodeChat } from "./chat.js"
import type { OpenCodeExecution } from "./execution.js"

export const renServer = "ren"

export interface RenAccess {
  readonly address: Effect.Effect<Option.Option<string>>
  readonly token: Effect.Effect<Option.Option<string>>
}

export interface Ren extends RenAccess {
  readonly lastSpeaker: (sessionId: string) => Effect.Effect<Option.Option<OpenCodeChat.Speaker>>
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

interface Place {
  readonly local: boolean
  // oxlint-disable-next-line ren/no-comments -- The chat's hand is a person's own device, which gets no key of Ren.
  readonly isDevice?: boolean
}

interface Options extends Place {
  readonly speakerHeaders: Readonly<Record<string, string>>
}

// oxlint-disable-next-line ren/no-comments -- A literal env value or argument can name a placeholder too, which only the egress makes work.
const needsKey = (entry: AppCatalog.McpEntry) => {
  const declaration = entry.declaration
  if (declaration.transport.type !== "local") return false
  return (
    declaration.auth.type !== "none" ||
    declaration.requiredCredentials.some((credential) => !credential.optional) ||
    [...Object.values(declaration.transport.env ?? {}), ...declaration.transport.command].some(
      (text) => text.search(Credential.placeholderPattern) >= 0,
    )
  )
}

const startsAt = (entry: AppCatalog.McpEntry, place: Place) =>
  entry.declaration.transport.type !== "local" || (place.local && !(place.isDevice && needsKey(entry)))

// oxlint-disable-next-line ren/no-comments -- The apps with a server that runs as a program and needs a key of Ren, by name: it does not start on a person's own device.
export const appsNeedingKeys = (apps: Option.Option<AppCatalog.Info>): ReadonlyArray<string> => [
  ...new Set(
    entries(apps)
      .filter(needsKey)
      .map(
        (entry) =>
          Option.getOrUndefined(catalogOf(apps))?.apps.find((app) => app.appSlug === entry.appSlug)?.name ??
          entry.appSlug,
      ),
  ),
]

const configOf = (entry: AppCatalog.McpEntry, options: Options): Option.Option<Mcp.RemoteConfig | Mcp.LocalConfig> => {
  const timeouts = entry.declaration.timeouts
  const timeout = timeouts && { timeout: new Mcp.TimeoutConfig(timeouts) }
  const transport = entry.declaration.transport
  if (!startsAt(entry, options)) return Option.none()
  if (transport.type === "local") {
    const environment = { ...transport.env, ...(!options.isDevice && entry.env) }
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
const namespaces = (apps: Option.Option<AppCatalog.Info>, place: Place) =>
  entries(apps).flatMap((entry) =>
    startsAt(entry, place)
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

export const notes = (apps: Option.Option<AppCatalog.Info>, place: Pick<Place, "isDevice"> = {}) =>
  Option.match(catalogOf(apps), {
    onNone: () => [],
    onSome: (catalog) => [...(place.isDevice ? [] : envNotes(catalog)), ...bundleNotes(catalog)],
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

export const make = Effect.fnUntraced(function* (input: {
  readonly context: Pick<Plugin.Context, "mcp" | "tool" | "session">
  readonly boundary: OpenCodeExecution.Boundary
  readonly isSession: boolean
  readonly hasWorkspace: boolean
  readonly device: () => BrainSettings.OwnDevice | undefined
  readonly apps: Option.Option<AppCatalog.Info>
  readonly channels: ReadonlyArray<Channel.Provider>
  readonly sessionId: string
  readonly ren: Option.Option<Ren>
}) {
  if (!input.isSession) return { apply: () => Effect.void, reloading: Effect.succeed(false) }
  const place = (): Place => ({ local: input.hasWorkspace, isDevice: Boolean(input.device()) })
  const latest = yield* Ref.make(input.apps)
  const channels = yield* Ref.make(input.channels)
  const speaker = yield* Ref.make(Option.none<OpenCodeChat.Speaker>())
  const presented = yield* Ref.make(Option.none<string>())
  const tokenOf = (ren: Ren) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const kept = Option.filter(yield* Ref.get(presented), (token) =>
        Option.exists(
          BrainToken.expiry(token),
          (exp) => exp * 1000 - now > Duration.toMillis(CurrentToken.refreshBefore),
        ),
      )
      const token = Option.isSome(kept) ? kept : yield* ren.token
      yield* Ref.set(presented, token)
      return token
    })
  const renServers = Effect.gen(function* () {
    if (Option.isNone(input.ren)) return []
    const address = yield* input.ren.value.address
    const token = yield* tokenOf(input.ren.value)
    if (Option.isNone(address) || Option.isNone(token)) return []
    const current = yield* Ref.get(speaker)
    const headers = {
      Authorization: `Bearer ${token.value}`,
      [BrainMcp.sessionHeader]: input.sessionId,
    }
    const base = address.value.replace(/\/$/u, "")
    return [
      {
        name: renServer,
        config: new Mcp.RemoteConfig({
          type: "remote",
          url: `${base}${BrainMcp.path}`,
          protocol: "2026-07-28",
          oauth: false,
          headers: { ...headers, ...(Option.isSome(current) && { [BrainMcp.userHeader]: current.value.userID }) },
        }),
        within: 2 * openCodeTimeout,
      },
      ...(yield* Ref.get(channels)).map((provider) => ({
        name: provider,
        config: new Mcp.RemoteConfig({
          type: "remote",
          url: `${base}${BrainMcp.channelPath(provider)}`,
          protocol: "2026-07-28",
          oauth: false,
          headers,
        }),
        within: 2 * openCodeTimeout,
      })),
    ]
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
    Effect.zipWith(speakerHeaders, renServers, (headers, ren): ReadonlyArray<Server> => [
      ...servers(apps, { ...place(), speakerHeaders: headers }),
      ...ren,
    ])
  const applied = yield* Ref.make(yield* desired(input.apps))
  const machine = yield* Ref.make(input.device()?.machineId)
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
    for (const each of namespaces(Ref.getUnsafe(latest), place())) editor.namespace(each)
  })
  const listed = input.context.mcp.list().pipe(
    Effect.orDie,
    Effect.map((found) => found.data),
  )
  const statuses = Effect.map(listed, (all) => new Map(all.map((server) => [server.name, server.status.status])))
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
  const restarted = Effect.fnUntraced(function* (names: ReadonlyArray<string>) {
    if (!names.length) return
    yield* Ref.set(skipped, new Set(names))
    yield* input.context.mcp.reload()
    yield* Ref.set(skipped, new Set())
    yield* input.context.mcp.reload()
  })

  const reconnect = reloads.withPermit(Effect.flatMap(down, restarted))

  // oxlint-disable-next-line ren/no-comments -- A server that runs as a program belongs to the hand where it started; after the chat moved to or from a device it starts again on the new hand.
  const restart = (names: ReadonlyArray<string>) => reloads.withPermit(restarted(names))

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

  if ((yield* Ref.get(applied)).length) {
    yield* Ref.update(pending, (count) => count + 1)
    yield* input.boundary
      .holdUntil(
        ready([]).pipe(Effect.andThen(watchIfDown), Effect.ensuring(Ref.update(pending, (count) => count - 1))),
      )
      .pipe(Effect.withErrorReporting, Effect.forkScoped({ startImmediately: true }))
  }
  // oxlint-disable-next-line ren/no-comments -- A turn calls Ren MCP and the servers that send their speaker as its speaker: when the speaker changes, the prompt waits for their new headers, so no step runs as the previous speaker. Other changes reload in the background.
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
        yield* reload(before.value, [renServer, ...sendingSpeaker]).pipe(Effect.andThen(watchIfDown))
      }
      if ((yield* down).length) yield* retry
    }),
  )
  yield* input.context.session.hook("context", (event) =>
    Effect.gen(function* () {
      const isDevice = Boolean(input.device())
      for (const text of notes(Ref.getUnsafe(latest), { isDevice })) event.system.push({ type: "text", text })
      if (!isDevice) return
      const programs = new Set(
        Ref.getUnsafe(applied).flatMap((server) => (server.config.type === "local" ? [server.name] : [])),
      )
      for (const server of yield* listed)
        if (programs.has(server.name) && server.status.status === "failed")
          event.system.push({
            type: "text",
            text: `The MCP server ${server.name} did not start on this device: ${server.status.error}`,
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
      const isMoved = (yield* Ref.getAndSet(machine, input.device()?.machineId)) !== input.device()?.machineId
      const programs = isMoved
        ? Ref.getUnsafe(applied).flatMap((server) => (server.config.type === "local" ? [server.name] : []))
        : []
      if (Option.isNone(before) && !programs.length) return
      yield* Ref.update(pending, (count) => count + 1)
      yield* restart(programs).pipe(
        Effect.andThen(reload(Option.getOrElse(before, () => []))),
        Effect.andThen(watchIfDown),
        Effect.ensuring(Ref.update(pending, (count) => count - 1)),
        Effect.withErrorReporting,
        Effect.forkIn(scope),
      )
    }),
    reloading: Effect.map(Ref.get(pending), (count) => count > 0),
  }
})
