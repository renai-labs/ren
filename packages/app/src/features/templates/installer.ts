export * as TemplateInstaller from "./installer.js"

import type { ChannelInstallInfo } from "@ren/client"
import { Primitive } from "@ren/schema/primitive"
import type { Template } from "@ren/schema/template"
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
  readonly bindings?: Record<string, Bound>
  readonly chatOnly?: boolean
  readonly start?: { readonly schedules?: string[]; readonly webhooks?: string[] }
}

export type PreviewOutput = {
  readonly digest: string
  readonly changes: ReadonlyArray<{
    readonly action: "create" | "reuse" | "skip"
    readonly kind: string
    readonly name: string
    readonly description?: string
    readonly startable?: boolean
  }>
  readonly problems: ReadonlyArray<string>
}

export type Entry = Template.Entry

export type Draft = {
  readonly destination: "existing" | "new"
  readonly spaceId: string
  readonly newName: string
  readonly newSlug: string
  readonly bindings: Readonly<Record<string, Binding>>
  readonly schedules: ReadonlySet<string>
  readonly webhooks: ReadonlySet<string>
}

export const initialDraft = (entry: Entry, personalSpaceId: string | undefined): Draft => ({
  destination: personalSpaceId ? "existing" : "new",
  spaceId: personalSpaceId ?? "",
  newName: entry.name,
  newSlug: slugOf(entry.name),
  bindings: {},
  schedules: new Set(),
  webhooks: new Set(),
})

export const channelsOf = (entry: Entry) => Object.entries(entry.fragment.channels)

export const boundOf = (draft: Draft, slug: string) => (draft.bindings[slug]?.places.length ?? 0) > 0

const boundTo = (binding: Binding | undefined): Bound | undefined => {
  const first = binding?.places.at(0)
  return binding && first !== undefined
    ? { installId: binding.installId, places: [first, ...binding.places.slice(1)] }
    : undefined
}

export const payloadOf = (entry: Entry, draft: Draft): PreviewInput => {
  const bindings = Object.fromEntries(
    channelsOf(entry).flatMap(([slug]) => {
      const bound = boundTo(draft.bindings[slug])
      return bound ? ([[slug, bound]] as const) : []
    }),
  )
  const fresh = draft.destination === "new"
  const schedules = fresh ? Object.keys(entry.fragment.schedules).filter((slug) => draft.schedules.has(slug)) : []
  const webhooks = fresh ? Object.keys(entry.fragment.webhooks).filter((slug) => draft.webhooks.has(slug)) : []
  return {
    slug: entry.slug,
    destination: fresh
      ? { kind: "new", name: draft.newName.trim(), slug: draft.newSlug.trim() }
      : { kind: "existing", spaceId: draft.spaceId },
    ...(Object.keys(bindings).length > 0 && { bindings }),
    ...(channelsOf(entry).length > 0 && Object.keys(bindings).length === 0 && { chatOnly: true }),
    ...((schedules.length > 0 || webhooks.length > 0) && {
      start: {
        ...(schedules.length > 0 && { schedules }),
        ...(webhooks.length > 0 && { webhooks }),
      },
    }),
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

export const nameErrorOf = (draft: Draft) => {
  const name = draft.newName.trim()
  return draft.destination === "new" && (!name || name.length > 256 || !draft.newSlug)
}

export const linkingOf = (entry: Entry, draft: Draft) => channelsOf(entry).some(([slug]) => boundOf(draft, slug))

const missingBindingOf = (entry: Entry, draft: Draft) =>
  linkingOf(entry, draft) && channelsOf(entry).some(([slug]) => !boundOf(draft, slug))

export const invalidOf = (entry: Entry, draft: Draft) =>
  (draft.destination === "existing" && !draft.spaceId) || nameErrorOf(draft) || missingBindingOf(entry, draft)

export const requiredAppsOf = (entry: Entry, draft: Draft) => [
  ...new Set([
    ...(entry.fragment.uses.apps ?? []),
    ...(draft.destination === "new"
      ? Object.values(entry.fragment.webhooks).flatMap((hook) => ("app" in hook ? [hook.app] : []))
      : []),
  ]),
]

export const appProblemOf = (slug: string, problems: ReadonlyArray<string>) => {
  if (problems.includes(`Registry app “${slug}” is not listed.`)) return "unlisted"
  if (problems.includes(`Registry app “${slug}” needs a connected account.`)) return "connect"
  return
}

export const connectProblemOf = (problem: string) =>
  /^Registry app “.+” needs a connected account\.$|^Connect \S+ before you add the template\.$/u.test(problem)

export const spaceProblemOf = (draft: Draft, problems: ReadonlyArray<string>) =>
  draft.destination === "new" ? problems.find((problem) => problem.startsWith("Space slug ")) : undefined

export const onboardingMessageOf = (
  entry: Entry,
  appUrl: string,
  tasks: ReadonlyArray<{ readonly id: string; readonly name: string }>,
  link: string | undefined,
) =>
  [
    ...(link ? [`First, help me link a ${link} for the ${entry.name} template.`] : []),
    ...(link && tasks.length ? [""] : []),
    ...(tasks.length
      ? [
          `Onboard me to the ${entry.name} template with these tasks:`,
          "",
          ...tasks.map((task) => `- [${task.name.replaceAll(/[[\]\\]/gu, "\\$&")}](${appUrl}/tasks/${task.id})`),
        ]
      : []),
  ].join("\n")

export const firstMessageOf = (entry: Entry, plan: PreviewOutput) => {
  const places = plan.changes.filter((change) => change.kind === "channel" && change.action !== "skip")
  return places.length
    ? `Set up ${entry.name} for ${places.map((change) => change.name).join(", ")}.`
    : `Set up ${entry.name}.`
}
