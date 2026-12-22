import { Seed, SpaceApps } from "@ren/client/react"
import { mentionedSlugs } from "@ren/ui/app-mention"
import { Apps, type AppRegistryInfo } from "@ren/client"
import { useState } from "react"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { Pages } from "./pages.js"
import { categoryLabel, type CatalogApp } from "./apps.js"
import { useSpaces } from "./use-spaces.js"
import { RouterContext } from "./router-context.js"
import { plural } from "./format.js"

export const useApps = (idsOrSlugs: ReadonlyArray<string>) =>
  SpaceApps.useApps(RouterContext.useRouterContext().api, idsOrSlugs)

export function useAppList(input: Parameters<typeof Pages.apps>[1], size?: number) {
  const list = useInfiniteQuery(Pages.apps(RouterContext.useRouterContext().client, input, size))
  return {
    list,
    apps: list.data?.pages.flatMap((page) => page.items).map(Apps.fromApp) ?? [],
    total: list.data?.pages.at(0)?.total ?? 0,
    pending: list.isPending,
  }
}

export function useAppFacts(app: CatalogApp) {
  const spaceName = useSpaces().spaceName
  const tools = Object.values(app.listing?.toolCounts ?? {}).reduce((total, count) => total + count, 0)
  const skills = Object.keys(app.skills ?? {}).length
  return {
    source: app.source === "registry" ? "Ren registry" : `Made in ${spaceName(app.ownerSpaceId ?? "")}`,
    categories: [...new Set(Object.values(app.listing?.categories ?? {}).flat())].map(categoryLabel),
    tools: tools > 0 ? plural(tools, "tool") : undefined,
    skills: skills > 0 ? plural(skills, "skill") : undefined,
  }
}

export function useOwnerSpace(spaces: ReturnType<typeof useSpaces>["joined"], initial?: () => string | undefined) {
  const [id, setId] = useState(() => initial?.() || spaces.at(0)?.id || "")
  const name = spaces.find((space) => space.id === id)?.name
  const items = spaces.map(({ id, name }) => ({ value: id, label: name }))
  const select = { items, value: id || null, placeholder: "Choose a space" }
  const clashes = (value: string, owner = name) => owner?.trim().toLowerCase() === value.trim().toLowerCase()
  return { id, name, select, change: setId, clashes }
}

export function useApp(input: string | undefined) {
  const { api, queryClient } = RouterContext.useRouterContext()
  const idOrSlug = input ?? ""
  const enabled = input !== undefined
  const query = useQuery({ ...RouterContext.useDetail((api) => api.app, idOrSlug), enabled })
  const registryKey = api["app-registry"].list.queryKey().slice(0, 1)
  const registry = Seed.fromList<AppRegistryInfo>(queryClient, [registryKey], idOrSlug)
  const listed = idOrSlug && query.data ? registry.initialData() : undefined
  return {
    registry,
    app: query.data ? { ...Apps.fromApp(query.data), listing: listed?.listing ?? null } : undefined,
    pending: enabled && query.isPending,
    refetch: query.refetch,
  }
}

export function useMentionedApps(text: string) {
  const slugs = mentionedSlugs(text)
  const apps = useApps(slugs)
  return slugs.flatMap((slug) => apps.of(slug) ?? [])
}
