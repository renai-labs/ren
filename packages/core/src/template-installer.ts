export * as TemplateInstaller from "./template-installer.js"

import { Database } from "@ren/db/database"
import type { Agent as AgentSchema } from "@ren/schema/agent"
import { AppProfile } from "@ren/schema/app-profile"
import { Channel } from "@ren/schema/channel"
import type { ChannelInstall } from "@ren/schema/channel-install"
import type { Space as SpaceSchema } from "@ren/schema/space"
import { Template } from "@ren/schema/template"
import type { TemplateInstall } from "@ren/schema/template-install"
import { Slug } from "@ren/util/slug"
import { and, eq, isNull, or, sql } from "drizzle-orm"
import { Context, Effect, Layer, Option, Schema, Struct } from "effect"
import type { Actor } from "./actor.js"
import { Agent } from "./agent.js"
import { App } from "./app.js"
import { AppProfiles } from "./app/profiles.js"
import { AppValidation } from "./app/validation.js"
import { ChannelMappings } from "./channel-mappings.js"
import { ChannelProvider } from "./channel-provider.js"
import { InfraVersions } from "./infra-specs/versions.js"
import { Memory } from "./memory.js"
import { Primitive } from "./primitive.js"
import { Schedules } from "./schedules.js"
import { SettingsRows } from "./settings/rows.js"
import { Space } from "./space.js"
import { Task } from "./task.js"
import { TemplateCatalog } from "./template-catalog.js"
import { TemplateChoices } from "./template-choices.js"
import { Webhooks } from "./webhooks.js"

type Failure = Primitive.NotFound | Primitive.Forbidden | Primitive.Conflict | Primitive.Invalid
export interface Interface {
  readonly preview: (actor: Actor.Info, input: TemplateInstall.Input) => Effect.Effect<TemplateInstall.Preview, Failure>
  readonly apply: (actor: Actor.Info, input: TemplateInstall.Apply) => Effect.Effect<TemplateInstall.Receipt, Failure>
}
export class Service extends Context.Service<Service, Interface>()("@ren/core/TemplateInstaller") {}

const table = Database.Schema
const conflict = new Primitive.Conflict({ message: "The install plan changed. Review it again before installing." })
const sortTriggers = <T extends { readonly id: string }>(items: ReadonlyArray<T>) =>
  items.toSorted((a, b) => a.id.localeCompare(b.id))
const slugCharacters = "abcdefghijklmnopqrstuvwxyz0123456789"
const suffix = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(Template.appSuffixLength)), (byte) =>
    slugCharacters.charAt(byte % slugCharacters.length),
  ).join("")
// oxlint-disable-next-line ren/no-comments -- Every section of a fragment the installer handles, so a new section of native IaC fails typecheck in prepare until the installer handles it.
type Handled =
  | "name"
  | "description"
  | "settings"
  | "agents"
  | "apps"
  | "schedules"
  | "webhooks"
  | "channels"
  | "memory"
  | "factory"
  | "uses"
type Source = Template.Fragment & Record<Exclude<keyof Template.Fragment, Handled>, never>
type ListedApp = Effect.Success<ReturnType<typeof TemplateCatalog.listedApps>>[number]
type Existing = Effect.Success<ReturnType<Space.Interface["get"]>>
type Channel = TemplateChoices.Resolution["channels"][number]
type Mapping = typeof table.channel_mapping.$inferSelect
type ReachableProfile = { readonly id: AppProfile.ID; readonly appId: string; readonly allSpaces?: boolean }

interface Dependency {
  readonly app: ListedApp
  readonly profiles: ReadonlyArray<AppProfile.ID>
}

interface Scope {
  readonly actor: Actor.Info
  readonly entry: Template.Entry
  readonly source: Source
  readonly input: TemplateInstall.Input
  readonly resolved: TemplateChoices.Resolution
  readonly existing?: Existing
  readonly start: { readonly schedules: ReadonlySet<string>; readonly webhooks: ReadonlySet<string> }
}

const notesOf = (initial: ReadonlyArray<TemplateInstall.Problem>) => {
  const problems = [...initial]
  const changes: Array<TemplateInstall.Change> = []
  return {
    problems,
    changes,
    problem: (code: TemplateInstall.ProblemCode, message: string, subject?: string) => {
      problems.push({ code, message, ...(subject && { subject }) })
    },
    add: (action: "create" | "reuse", kind: string, name: string, description?: string) => {
      changes.push({ action, kind, name, ...(description && { description }) })
    },
    skip: (kind: string, name: string) => {
      changes.push({ action: "skip", kind, name })
    },
  }
}
type Notes = ReturnType<typeof notesOf>

