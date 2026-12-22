export * as Channels from "./channels.js"

import type { ChannelMappingInfo, ChannelProvider } from "@ren/client"
import { Channel } from "@ren/schema/channel"
import { useSuspenseQuery } from "@tanstack/react-query"
import { Record } from "effect"
import { GitHubMark, LinearMark, SlackMark } from "../icons/brands.js"
import { Pages } from "./pages.js"
import type { Runtime } from "./runtime.js"

export type Provider = ChannelProvider

type Display = [mark: typeof GitHubMark, section: string, noun: string, prefix?: string]
const providers: Record<Provider, Display> = {
  github: [GitHubMark, "Git providers", "repo"],
  slack: [SlackMark, "Communication", "channel", "#"],
  linear: [LinearMark, "Task management", "project"],
}

export const byId = Record.map(providers, ([Mark, section, noun, prefix = ""], id) => {
  return { id, Mark, title: Channel.titles[id], section, noun, plural: `${noun}s`, prefix }
})

export type Info = (typeof byId)[Provider]

export const installsOptions = (api: Runtime.Context["api"]) =>
  api["channel-install"].list.queryOptions({ page: 1, pageSize: 50 })

export function useCatalog(api: Runtime.Context["api"]) {
  const installs = Object.groupBy(useSuspenseQuery(installsOptions(api)).data.items, (item) => item.provider)
  const options = api["channel-connect"]["channel-provider"].list.queryOptions()
  const offered = Object.groupBy(useSuspenseQuery(options).data.items, (item) => item.id)
  return Record.map(byId, (provider, id) => ({
    ...provider,
    install: installs[id]?.[0],
    offered: offered[id]?.[0],
  }))
}

type Client = Runtime.Context["client"]

export const mappingsOptions = (client: Client, scope: { installId: string } | { spaceId: string }) =>
  Pages.all(
    "installId" in scope ? ["channel-mapping", "all", scope.installId] : ["channel-mapping", "space", scope.spaceId],
    client["channel-mapping"].list,
    scope,
  )

export const placesOptions = (client: Client, installId: string) =>
  Pages.all(["channel-connect", "all-places", installId], client["channel-connect"]["channel-place"].list, {
    installId,
  })

export const spacesOptions = (client: Client) => Pages.all(["space", "channel-picker"], client.space.list, {})

export const label = (provider: Provider, name: string) => `${byId[provider].prefix}${name}`

export const settingsOf = (mapping: ChannelMappingInfo) => ({
  installId: mapping.installId,
  place: mapping.place,
  spaceId: mapping.space.id,
  ...(mapping.agent && { agentId: mapping.agent.id }),
  fallback: mapping.fallback,
  ...(mapping.fallbackUser && { fallbackUserId: mapping.fallbackUser.id }),
  triggers: mapping.triggers,
})
