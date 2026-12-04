export * as TemplateInstaller from "./installer.js"

import type { ChannelInstallInfo } from "@ren/client"
import { Primitive } from "@ren/schema/primitive"
import { Slug } from "@ren/util/slug"
import { Channels } from "../../lib/channels.js"

type Destination =
  | { readonly kind: "existing"; readonly spaceId: string }
  | { readonly kind: "new"; readonly name: string; readonly slug: string }

export type Binding = { readonly installId: string; readonly places: ReadonlyArray<string> }

type Bound = { readonly installId: string; readonly places: readonly [string, ...string[]] }

export type PreviewInput = {
  readonly slug: string
  readonly destination: Destination
  readonly agents?: string[]
  readonly names?: Record<string, string>
  readonly answers?: Record<string, string>
  readonly bindings?: Record<string, Bound>
  readonly chatOnly?: boolean
}

export type PreviewOutput = {
  readonly digest: string
  readonly changes: ReadonlyArray<{
    readonly action: "create" | "reuse" | "skip"
    readonly kind: string
    readonly name: string
    readonly description?: string
  }>
  readonly problems: ReadonlyArray<string>
}

export type SetupSetting = {
  readonly label: string
  readonly type: "choice" | "timezone"
  readonly target: {
    readonly kind: "schedule.cron" | "channel.triggers" | "schedule.timeZone" | "agent.preference"
    readonly resource: string
  }
  readonly options?: Readonly<
    Record<string, { readonly label: string; readonly value: string | ReadonlyArray<string> }>
  >
  readonly default?: string
}

export type Entry = {
  readonly slug: string
  readonly name: string
  readonly description: string
  readonly publisher: string
  readonly listing: {
    readonly body: string | null
    readonly categories: Readonly<Record<string, ReadonlyArray<string>>>
    readonly examplePrompts: ReadonlyArray<string>
    readonly setup?: Readonly<Record<string, SetupSetting>>
  }
  readonly fragment: {
    readonly agents: Readonly<Record<string, { readonly description?: string | null }>>
    readonly uses: {
      readonly apps?: ReadonlyArray<string>
      readonly agents: ReadonlyArray<string>
    }
    readonly factory?: unknown
    readonly schedules: Readonly<Record<string, { readonly cron?: string; readonly timeZone?: string }>>
    readonly webhooks: Readonly<Record<string, { readonly mode?: string }>>
    readonly channels: Readonly<
      Record<
        string,
        {
          readonly kind: "slack" | "github"
          readonly agent?: string
          readonly purpose?: string
          readonly triggers?: Readonly<Record<string, unknown>>
        }
      >
    >
  }
}

export type Draft = {
  readonly destination: "existing" | "new"
  readonly spaceId: string
  readonly newName: string
  readonly newSlug: string
  readonly agents: ReadonlySet<string>
  readonly names: Readonly<Record<string, string>>
  readonly answers: Readonly<Record<string, string>>
  readonly bindings: Readonly<Record<string, Binding>>
}

const sameSet = (values: ReadonlyArray<string>, expected: ReadonlyArray<string>) =>
  values.length === expected.length && expected.every((value) => values.includes(value))

type Options = ReadonlyArray<readonly [string, { readonly value: string | ReadonlyArray<string> }]>

const pick = (options: Options, match: (value: string | ReadonlyArray<string>) => boolean) =>
  options.find(([, option]) => match(option.value))?.[0] ?? options.at(0)?.[0] ?? ""

const choiceDefault = (entry: Entry, setting: SetupSetting) => {
  const options = Object.entries(setting.options ?? {})
  const resource = setting.target.resource
  if (setting.target.kind === "agent.preference") return setting.default ?? pick(options, () => false)
  if (setting.target.kind === "schedule.cron") {
    const cron = entry.fragment.schedules[resource]?.cron
    return pick(options, (value) => value === cron)
  }
  const declared = Object.keys(entry.fragment.channels[resource]?.triggers ?? {})
  return pick(options, (value) => Array.isArray(value) && sameSet(value, declared))
}

export const defaultAnswer = (entry: Entry, setting: SetupSetting) =>
  setting.type === "timezone"
    ? (entry.fragment.schedules[setting.target.resource]?.timeZone ?? "")
    : choiceDefault(entry, setting)

export const initialDraft = (entry: Entry, spaceId: string | undefined): Draft => {
  const agentNames = Object.keys(entry.fragment.agents)
  const answers = Object.fromEntries(
    Object.entries(entry.listing.setup ?? {}).flatMap(([key, setting]) => {
      const answer = defaultAnswer(entry, setting)
      return answer === "" ? [] : ([[key, answer]] as const)
    }),
  )
  return {
    destination: spaceId ? "existing" : "new",
    spaceId: spaceId ?? "",
    newName: entry.name,
    newSlug: entry.slug,
    agents: new Set(agentNames),
    names: Object.fromEntries(agentNames.map((name) => [name, name] as const)),
    answers,
    bindings: {},
  }
}