const noteAgentsAndTasks = (
  notes: Notes,
  scope: Scope,
  agents: ReadonlyArray<{ readonly source: string; readonly name: string }>,
) => {
  if (scope.input.destination.kind === "new") notes.add("create", "space", scope.input.destination.name)
  for (const agent of agents)
    notes.changes.push({ action: "create", kind: "agent", name: agent.name, source: agent.source })
  const installedName = new Map(agents.map((agent) => [agent.source, agent.name]))
  for (const [slug, task] of Object.entries(scope.entry.onboarding)) {
    const agentName = installedName.get(task.agent)
    if (agentName)
      notes.add(
        "create",
        "task",
        task.title,
        `Onboarding for ${agentName}. Ren goes through it with you after the install.`,
      )
    else notes.skip("task", slug)
  }
}

const noteFactoryAndSchedules = (notes: Notes, scope: Scope) => {
  if (scope.source.factory) {
    if (scope.existing) notes.skip("factory", "Keep this space’s factory")
    else notes.add("create", "factory", scope.entry.name)
  }
  for (const schedule of scope.resolved.schedules)
    notes.changes.push({
      action: "create",
      kind: "schedule",
      name: schedule.slug,
      description: `${scope.start.schedules.has(schedule.slug) ? "Starts after the install" : "Paused"} · ${schedule.declaration.timeZone}`,
      startable: true,
    })
  if (!scope.existing) return
  for (const slug of Object.keys(scope.source.schedules)) notes.skip("schedule", slug)
  for (const slug of Object.keys(scope.source.webhooks)) notes.skip("webhook", slug)
}

const noteStartProblems = (notes: Notes, scope: Scope) => {
  const added = new Set(scope.resolved.schedules.map((schedule) => schedule.slug))
  for (const slug of scope.start.schedules)
    if (!added.has(slug)) notes.problem("unknown-schedule", `Ren adds no schedule “${slug}” to this space.`, slug)
  for (const slug of scope.start.webhooks)
    if (scope.existing || !Object.hasOwn(scope.source.webhooks, slug))
      notes.problem("unknown-webhook", `Ren adds no webhook “${slug}” to this space.`, slug)
}

const noteKept = (notes: Notes, scope: Scope) => {
  const kept = new Set(scope.resolved.channels.map((channel) => channel.slug))
  for (const slug of Object.keys(scope.source.channels)) if (!kept.has(slug)) notes.skip("channel", slug)
  if (!scope.existing) return
  if (Object.values(scope.source.settings).some((value) => !Array.isArray(value) || value.length > 0))
    notes.skip("settings", "Keep this space’s settings")
}

const noteApps = (notes: Notes, scope: Scope, apps: ReturnType<typeof TemplateChoices.bind>["apps"]) => {
  for (const item of apps) {
    const skills = `Skills: ${Object.keys(item.app.skills).join(", ")}.`
    notes.add(
      "create",
      "app",
      item.app.name,
      scope.existing ? `${skills} Every agent in this space can use them.` : skills,
    )
  }
}

const requiredApps = (scope: Scope) => [
  ...new Set([
    ...(scope.source.uses.apps ?? []),
    ...(scope.existing
      ? []
      : Object.values(scope.source.webhooks).flatMap((hook) => ("app" in hook ? [hook.app] : []))),
  ]),
]

const planDependency = (
  notes: Notes,
  scope: Scope,
  slug: string,
  app: ListedApp | undefined,
  reachable: ReadonlyArray<ReachableProfile>,
) => {
  if (!app) {
    notes.problem("app-unlisted", `Registry app “${slug}” is not listed.`, slug)
    return []
  }
  const profiles = reachable
    .filter((profile) => profile.appId === app.id)
    .map((profile) => profile.id)
    .toSorted()
  if (!profiles.length && app.access === "sign-in") {
    notes.problem("app-account", `Registry app “${slug}” needs a connected account.`, slug)
    notes.changes.push({
      action: "skip",
      kind: "app",
      name: slug,
      description: `Connect ${app.name} before you add the template.`,
    })
    return []
  }
  if (!profiles.length) {
    notes.add("create", "app", slug, `Ren adds ${app.name} to the space.`)
    return [{ dependency: { app, profiles }, grants: [] }]
  }
  const granted = !scope.existing && !reachable.some((profile) => profile.appId === app.id && profile.allSpaces)
  notes.add("reuse", "app", slug)
  return [{ dependency: { app, profiles }, grants: granted ? profiles : [] }]
}

