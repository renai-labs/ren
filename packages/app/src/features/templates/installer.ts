export * as TemplateInstaller from "./installer.js"

import type { ChannelInstallInfo } from "@ren/client"
import { Primitive } from "@ren/schema/primitive"
import type { Template } from "@ren/schema/template"
import { Slug } from "@ren/util/slug"
import type { Channels } from "../../lib/channels.js"

export type Binding = { readonly installId: string; readonly places: ReadonlyArray<string> }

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

export const channelsOf = (entry: Entry) => Object.entries(entry.fragment.channels)

export const boundOf = (draft: Draft, slug: string) => (draft.bindings[slug]?.places.length ?? 0) > 0

export const linkingOf = (entry: Entry, draft: Draft) => channelsOf(entry).some(([slug]) => boundOf(draft, slug))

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

export const requiredAppsOf = (entry: Entry, draft: Draft) => [
  ...new Set([
    ...(entry.fragment.uses.apps ?? []),
    ...(draft.destination === "new"
      ? Object.values(entry.fragment.webhooks).flatMap((hook) => ("app" in hook ? [hook.app] : []))
      : []),
  ]),
]
