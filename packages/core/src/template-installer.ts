export * as TemplateInstaller from "./template-installer.js"

import { Database } from "@ren/db/database"
import { Agent as AgentSchema } from "@ren/schema/agent"
import type { App as AppSchema } from "@ren/schema/app"
import type { AppProfile as AppProfileSchema } from "@ren/schema/app-profile"
import { Channel } from "@ren/schema/channel"
import { Template } from "@ren/schema/template"
import type { TemplateInstall } from "@ren/schema/template-install"
import { and, eq, isNull, or, sql } from "drizzle-orm"
import { Context, Effect, Layer, Option, Schema, Struct } from "effect"
import type { Actor } from "./actor.js"
import { Agent } from "./agent.js"
import { App } from "./app.js"
import { AppProfiles } from "./app/profiles.js"
import { AppQueries } from "./app/queries.js"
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

    const prepare = Effect.fnUntraced(function* (
      actor: Actor.Info,
      input: TemplateInstall.Input,
      entry: Template.Entry,
    ) {
      const resolved = TemplateChoices.resolve(entry, input)
      const problems = [...resolved.problems]
      const problem = (code: TemplateInstall.ProblemCode, message: string, subject?: string) =>
        problems.push({ code, message, ...(subject !== undefined && { subject }) })
      const changes: Array<TemplateInstall.Change> = []
      const plus = (kind: string, name: string, description?: string) =>
        changes.push({ action: "create", kind, name, ...(description && { description }) })
      const reuse = (kind: string, name: string, description?: string) =>
        changes.push({ action: "reuse", kind, name, ...(description && { description }) })
      const skip = (kind: string, name: string) => changes.push({ action: "skip", kind, name })
      const source: Template.Fragment & Record<Exclude<keyof Template.Fragment, Handled>, never> = entry.fragment
      const destination = input.destination
      const existing = destination.kind === "existing" ? yield* spaces.get(actor, destination.spaceId) : undefined
      if (existing && (!existing.membershipId || !existing.canUpdate)) {
        return yield* new Primitive.Forbidden({ message: "You cannot install templates in this space." })
      }
      const taken = yield* database.transaction((tx) =>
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
          return { agents: new Set(names.map((row) => row.name)), skills: new Set(claims) }
        }),
      )
      const free = (used: Set<string>, base: string) => {
        const name = [base, ...Array.from({ length: 98 }, (_, index) => `${base}-${index + 2}`)].find(
          (candidate) => !used.has(candidate) && !AgentSchema.reserved.has(candidate),
        )
        if (name !== undefined) used.add(name)
        return name ?? base
      }
      const installAgents = resolved.agents.map((agent) => {
        if (input.names?.[agent.source] === undefined) return { ...agent, name: free(taken.agents, agent.name) }
        if (taken.agents.has(agent.name))
          problem("agent-name-taken", `Agent name “${agent.name}” is already in use. Choose another name.`, agent.name)
        taken.agents.add(agent.name)
        return agent
      })
      const installApps = Object.entries(source.apps).map(([slug, app]) => ({
        slug,
        app: {
          ...app,
          skills: Object.fromEntries(
            Object.entries(app.skills).map(([skill, content]) => [free(taken.skills, skill), content] as const),
          ),
        },
      }))
      if (destination.kind === "new") plus("space", destination.name)
      for (const agent of installAgents)
        changes.push({ action: "create", kind: "agent", name: agent.name, source: agent.source })
      const installedName = new Map(installAgents.map((agent) => [agent.source, agent.name]))
      for (const [slug, task] of Object.entries(entry.onboarding)) {
        const agentName = installedName.get(task.agent)
        if (agentName)
          plus("task", task.title, `Onboarding for ${agentName}. Ren goes through it with you after the install.`)
        else skip("task", slug)
      }
      if (source.factory) {
        if (existing) skip("factory", "Keep this space’s factory")
        else plus("factory", entry.name)
      }
      const start = { schedules: new Set(input.start?.schedules), webhooks: new Set(input.start?.webhooks) }
      for (const schedule of resolved.schedules)
        changes.push({
          action: "create",
          kind: "schedule",
          name: schedule.slug,
          description: `${start.schedules.has(schedule.slug) ? "Starts after the install" : "Paused"} · ${schedule.declaration.timeZone}`,
          startable: true,
        })
      if (existing) for (const slug of Object.keys(source.schedules)) skip("schedule", slug)
      if (existing) for (const slug of Object.keys(source.webhooks)) skip("webhook", slug)
      for (const slug of start.schedules)
        if (!resolved.schedules.some((schedule) => schedule.slug === slug))
          problem("unknown-schedule", `Ren adds no schedule “${slug}” to this space.`, slug)
      for (const slug of start.webhooks)
        if (existing || !Object.hasOwn(source.webhooks, slug))
          problem("unknown-webhook", `Ren adds no webhook “${slug}” to this space.`, slug)
      const ignoredChannels = Object.keys(source.channels).filter(
        (slug) => !resolved.channels.some((channel) => channel.slug === slug),
      )
      for (const slug of ignoredChannels) skip("channel", slug)
      if (existing && Object.keys(source.memory).length) skip("memory", "Keep this space’s memory")
      if (
        existing &&
        Object.values(source.settings).some((value) => (Array.isArray(value) ? value.length : value !== undefined))
      )
        skip("settings", "Keep this space’s settings")
      for (const item of installApps) {
        const skills = `Skills: ${Object.keys(item.app.skills).join(", ")}.`
        plus("app", item.app.name, existing ? `${skills} Every agent in this space can use them.` : skills)
      }

      const live = yield* database.transaction((tx) =>
        Effect.gen(function* () {
          if (destination.kind === "new") {
            const collision = yield* tx
              .select({ id: table.space.id })
              .from(table.space)
              .where(
                and(
                  eq(table.space.organization_id, actor.organizationId),
                  eq(table.space.slug, destination.slug),
                  isNull(table.space.archived_at),
                ),
              )
            if (collision.length)
              problem("space-slug-taken", `Space slug “${destination.slug}” is already in use.`, destination.slug)
          }
          const required = [
            ...new Set([
              ...(source.uses.apps ?? []),
              ...(!existing ? Object.values(source.webhooks).flatMap((hook) => ("app" in hook ? [hook.app] : [])) : []),
            ]),
          ]
          const appIds = new Map<string, AppSchema.ID>()
          const presets = new Map<string, AppSchema.Definition["webhooks"]>()
          const addApps: Array<{ id: AppSchema.ID; slug: string; name: string }> = []
          const grants = new Set<AppProfileSchema.ID>()
          const dependencies: Array<{ id: AppSchema.ID; revision: number; profiles: string[] }> = []
          if (required.length) {
            const reachable = existing
              ? yield* AppProfiles.reachable(tx, {
                  organizationId: actor.organizationId,
                  spaceId: Option.some(existing.id),
                })
              : yield* tx
                  .select({
                    id: table.app_profile.id,
                    appId: table.app_profile.app_id,
                    allSpaces: table.app_profile.all_spaces,
                  })
                  .from(table.app_profile)
                  .where(
                    and(
                      eq(table.app_profile.organization_id, actor.organizationId),
                      eq(table.app_profile.kind, "shared"),
                      or(
                        eq(table.app_profile.all_spaces, true),
                        eq(table.app_profile.created_by_user_id, actor.userId),
                      ),
                    ),
                  )
            for (const slug of required) {
              const app = (yield* tx
                .select({
                  id: table.app.id,
                  name: table.app.name,
                  revision: table.app.revision,
                  webhooks: table.app.webhooks,
                  mcps: table.app.mcps,
                  requiredCredentials: table.app.required_credentials,
                })
                .from(table.app)
                .where(
                  and(
                    eq(table.app.slug, slug),
                    isNull(table.app.organization_id),
                    isNull(table.app.archived_at),
                    AppQueries.isListed,
                  ),
                )).at(0)
              if (!app) {
                problem("app-unlisted", `Registry app “${slug}” is not listed.`, slug)
                continue
              }
              const profiles = reachable
                .filter((profile) => profile.appId === app.id)
                .map((profile) => profile.id)
                .sort()
              if (!profiles.length) {
                const selfServe =
                  !app.requiredCredentials.length &&
                  Object.values(app.mcps).every((mcp) => mcp.transport.type === "managed")
                if (!selfServe) {
                  problem("app-account", `Registry app “${slug}” needs a connected account.`, slug)
                  changes.push({
                    action: "skip",
                    kind: "app",
                    name: slug,
                    description: `Connect ${app.name} before you add the template.`,
                  })
                  continue
                }
                addApps.push({ id: app.id, slug, name: app.name })
                appIds.set(slug, app.id)
                presets.set(slug, app.webhooks)
                dependencies.push({ id: app.id, revision: app.revision, profiles: [] })
                plus("app", slug, `Ren adds ${app.name} to the space.`)
                continue
              }
              const granted =
                !existing &&
                !reachable.some((profile) => profile.appId === app.id && "allSpaces" in profile && profile.allSpaces)
              for (const id of granted ? profiles : []) grants.add(id)
              appIds.set(slug, app.id)
              presets.set(slug, app.webhooks)
              dependencies.push({ id: app.id, revision: app.revision, profiles })
              reuse("app", slug)
            }
          }
          const channels = yield* Effect.forEach(resolved.channels, (channel) =>
            Effect.gen(function* () {
              const inputBinding = input.bindings?.[channel.slug]
              if (!inputBinding) {
                problem("channel-destination", `Choose a destination for “${channel.slug}”.`, channel.slug)
                return []
              }
              const install = (yield* tx
                .select({
                  id: table.channel_install.id,
                  provider: table.channel_install.provider,
                  workspace: table.channel_install.workspace,
                })
                .from(table.channel_install)
                .where(
                  and(
                    eq(table.channel_install.id, inputBinding.installId),
                    eq(table.channel_install.organization_id, actor.organizationId),
                  ),
                )).at(0)
              if (!install || install.provider !== channel.declaration.kind) {
                problem(
                  "channel-install",
                  `Connect ${Channel.titles[channel.declaration.kind]} before choosing a destination.`,
                  channel.slug,
                )
                return []
              }
              const provider = providers.get(install.provider)
              if (
                Option.isNone(provider) ||
                channel.triggers.some((rule) => !provider.value.triggers.some((trigger) => trigger.id === rule.id))
              ) {
                problem("channel-trigger", `A trigger for “${channel.slug}” is not available.`, channel.slug)
                return []
              }
              return yield* Effect.forEach(inputBinding.places, (place) =>
                Effect.gen(function* () {
                  const linked = (yield* tx
                    .select()
                    .from(table.channel_mapping)
                    .where(
                      and(eq(table.channel_mapping.install_id, install.id), eq(table.channel_mapping.place, place)),
                    )).at(0)
                  return { ...channel, installId: inputBinding.installId, place, install, linked }
                }),
              )
            }),
          )
          for (const kind of new Set(Object.values(source.channels).map((channel) => channel.kind))) {
            const provider = providers.get(kind)
            if (Option.isNone(provider)) continue
            const installed = yield* tx
              .select({ id: table.channel_install.id })
              .from(table.channel_install)
              .where(
                and(
                  eq(table.channel_install.organization_id, actor.organizationId),
                  eq(table.channel_install.provider, kind),
                ),
              )
              .limit(1)
            if (!installed.length)
              problem("channel-connect", `Connect ${Channel.titles[kind]} before you add the template.`, kind)
          }
          return { appIds, presets, addApps, grants, dependencies, channels: channels.flat() }
        }),
      )
      if (!existing)
        for (const [slug, hook] of Object.entries(source.webhooks)) {
          const preset = "app" in hook ? live.presets.get(hook.app)?.[hook.preset] : undefined
          const startable =
            "app" in hook
              ? preset !== undefined && (preset.signature.kind === "none" || preset.secret === "ren")
              : hook.signature.kind === "none"
          const started = start.webhooks.has(slug)
          if (started && !startable)
            problem(
              "webhook-secret",
              `Webhook “${slug}” needs its signing secret first. Turn it on after the install.`,
              slug,
            )
          changes.push({
            action: "create",
            kind: "webhook",
            name: slug,
            description: started ? "Live. Events start chats." : "Debug mode. Events do not start chats.",
            startable,
          })
        }
      const used = new Set<string>()
      const channels = yield* Effect.forEach(live.channels, (channel) =>
        Effect.gen(function* () {
          const key = `${channel.installId}/${channel.place}`
          if (used.has(key)) {
            problem("channel-place-repeated", "Choose a different destination for each channel.", channel.slug)
            return []
          }
          used.add(key)
          const provider = providers.get(channel.install.provider)
          if (Option.isNone(provider)) return []
          const place = yield* provider.value
            .place(channel.install.workspace, channel.place)
            .pipe(Effect.catchTag("ChannelProvider.Unavailable", () => Effect.succeed(Option.none())))
          if (Option.isNone(place)) {
            problem(
              "channel-place-unreachable",
              `Ren cannot reach the selected place for “${channel.slug}”.`,
              channel.slug,
            )
            return []
          }
          const fallback = channel.declaration.fallback ?? !place.value.anyoneCanWrite
          const offered = provider.value.triggers
          const modes = channel.triggers.map(
            (rule) => offered.find((trigger) => trigger.id === rule.id)?.title ?? rule.id,
          )
          const routing = modes.length ? `Automatic: ${modes.join(", ")}` : "Only when mentioned"
          const linked = channel.linked
          if (linked) {
            const matches =
              existing &&
              linked.space_id === existing.id &&
              linked.agent_id === null &&
              !channel.declaration.agent &&
              linked.fallback === fallback &&
              (!fallback || linked.fallback_user_id === actor.userId) &&
              InfraVersions.hash(sortTriggers(linked.triggers)) === InfraVersions.hash(sortTriggers(channel.triggers))
            if (!matches) {
              problem(
                "channel-place-bound",
                `“${place.value.name}” already has a different binding. Choose another place or install without channels.`,
                channel.slug,
              )
              return []
            }
            reuse("channel", place.value.name, routing)
          } else plus("channel", place.value.name, routing)
          return [{ ...channel, fallback }]
        }),
      )
      if (!changes.some((change) => change.action === "create"))
        problem("nothing-to-add", "This install has nothing to add.")
      const preview = {
        digest: InfraVersions.hash({
          actor: actor.userId,
          org: actor.organizationId,
          input,
          entry: Schema.encodeSync(Template.Entry)(entry),
          existing: existing?.id,
          dependencies: live.dependencies,
          bindings: channels
            .flat()
            .map((channel) => [channel.installId, channel.place, channel.linked?.id, channel.fallback]),
          changes,
          problems,
        }),
        changes,
        problems,
      }
      return {
        preview,
        resolved,
        installAgents,
        installApps,
        source,
        channels: channels.flat(),
        appIds: live.appIds,
        addApps: live.addApps,
        grants: live.grants,
      }
    })

    return Service.of({
      preview: Effect.fn("TemplateInstaller.preview")(function* (actor, input) {
        return (yield* prepare(actor, input, yield* catalog.get(input.slug))).preview
      }),
      apply: Effect.fn("TemplateInstaller.apply")(function* (actor, approval) {
        const input = Struct.omit(approval, ["digest"])
        const entry = yield* catalog.get(input.slug)
        const plan = yield* prepare(actor, input, entry)
        if (plan.preview.digest !== approval.digest || plan.preview.problems.length) return yield* conflict
        return yield* database.transaction((tx) =>
          Effect.gen(function* () {
            yield* tx.execute(
              sql`select pg_advisory_xact_lock(hashtext('ren-template-install'), hashtext(${actor.organizationId}))`,
            )
            const target = input.destination
            const existing = target.kind === "existing" ? yield* spaces.get(actor, target.spaceId) : undefined
            if (existing && (!existing.canUpdate || !existing.membershipId))
              return yield* new Primitive.Forbidden({ message: "You cannot install templates in this space." })
            if (
              target.kind === "new" &&
              (yield* tx
                .select({ id: table.space.id })
                .from(table.space)
                .where(
                  and(
                    eq(table.space.organization_id, actor.organizationId),
                    eq(table.space.slug, target.slug),
                    isNull(table.space.archived_at),
                  ),
                )).length
            )
              return yield* conflict
            const created: Array<TemplateInstall.Created> = []
            const spaceId =
              target.kind === "existing"
                ? target.spaceId
                : (yield* spaces.create(actor, {
                    name: target.name,
                    slug: target.slug,
                    ...(plan.source.description && { description: plan.source.description }),
                  })).id
            if (target.kind === "new") created.push({ kind: "space", id: spaceId, name: target.name })
            if (target.kind === "new" && plan.grants.size)
              yield* tx
                .insert(table.app_profile_space)
                .values([...plan.grants].map((profileId) => ({ profile_id: profileId, space_id: spaceId })))
            if (target.kind === "new") {
              yield* SettingsRows.write(tx, { space_id: spaceId }, plan.source.settings)
              for (const [path, content] of Object.entries(plan.source.memory))
                yield* memory.write(actor, { spaceId, path, content })
            }
            const spaceSlug = target.kind === "new" ? target.slug : (existing?.slug ?? "")
            const privateSpace = existing?.kind === "private"
            for (const app of plan.addApps) {
              const taken = new Set(
                (yield* tx
                  .select({ slug: table.app_profile.slug })
                  .from(table.app_profile)
                  .where(
                    and(
                      eq(table.app_profile.organization_id, actor.organizationId),
                      eq(table.app_profile.app_id, app.id),
                    ),
                  )).map((row) => row.slug),
              )
              const profileSlug =
                [spaceSlug, ...Array.from({ length: 98 }, (_, index) => `${spaceSlug}-${index + 2}`)].find(
                  (candidate) => !taken.has(candidate),
                ) ?? `${spaceSlug}-${suffix()}`
              const added = yield* appProfiles.create(actor, {
                appId: app.id,
                name: app.name,
                slug: profileSlug,
                kind: privateSpace ? "private" : "shared",
                ...(!privateSpace && { spaceIds: [spaceId] }),
              })
              created.push({ kind: "app-account", id: added.id, name: app.name, source: app.slug })
            }
            for (const item of plan.installApps) {
              const installed = `${item.slug}-${suffix()}`
              const added = yield* apps.create(actor, { ...item.app, slug: installed, ownerSpaceId: spaceId })
              created.push({ kind: "app", id: added.id, name: installed, source: item.slug })
            }
            const agentIds = new Map<string, AgentSchema.ID>()
            const global = (yield* tx
              .select({ id: table.agent.id })
              .from(table.agent)
              .where(
                and(isNull(table.agent.organization_id), eq(table.agent.name, "ren"), isNull(table.agent.archived_at)),
              )
              .limit(1)).at(0)?.id
            for (const item of plan.installAgents) {
              const added = yield* agents.create(actor, {
                ownerSpaceId: spaceId,
                name: item.name,
                isSubagent: item.declaration.isSubagent,
                settings: item.declaration.settings,
                ...(item.declaration.description !== undefined && { description: item.declaration.description }),
              })
              agentIds.set(item.source, added.id)
              created.push({ kind: "agent", id: added.id, name: item.name, source: item.source })
            }
            const resolveAgent = (name: string) => {
              const id = name === "ren" ? global : agentIds.get(name)
              return id
                ? Effect.succeed(id)
                : Effect.fail(new Primitive.Invalid({ message: `Agent “${name}” cannot be resolved.` }))
            }
            const factory = target.kind === "new" ? plan.source.factory : undefined
            if (factory) {
              const entries = yield* Effect.forEach(factory.agents, (node) =>
                Effect.gen(function* () {
                  const agentId = yield* resolveAgent(node.agent)
                  const to = yield* Effect.forEach(node.to ?? [], (edge) =>
                    Effect.gen(function* () {
                      const next = yield* resolveAgent(edge.agent)
                      const otherwise = edge.else ? yield* resolveAgent(edge.else) : undefined
                      return {
                        ...Struct.omit(edge, ["agent", "else"]),
                        agentId: next,
                        ...(otherwise && { else: otherwise }),
                      }
                    }),
                  )
                  return { ...Struct.omit(node, ["agent", "to"]), agentId, to }
                }),
              )
              yield* spaces.update(actor, spaceId, { factory: { maxHandoffs: factory.maxHandoffs, agents: entries } })
              created.push({ kind: "factory", id: spaceId, name: entry.name })
            }
            for (const schedule of plan.resolved.schedules) {
              const d = schedule.declaration
              const id = d.agent ? yield* resolveAgent(d.agent) : undefined
              const added = yield* schedules.create(actor, {
                spaceId,
                slug: schedule.slug,
                name: d.name ?? schedule.slug,
                message: d.message,
                when: { cron: d.cron, timeZone: d.timeZone, ...(d.until && { until: d.until }) },
                ...(id && { agentId: id }),
              })
              if (!input.start?.schedules?.includes(schedule.slug)) yield* schedules.pause(actor, added.id, {})
              created.push({ kind: "schedule", id: added.id, name: schedule.slug, source: schedule.slug })
            }
            if (target.kind === "new")
              for (const [slug, hook] of Object.entries(plan.source.webhooks)) {
                const id = hook.agent ? yield* resolveAgent(hook.agent) : undefined
                if ("app" in hook) {
                  const appId = plan.appIds.get(hook.app)
                  if (!appId) continue
                  const added = yield* webhooks.create(actor, {
                    spaceId,
                    slug,
                    source: { _tag: "preset", appId, preset: hook.preset },
                    ...(id && { agentId: id }),
                  })
                  if (input.start?.webhooks?.includes(slug)) yield* webhooks.update(actor, added.id, { mode: "live" })
                  created.push({ kind: "webhook", id: added.id, name: slug, source: slug })
                } else {
                  const added = yield* webhooks.create(actor, {
                    spaceId,
                    slug,
                    source: {
                      _tag: "custom",
                      name: hook.name ?? slug,
                      message: hook.message,
                      parser: Struct.pick(hook, [
                        "signature",
                        "handshake",
                        "signedHandshake",
                        "filter",
                        "eventId",
                        "threadKey",
                        "title",
                      ]),
                    },
                    ...(id && { agentId: id }),
                  })
                  if (input.start?.webhooks?.includes(slug)) yield* webhooks.update(actor, added.id, { mode: "live" })
                  created.push({ kind: "webhook", id: added.id, name: slug, source: slug })
                }
              }
            for (const channel of plan.channels) {
              const id = channel.declaration.agent ? yield* resolveAgent(channel.declaration.agent) : undefined
              const linked = yield* mappings.additive(actor, {
                installId: channel.installId,
                place: channel.place,
                spaceId,
                triggers: channel.triggers,
                fallback: channel.fallback,
                ...(id && { agentId: id }),
              })
              created.push({ kind: "channel", id: linked.id, name: channel.place, source: channel.slug })
            }
            for (const item of plan.resolved.onboarding) {
              const added = yield* tasks.create(actor, {
                spaceId,
                title: item.task.title,
                description: item.task.description,
                agentId: yield* resolveAgent(item.task.agent),
              })
              created.push({
                kind: "task",
                id: added.id,
                name: `${added.identifier} ${added.title}`,
                source: item.slug,
              })
            }
            return { spaceId, created }
          }),
        )
      }),
    })
  }),
)