export const selectedChannels = (entry: Entry, draft: Draft) =>
  Object.entries(entry.fragment.channels).filter(
    ([, channel]) => draft.destination === "new" || channel.agent === undefined || draft.agents.has(channel.agent),
  )

export const boundOf = (draft: Draft, slug: string) => (draft.bindings[slug]?.places.length ?? 0) > 0

const boundTo = (binding: Binding | undefined): Bound | undefined => {
  const first = binding?.places.at(0)
  return binding && first !== undefined
    ? { installId: binding.installId, places: [first, ...binding.places.slice(1)] }
    : undefined
}

export const selectedSettings = (entry: Entry, draft: Draft) =>
  Object.entries(entry.listing.setup ?? {}).filter(([, setting]) => {
    const target = setting.target
    if (target.kind === "channel.triggers")
      return (
        boundOf(draft, target.resource) && selectedChannels(entry, draft).some(([slug]) => slug === target.resource)
      )
    if (target.kind === "agent.preference") return draft.destination === "new" || draft.agents.has(target.resource)
    return draft.destination === "new"
  })

export const payloadOf = (entry: Entry, draft: Draft): PreviewInput => {
  const agentNames = Object.keys(entry.fragment.agents)
  const selectedAgents = agentNames.filter((name) => draft.agents.has(name))
  const names = Object.fromEntries(
    selectedAgents.flatMap((name) => {
      const value = draft.names[name]?.trim() ?? ""
      return value !== "" && value !== name ? ([[name, value]] as const) : []
    }),
  )
  const bindings = Object.fromEntries(
    selectedChannels(entry, draft).flatMap(([slug]) => {
      const bound = boundTo(draft.bindings[slug])
      return bound ? ([[slug, bound]] as const) : []
    }),
  )
  const answers = Object.fromEntries(
    selectedSettings(entry, draft).flatMap(([key]) => (draft.answers[key] ? [[key, draft.answers[key]]] : [])),
  )
  return {
    slug: entry.slug,
    destination:
      draft.destination === "existing"
        ? { kind: "existing", spaceId: draft.spaceId }
        : { kind: "new", name: draft.newName.trim(), slug: draft.newSlug.trim() },
    ...(draft.destination === "existing" && agentNames.length > 0 && { agents: selectedAgents }),
    ...(Object.keys(names).length > 0 && { names }),
    ...(Object.keys(answers).length > 0 && { answers }),
    ...(Object.keys(bindings).length > 0 && { bindings }),
    ...(selectedChannels(entry, draft).length > 0 && Object.keys(bindings).length === 0 && { chatOnly: true }),
  }
}

export const placeLabel = (
  provider: Channels.Provider,
  place: { readonly name: string; readonly mapping: { readonly space: { readonly name: string } } | null },
) =>
  place.mapping
    ? `${Channels.label(provider, place.name)} · ${place.mapping.space.name}`
    : Channels.label(provider, place.name)

export const installsFor = (installs: ReadonlyArray<ChannelInstallInfo>, provider: Channels.Provider) =>
  installs.filter((install) => install.provider === provider)

export const slugOf = (name: string) => Slug.of(name, Primitive.maximumSlugLength)

export const chosenAgentsOf = (entry: Entry, draft: Draft) => {
  const names = Object.keys(entry.fragment.agents)
  return draft.destination === "new" ? names : names.filter((name) => draft.agents.has(name))
}

export const nameErrorOf = (draft: Draft) => {
  const name = draft.newName.trim()
  return draft.destination === "new" && (!name || name.length > 256 || !draft.newSlug)
}

export const linkingOf = (entry: Entry, draft: Draft) =>
  selectedChannels(entry, draft).some(([slug]) => boundOf(draft, slug))

const missingBindingOf = (entry: Entry, draft: Draft) =>
  linkingOf(entry, draft) && selectedChannels(entry, draft).some(([slug]) => !boundOf(draft, slug))

export const missingAgentsOf = (entry: Entry, draft: Draft) =>
  Object.keys(entry.fragment.agents).length > 0 && chosenAgentsOf(entry, draft).length === 0

export const invalidOf = (entry: Entry, draft: Draft) =>
  (draft.destination === "existing" && !draft.spaceId) ||
  nameErrorOf(draft) ||
  missingBindingOf(entry, draft) ||
  missingAgentsOf(entry, draft)

export const isStraightInstall = (entry: Entry, draft: Draft) =>
  draft.destination === "existing" &&
  !linkingOf(entry, draft) &&
  !entry.fragment.factory &&
  chosenAgentsOf(entry, draft).length === 1 &&
  !entry.fragment.uses.apps?.length

export const addsOneAgent = (plan: PreviewOutput) => {
  const writes = plan.changes.filter((change) => change.action !== "skip")
  return (
    plan.problems.length === 0 && writes.length === 1 && writes[0]?.kind === "agent" && writes[0].action === "create"
  )
}

export const setupMessageOf = (entry: Entry, plan: PreviewOutput) => {
  const places = plan.changes.filter((change) => change.kind === "channel" && change.action !== "skip")
  return places.length
    ? `Set up ${entry.name} for ${places.map((change) => change.name).join(", ")}.`
    : `Set up ${entry.name}.`
}