const startableOf = (hook: Source["webhooks"][string], apps: ReadonlyMap<string, ListedApp>) => {
  if (!("app" in hook)) return hook.signature.kind === "none"
  const preset = apps.get(hook.app)?.webhooks[hook.preset]
  return preset ? preset.signature.kind === "none" || preset.secret === "ren" : false
}

const noteWebhooks = (notes: Notes, scope: Scope, dependencies: ReadonlyArray<Dependency>) => {
  if (scope.existing) return
  const apps = new Map(dependencies.map((dependency) => [dependency.app.slug, dependency.app]))
  for (const [slug, hook] of Object.entries(scope.source.webhooks)) {
    const startable = startableOf(hook, apps)
    const started = scope.start.webhooks.has(slug)
    if (started && !startable)
      notes.problem(
        "webhook-secret",
        `Webhook “${slug}” needs its signing secret first. Turn it on after the install.`,
        slug,
      )
    notes.changes.push({
      action: "create",
      kind: "webhook",
      name: slug,
      description: started ? "Live. Events start chats." : "Debug mode. Events do not start chats.",
      startable,
    })
  }
}

const keepsMapping = (
  scope: Scope,
  linked: Mapping,
  wanted: { readonly channel: Channel; readonly fallback: boolean },
) => {
  const { channel, fallback } = wanted
  if (!scope.existing) return false
  return (
    linked.space_id === scope.existing.id &&
    !linked.agent_id &&
    !channel.declaration.agent &&
    linked.fallback === fallback &&
    (!fallback || linked.fallback_user_id === scope.actor.userId) &&
    InfraVersions.hash(sortTriggers(linked.triggers)) === InfraVersions.hash(sortTriggers(channel.triggers))
  )
}

const spaceSlugTaken = Effect.fnUntraced(function* (tx: Database.Transaction, scope: Scope) {
  if (scope.input.destination.kind !== "new") return
  const slug = scope.input.destination.slug
  const collision = yield* tx
    .select({ id: table.space.id })
    .from(table.space)
    .where(
      and(
        eq(table.space.organization_id, scope.actor.organizationId),
        eq(table.space.slug, slug),
        isNull(table.space.archived_at),
      ),
    )
  return collision.length ? slug : undefined
})

const reachableProfiles = (tx: Database.Transaction, scope: Scope) =>
  scope.existing
    ? AppProfiles.reachable(tx, { organizationId: scope.actor.organizationId, spaceId: Option.some(scope.existing.id) })
    : tx
        .select({ id: table.app_profile.id, appId: table.app_profile.app_id, allSpaces: table.app_profile.all_spaces })
        .from(table.app_profile)
        .where(
          and(
            eq(table.app_profile.organization_id, scope.actor.organizationId),
            eq(table.app_profile.kind, "shared"),
            or(eq(table.app_profile.all_spaces, true), eq(table.app_profile.created_by_user_id, scope.actor.userId)),
          ),
        )

const dependenciesOf = Effect.fnUntraced(function* (tx: Database.Transaction, notes: Notes, scope: Scope) {
  const required = requiredApps(scope)
  if (!required.length) return { dependencies: [], grants: new Set<AppProfile.ID>() }
  const reachable = yield* reachableProfiles(tx, scope)
  const listed = new Map((yield* TemplateCatalog.listedApps(tx, required)).map((app) => [app.slug, app]))
  const planned = required.flatMap((slug) => planDependency(notes, scope, slug, listed.get(slug), reachable))
  return {
    dependencies: planned.map((item): Dependency => item.dependency),
    grants: new Set(planned.flatMap((item) => item.grants)),
  }
})

