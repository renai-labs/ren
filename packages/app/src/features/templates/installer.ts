export * as TemplateInstaller from "./installer.js"

import type {
  ChannelInstallInfo,
  TemplateInstallPreview,
  TemplateInstallPreviewInput,
  TemplateInstallReceipt,
} from "@ren/client"
import { Primitive } from "@ren/schema/primitive"
import type { Template } from "@ren/schema/template"
import { Slug } from "@ren/util/slug"
import { Channels } from "../../lib/channels.js"

export type Binding = { readonly installId: string; readonly places: ReadonlyArray<string> }

export type Draft = {
  readonly destination: "existing" | "new"
  readonly spaceId: string
  readonly newName: string
  readonly newSlug: string
  readonly bindings: Readonly<Record<string, Binding>>
  readonly schedules: ReadonlySet<string>
  readonly webhooks: ReadonlySet<string>
}

export const channelsOf = (entry: Template.Entry) => Object.entries(entry.fragment.channels)

export const boundOf = (draft: Draft, slug: string) => (draft.bindings[slug]?.places.length ?? 0) > 0

export const linkingOf = (entry: Template.Entry, draft: Draft) =>
  channelsOf(entry).some(([slug]) => boundOf(draft, slug))

export const installsFor = (installs: ReadonlyArray<ChannelInstallInfo>, provider: Channels.Provider) =>
  installs.filter((install) => install.provider === provider)

export const slugOf = (name: string) => Slug.of(name, Primitive.maximumSlugLength)

export const nameErrorOf = (draft: Draft) => {
  const name = draft.newName.trim()
  if (draft.destination !== "new") return
  if (!name) return "Name the new space: type a name in the list, then choose New space."
  if (name.length > 256) return "Use 256 characters or fewer for the space name."
  if (!draft.newSlug) return "Use at least one letter or number from a to z in the space name."
  return
}

export const requiredAppsOf = (entry: Template.Entry, draft: Draft) => [
  ...new Set([
    ...(entry.fragment.uses.apps ?? []),
    ...(draft.destination === "new"
      ? Object.values(entry.fragment.webhooks).flatMap((hook) => ("app" in hook ? [hook.app] : []))
      : []),
  ]),
]

export const initialDraft = (entry: Template.Entry): Draft => ({
  destination: "existing",
  spaceId: "",
  newName: entry.name,
  newSlug: slugOf(entry.name),
  bindings: {},
  schedules: new Set(),
  webhooks: new Set(),
})

export const withDefaultSpace = (
  draft: Draft,
  personal: { readonly pending: boolean; readonly space: { readonly id: string } | undefined },
): Draft => {
  if (draft.destination !== "existing" || draft.spaceId || personal.pending) return draft
  if (personal.space) return { ...draft, spaceId: personal.space.id }
  return { ...draft, destination: "new" }
}

const bindingsOf = (entry: Template.Entry, draft: Draft) =>
  Object.fromEntries(
    channelsOf(entry).flatMap(([slug]) => {
      const binding = draft.bindings[slug]
      const first = binding?.places.at(0)
      return binding && first
        ? ([[slug, { installId: binding.installId, places: [first, ...binding.places.slice(1)] }]] as const)
        : []
    }),
  )

const startOf = (schedules: ReadonlyArray<string>, webhooks: ReadonlyArray<string>) =>
  schedules.length > 0 || webhooks.length > 0
    ? { start: { ...(schedules.length > 0 && { schedules }), ...(webhooks.length > 0 && { webhooks }) } }
    : {}

export const payloadOf = (entry: Template.Entry, draft: Draft): TemplateInstallPreviewInput => {
  const fresh = draft.destination === "new"
  const bindings = bindingsOf(entry, draft)
  const linked = Object.keys(bindings).length > 0
  const chosen = (slugs: ReadonlyArray<string>, picked: ReadonlySet<string>) =>
    fresh ? slugs.filter((slug) => picked.has(slug)) : []
  return {
    slug: entry.slug,
    destination: fresh
      ? { kind: "new", name: draft.newName.trim(), slug: draft.newSlug.trim() }
      : { kind: "existing", spaceId: draft.spaceId },
    ...(linked && { bindings }),
    ...(channelsOf(entry).length > 0 && !linked && { chatOnly: true }),
    ...startOf(
      chosen(Object.keys(entry.fragment.schedules), draft.schedules),
      chosen(Object.keys(entry.fragment.webhooks), draft.webhooks),
    ),
  }
}

export const invalidOf = (entry: Template.Entry, draft: Draft) =>
  (draft.destination === "existing" && !draft.spaceId) ||
  Boolean(nameErrorOf(draft)) ||
  (linkingOf(entry, draft) && channelsOf(entry).some(([slug]) => !boundOf(draft, slug)))

export const firstAgentOf = (result: TemplateInstallReceipt) => result.created.find((item) => item.kind === "agent")

export const hasFactory = (result: TemplateInstallReceipt) => result.created.some((item) => item.kind === "factory")

export const linkOf = (entry: Template.Entry, draft: Draft) => {
  const channel = Object.values(entry.fragment.channels).at(0)
  if (!channel || linkingOf(entry, draft)) return
  const info = Channels.byId[channel.kind]
  return `${info.title} ${info.noun}`
}

const onboardingText = (
  name: string,
  tasks: ReadonlyArray<TemplateInstallReceipt["created"][number]>,
  options: { readonly link: string | undefined; readonly appUrl: string },
) =>
  [
    ...(options.link ? [`First, help me link a ${options.link} for the ${name} template.`] : []),
    ...(options.link && tasks.length ? [""] : []),
    ...(tasks.length
      ? [
          `Onboard me to the ${name} template with these tasks:`,
          "",
          ...tasks.map(
            (task) => `- [${task.name.replaceAll(/[[\]\\]/gu, "\\$&")}](${options.appUrl}/tasks/${task.id})`,
          ),
        ]
      : []),
  ].join("\n")

// oxlint-disable-next-line ren/no-comments -- One agent goes through every onboarding task in one chat: the first task's agent that can run a chat.
const onboarderOf = (
  entry: Template.Entry,
  result: TemplateInstallReceipt,
  tasks: ReadonlyArray<TemplateInstallReceipt["created"][number]>,
) => {
  const source = tasks
    .flatMap((task) => entry.onboarding[task.source ?? ""]?.agent ?? [])
    .find((name) => !entry.fragment.agents[name]?.isSubagent)
  return result.created.find((item) => item.kind === "agent" && item.source === source)
}

const setupText = (name: string, approved: TemplateInstallPreview) => {
  const places = approved.changes.filter((change) => change.kind === "channel" && change.action !== "skip")
  if (!places.length) return `Set up ${name}.`
  return `Set up ${name} for ${places.map((change) => change.name).join(", ")}.`
}

export const chatOf = (
  entry: Template.Entry,
  result: TemplateInstallReceipt,
  approved: TemplateInstallPreview,
  options: { readonly link: string | undefined; readonly appUrl: string },
) => {
  const tasks = result.created.filter((item) => item.kind === "task")
  const agentId = (tasks.length ? onboarderOf(entry, result, tasks) : firstAgentOf(result))?.id
  if (!tasks.length && !options.link && (hasFactory(result) || !agentId)) return
  const text =
    tasks.length || options.link ? onboardingText(entry.name, tasks, options) : setupText(entry.name, approved)
  return { text, ...(agentId && { agentId }) }
}