const digestOf = (
  scope: Scope,
  notes: Notes,
  dependencies: ReadonlyArray<Dependency>,
  channels: ReadonlyArray<{
    readonly installId: ChannelInstall.ID
    readonly place: string
    readonly linked: Mapping | undefined
    readonly fallback: boolean
  }>,
) =>
  InfraVersions.hash({
    actor: scope.actor.userId,
    org: scope.actor.organizationId,
    input: scope.input,
    entry: Schema.encodeSync(Template.Entry)(scope.entry),
    existing: scope.existing?.id,
    dependencies: dependencies.map((dependency) => ({
      id: dependency.app.id,
      revision: dependency.app.revision,
      profiles: dependency.profiles,
    })),
    bindings: channels.map((channel) => [channel.installId, channel.place, channel.linked?.id, channel.fallback]),
    changes: notes.changes,
    problems: notes.problems,
  })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const catalog = yield* TemplateCatalog.Service
    const spaces = yield* Space.Service
    const agents = yield* Agent.Service
    const apps = yield* App.Service
    const mappings = yield* ChannelMappings.Service
    const providers = yield* ChannelProvider.Registry
    const schedules = yield* Schedules.Service
    const webhooks = yield* Webhooks.Service
    const memory = yield* Memory.Service
    const tasks = yield* Task.Service
    const appProfiles = yield* AppProfiles.Service

    const targetOf = Effect.fnUntraced(function* (
      actor: Actor.Info,
      destination: TemplateInstall.Input["destination"],
    ) {
      if (destination.kind === "new") return destination
      const space = yield* spaces.get(actor, destination.spaceId)
      if (!space.membershipId || !space.canUpdate)
        return yield* new Primitive.Forbidden({ message: "You cannot install templates in this space." })
      return { ...destination, space }
    })

    const takenNames = (actor: Actor.Info, source: Source) =>
      database.transaction((tx) =>
        Effect.gen(function* () {
          const names = yield* tx
            .select({ name: table.agent.name })
            .from(table.agent)
            .where(and(eq(table.agent.organization_id, actor.organizationId), isNull(table.agent.archived_at)))
          const claims = Object.keys(source.apps).length
            ? [...(yield* AppValidation.claims(tx, actor.organizationId)).members.values()].flatMap((member) =>
                Object.keys(member.row.skills),
              )
            : []
          return { agents: names.map((row) => row.name), skills: claims }
        }),
      )

    const checkConnections = Effect.fnUntraced(function* (tx: Database.Transaction, notes: Notes, scope: Scope) {
      for (const kind of new Set(scope.resolved.channels.map((channel) => channel.declaration.kind))) {
        if (Option.isNone(providers.get(kind))) continue
        const installed = yield* tx
          .select({ id: table.channel_install.id })
          .from(table.channel_install)
          .where(
            and(
              eq(table.channel_install.organization_id, scope.actor.organizationId),
              eq(table.channel_install.provider, kind),
            ),
          )
          .limit(1)
        if (!installed.length)
          notes.problem("channel-connect", `Connect ${Channel.titles[kind]} before you add the template.`, kind)
      }
    })

    const inspect = (notes: Notes, scope: Scope) =>
      database.transaction((tx) =>
        Effect.gen(function* () {
          const takenSlug = yield* spaceSlugTaken(tx, scope)
          if (takenSlug) notes.problem("space-slug-taken", `Space slug “${takenSlug}” is already in use.`, takenSlug)
          const live = yield* dependenciesOf(tx, notes, scope)
          yield* checkConnections(tx, notes, scope)
          return live
        }),
      )

    const installOf = (scope: Scope, installId: ChannelInstall.ID) =>
      database
        .transaction((tx) =>
          tx
            .select({ provider: table.channel_install.provider, workspace: table.channel_install.workspace })
            .from(table.channel_install)
            .where(
              and(
                eq(table.channel_install.id, installId),
                eq(table.channel_install.organization_id, scope.actor.organizationId),
              ),
            ),
        )
        .pipe(Effect.map((rows) => rows.at(0)))

    const mappingOf = (installId: ChannelInstall.ID, place: string) =>
      database
        .transaction((tx) =>
          tx
            .select()
            .from(table.channel_mapping)
            .where(and(eq(table.channel_mapping.install_id, installId), eq(table.channel_mapping.place, place))),
        )
        .pipe(Effect.map((rows) => rows.at(0)))

    const bindPlace = Effect.fnUntraced(function* (
      notes: Notes,
      scope: Scope,
      bound: {
        readonly channel: Channel
        readonly installId: ChannelInstall.ID
        readonly workspace: string
        readonly provider: ChannelProvider.Provider
        readonly routing: string
        readonly used: Set<string>
      },
      placeId: string,
    ) {
      const { channel } = bound
      const key = `${bound.installId}/${placeId}`
      if (bound.used.has(key)) {
        notes.problem("channel-place-repeated", "Choose a different destination for each channel.", channel.slug)
        return []
      }
      bound.used.add(key)
      const place = yield* bound.provider
        .place(bound.workspace, placeId)
        .pipe(Effect.catchTag("ChannelProvider.Unavailable", () => Effect.succeed(Option.none())))
      if (Option.isNone(place)) {
        notes.problem(
          "channel-place-unreachable",
          `Ren cannot reach the selected place for “${channel.slug}”.`,
          channel.slug,
        )
        return []
      }
      const fallback = channel.declaration.fallback ?? !place.value.anyoneCanWrite
      const linked = yield* mappingOf(bound.installId, placeId)
      if (linked && !keepsMapping(scope, linked, { channel, fallback })) {
        notes.problem(
          "channel-place-bound",
          `“${place.value.name}” already has a different binding. Choose another place or install without channels.`,
          channel.slug,
        )
        return []
      }
      notes.add(linked ? "reuse" : "create", "channel", place.value.name, bound.routing)
      return [{ ...channel, installId: bound.installId, place: placeId, linked, fallback }]
    })

    const bindChannel = Effect.fnUntraced(function* (notes: Notes, scope: Scope, channel: Channel, used: Set<string>) {
      const binding = scope.input.bindings?.[channel.slug]
      if (!binding) {
        notes.problem("channel-destination", `Choose a destination for “${channel.slug}”.`, channel.slug)
        return []
      }
      const install = yield* installOf(scope, binding.installId)
      if (!install || install.provider !== channel.declaration.kind) {
        notes.problem(
          "channel-install",
          `Connect ${Channel.titles[channel.declaration.kind]} before choosing a destination.`,
          channel.slug,
        )
        return []
      }
      const provider = providers.get(install.provider)
      const offered = Option.isSome(provider) ? provider.value.triggers : []
      const titles = new Map(offered.map((trigger) => [trigger.id, trigger.title] as const))
      if (Option.isNone(provider) || channel.triggers.some((rule) => !titles.has(rule.id))) {
        notes.problem("channel-trigger", `A trigger for “${channel.slug}” is not available.`, channel.slug)
        return []
      }
      const modes = channel.triggers.map((rule) => titles.get(rule.id) ?? rule.id)
      const bound = {
        channel,
        installId: binding.installId,
        workspace: install.workspace,
        provider: provider.value,
        routing: modes.length ? `Automatic: ${modes.join(", ")}` : "Only when mentioned",
        used,
      }
      const places = yield* Effect.forEach(binding.places, (placeId) => bindPlace(notes, scope, bound, placeId))
      return places.flat()
    })

    const bindChannels = Effect.fnUntraced(function* (notes: Notes, scope: Scope) {
      const used = new Set<string>()
      const channels = yield* Effect.forEach(scope.resolved.channels, (channel) =>
        bindChannel(notes, scope, channel, used),
      )
      return channels.flat()
    })

    const prepare = Effect.fnUntraced(function* (
      actor: Actor.Info,
      input: TemplateInstall.Input,
      entry: Template.Entry,
    ) {
      const resolved = TemplateChoices.resolve(entry, input)
      const source: Source = entry.fragment
      const target = yield* targetOf(actor, input.destination)
      const taken = yield* takenNames(actor, source)
      const named = TemplateChoices.nameAgents(resolved, input, taken.agents)
      const paths = Object.keys(source.memory)
      const files =
        paths.length && target.kind === "existing" ? yield* memory.list(actor, { spaceId: target.spaceId }) : []
      const folder = paths.length
        ? TemplateChoices.free(new Set(files.map((path) => path.split("/").at(0) ?? "")), entry.slug)
        : undefined
      const bound = TemplateChoices.bind(source, taken.skills, folder)
      const notes = notesOf([...resolved.problems, ...named.problems])
      const scope: Scope = {
        actor,
        entry,
        source,
        input,
        resolved,
        ...(target.kind === "existing" && { existing: target.space }),
        start: { schedules: new Set(input.start?.schedules), webhooks: new Set(input.start?.webhooks) },
      }
      noteAgentsAndTasks(notes, scope, named.agents)
      noteFactoryAndSchedules(notes, scope)
      noteStartProblems(notes, scope)
      noteKept(notes, scope)
      if (folder) notes.add("create", "memory", `${folder}/`)
      noteApps(notes, scope, bound.apps)
      const live = yield* inspect(notes, scope)
      noteWebhooks(notes, scope, live.dependencies)
      const channels = yield* bindChannels(notes, scope)
      if (!notes.changes.some((change) => change.action === "create"))
        notes.problem("nothing-to-add", "This install has nothing to add.")
      return {
        preview: {
          digest: digestOf(scope, notes, live.dependencies, channels),
          changes: notes.changes,
          problems: notes.problems,
        },
        entry,
        resolved,
        target,
        installAgents: named.agents,
        bound,
        folder,
        source,
        channels,
        dependencies: live.dependencies,
        grants: live.grants,
      }
    })

    type Plan = Effect.Success<ReturnType<typeof prepare>>
    type Created = Array<TemplateInstall.Created>
    type Installed = Existing

    const destinationSpace = (actor: Actor.Info, plan: Plan) =>
      plan.target.kind === "existing"
        ? Effect.succeed<Installed>(plan.target.space)
        : spaces.create(actor, {
            name: plan.target.name,
            slug: plan.target.slug,
            ...(plan.source.description && { description: plan.source.description }),
          })

    const seedNewSpace = Effect.fnUntraced(function* (
      tx: Database.Transaction,
      plan: Plan,
      spaceId: SpaceSchema.ID,
      created: Created,
    ) {
      if (plan.target.kind !== "new") return
      created.push({ kind: "space", id: spaceId, name: plan.target.name })
      if (plan.grants.size)
        yield* tx
          .insert(table.app_profile_space)
          .values([...plan.grants].map((profileId) => ({ profile_id: profileId, space_id: spaceId })))
      yield* SettingsRows.write(tx, { space_id: spaceId }, plan.bound.settings(plan.source.settings))
    })

    const addAppAccounts = Effect.fnUntraced(function* (
      tx: Database.Transaction,
      actor: Actor.Info,
      plan: Plan,
      space: Installed,
      created: Created,
    ) {
      const isPrivate = space.kind === "private"
      for (const { app } of plan.dependencies.filter((item) => !item.profiles.length)) {
        const taken = new Set(
          (yield* tx
            .select({ slug: table.app_profile.slug })
            .from(table.app_profile)
            .where(
              and(eq(table.app_profile.organization_id, actor.organizationId), eq(table.app_profile.app_id, app.id)),
            )).map((row) => row.slug),
        )
        const added = yield* appProfiles.create(actor, {
          appId: app.id,
          name: app.name,
          slug: Slug.free(Slug.of(space.slug, AppProfile.maximumSlugLength), taken, AppProfile.maximumSlugLength),
          kind: isPrivate ? "private" : "shared",
          ...(!isPrivate && { spaceIds: [space.id] }),
        })
        created.push({ kind: "app-account", id: added.id, name: app.name, source: app.slug })
      }
    })

    const addApps = Effect.fnUntraced(function* (
      actor: Actor.Info,
      plan: Plan,
      spaceId: SpaceSchema.ID,
      created: Created,
    ) {
      for (const item of plan.bound.apps) {
        const installed = `${item.slug}-${suffix()}`
        const added = yield* apps.create(actor, { ...item.app, slug: installed, ownerSpaceId: spaceId })
        created.push({ kind: "app", id: added.id, name: installed, source: item.slug })
      }
    })

    const addAgents = Effect.fnUntraced(function* (
      tx: Database.Transaction,
      actor: Actor.Info,
      plan: Plan,
      spaceId: SpaceSchema.ID,
      created: Created,
    ) {
      const ids = new Map<string, AgentSchema.ID>()
      const global = (yield* tx
        .select({ id: table.agent.id })
        .from(table.agent)
        .where(and(isNull(table.agent.organization_id), eq(table.agent.name, "ren"), isNull(table.agent.archived_at)))
        .limit(1)).at(0)?.id
      if (global) ids.set("ren", global)
      for (const item of plan.installAgents) {
        const description = item.declaration.description
        const settings = plan.bound.settings(item.declaration.settings)
        const instructions = [...plan.bound.instructions, settings.instructions].filter(Boolean).join("\n\n")
        const added = yield* agents.create(actor, {
          ownerSpaceId: spaceId,
          name: item.name,
          isSubagent: item.declaration.isSubagent,
          settings: { ...settings, ...(instructions && { instructions }) },
          // ast-grep-ignore: no-nullish-comparison, -- an empty description is written as given
          ...(description !== undefined && { description }),
        })
        ids.set(item.source, added.id)
        created.push({ kind: "agent", id: added.id, name: item.name, source: item.source })
      }
      return (name: string) =>
        Effect.fromNullishOr(ids.get(name)).pipe(
          Effect.mapError(() => new Primitive.Invalid({ message: `Agent “${name}” cannot be resolved.` })),
        )
    })
    type ResolveAgent = Effect.Success<ReturnType<typeof addAgents>>

    const addFactory = Effect.fnUntraced(function* (
      actor: Actor.Info,
      plan: Plan,
      spaceId: SpaceSchema.ID,
      resolveAgent: ResolveAgent,
      created: Created,
    ) {
      const factory = plan.target.kind === "new" ? plan.source.factory : undefined
      if (!factory) return
      const entries = yield* Effect.forEach(factory.agents, (node) =>
        Effect.gen(function* () {
          const agentId = yield* resolveAgent(node.agent)
          const to = yield* Effect.forEach(node.to ?? [], (edge) =>
            Effect.gen(function* () {
              const next = yield* resolveAgent(edge.agent)
              const otherwise = edge.else ? yield* resolveAgent(edge.else) : undefined
              return { ...Struct.omit(edge, ["agent", "else"]), agentId: next, ...(otherwise && { else: otherwise }) }
            }),
          )
          return { ...Struct.omit(node, ["agent", "to"]), agentId, to }
        }),
      )
      yield* spaces.update(actor, spaceId, { factory: { maxHandoffs: factory.maxHandoffs, agents: entries } })
      created.push({ kind: "factory", id: spaceId, name: plan.entry.name })
    })

    const addSchedules = Effect.fnUntraced(function* (
      actor: Actor.Info,
      plan: Plan,
      input: TemplateInstall.Input,
      spaceId: SpaceSchema.ID,
      resolveAgent: ResolveAgent,
      created: Created,
    ) {
      for (const schedule of plan.resolved.schedules) {
        const declaration = schedule.declaration
        const agentId = declaration.agent ? yield* resolveAgent(declaration.agent) : undefined
        const added = yield* schedules.create(actor, {
          spaceId,
          slug: schedule.slug,
          name: declaration.name ?? schedule.slug,
          message: plan.bound.text(declaration.message),
          when: {
            cron: declaration.cron,
            timeZone: declaration.timeZone,
            ...(declaration.until && { until: declaration.until }),
          },
          ...(agentId && { agentId }),
        })
        if (!input.start?.schedules?.includes(schedule.slug)) yield* schedules.pause(actor, added.id, {})
        created.push({ kind: "schedule", id: added.id, name: schedule.slug, source: schedule.slug })
      }
    })

    const webhookSource = (plan: Plan, slug: string, hook: Source["webhooks"][string]) => {
      if (!("app" in hook))
        return Effect.succeed({
          _tag: "custom" as const,
          name: hook.name ?? slug,
          message: plan.bound.text(hook.message),
          parser: Struct.pick(hook, [
            "signature",
            "handshake",
            "signedHandshake",
            "filter",
            "eventId",
            "threadKey",
            "title",
          ]),
        })
      return Effect.fromNullishOr(
        plan.dependencies.find((dependency) => dependency.app.slug === hook.app)?.app.id,
      ).pipe(
        Effect.mapError(() => new Primitive.Invalid({ message: `App “${hook.app}” cannot be resolved.` })),
        Effect.map((appId) => ({ _tag: "preset" as const, appId, preset: hook.preset })),
      )
    }

    const addWebhooks = Effect.fnUntraced(function* (
      actor: Actor.Info,
      plan: Plan,
      input: TemplateInstall.Input,
      spaceId: SpaceSchema.ID,
      resolveAgent: ResolveAgent,
      created: Created,
    ) {
      if (plan.target.kind !== "new") return
      for (const [slug, hook] of Object.entries(plan.source.webhooks)) {
        const agentId = hook.agent ? yield* resolveAgent(hook.agent) : undefined
        const added = yield* webhooks.create(actor, {
          spaceId,
          slug,
          source: yield* webhookSource(plan, slug, hook),
          ...(agentId && { agentId }),
        })
        if (input.start?.webhooks?.includes(slug)) yield* webhooks.update(actor, added.id, { mode: "live" })
        created.push({ kind: "webhook", id: added.id, name: slug, source: slug })
      }
    })

    const addChannels = Effect.fnUntraced(function* (
      actor: Actor.Info,
      plan: Plan,
      spaceId: SpaceSchema.ID,
      resolveAgent: ResolveAgent,
      created: Created,
    ) {
      for (const channel of plan.channels) {
        const agentId = channel.declaration.agent ? yield* resolveAgent(channel.declaration.agent) : undefined
        const linked = yield* mappings.create(
          actor,
          {
            installId: channel.installId,
            place: channel.place,
            spaceId,
            triggers: channel.triggers.map((trigger) =>
              trigger.prompt ? { id: trigger.id, prompt: plan.bound.text(trigger.prompt) } : trigger,
            ),
            fallback: channel.fallback,
            ...(agentId && { agentId }),
          },
          { conflictIfDifferent: true },
        )
        created.push({ kind: "channel", id: linked.id, name: channel.place, source: channel.slug })
      }
    })

    const addTasks = Effect.fnUntraced(function* (
      actor: Actor.Info,
      plan: Plan,
      spaceId: SpaceSchema.ID,
      resolveAgent: ResolveAgent,
      created: Created,
    ) {
      for (const item of plan.resolved.onboarding) {
        const added = yield* tasks.create(actor, {
          spaceId,
          title: item.task.title,
          description: plan.bound.text(item.task.description),
          agentId: yield* resolveAgent(item.task.agent),
        })
        created.push({ kind: "task", id: added.id, name: `${added.identifier} ${added.title}`, source: item.slug })
      }
    })

    const write = Effect.fnUntraced(function* (
      tx: Database.Transaction,
      actor: Actor.Info,
      input: TemplateInstall.Input,
      plan: Plan,
    ) {
      yield* tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('ren-template-install'), hashtext(${actor.organizationId}))`,
      )
      const space = yield* destinationSpace(actor, plan)
      const created: Created = []
      yield* seedNewSpace(tx, plan, space.id, created)
      if (plan.folder) {
        // oxlint-disable-next-line ren/no-comments -- Only seed the approved catalog files as the installer. An originating chat cannot edit another space's memory.
        const installer = Struct.omit(actor, ["agent"])
        for (const [file, content] of Object.entries(plan.source.memory)) {
          const path = `${plan.folder}/${file}`
          if (!Schema.is(Memory.SafePath)(path))
            return yield* new Primitive.Invalid({ message: `Invalid template memory file: ${file}` })
          yield* memory.write(installer, { spaceId: space.id, path, content: plan.bound.text(content), mode: "create" })
        }
      }
      yield* addAppAccounts(tx, actor, plan, space, created)
      yield* addApps(actor, plan, space.id, created)
      const resolveAgent = yield* addAgents(tx, actor, plan, space.id, created)
      yield* addFactory(actor, plan, space.id, resolveAgent, created)
      yield* addSchedules(actor, plan, input, space.id, resolveAgent, created)
      yield* addWebhooks(actor, plan, input, space.id, resolveAgent, created)
      yield* addChannels(actor, plan, space.id, resolveAgent, created)
      yield* addTasks(actor, plan, space.id, resolveAgent, created)
      const owner = plan.resolved.onboarding.find((item) => !plan.source.agents[item.task.agent]?.isSubagent)?.task
        .agent
      return { spaceId: space.id, created, ...(owner && { onboardingAgentId: yield* resolveAgent(owner) }) }
    })

    return Service.of({
      preview: Effect.fn("TemplateInstaller.preview")(function* (actor, input) {
        return (yield* prepare(actor, input, yield* catalog.get(input.slug))).preview
      }),
      apply: Effect.fn("TemplateInstaller.apply")(function* (actor, approval) {
        const input = Struct.omit(approval, ["digest"])
        const plan = yield* prepare(actor, input, yield* catalog.get(input.slug))
        if (plan.preview.digest !== approval.digest || plan.preview.problems.length) return yield* conflict
        return yield* database.transaction((tx) => write(tx, actor, input, plan))
      }),
    })
  }),
)
