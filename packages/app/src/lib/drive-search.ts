export * as DriveSearch from "./drive-search.js"

import { Artifacts, DriveQuery } from "@ren/client/react"
import { useParams, useSearch } from "@tanstack/react-router"
import { Routing } from "./routing.js"
import { FolderSearch } from "./folder-search.js"
import { Loader } from "./loader.js"
import type { Runtime } from "./runtime.js"

export type Home = { readonly kind: "org" } | { readonly kind: "space"; readonly spaceId: string }
export type Scope = { home: Home; space: string | undefined }

export type View = "files" | "artifacts"
export const destination = (page: View, home: Home, { space, folder, file }: Search) => {
  const search = page === "files" ? { folder, file } : {}
  if (home.kind === "space")
    return {
      to: page === "files" ? "/spaces/$spaceId/drive" : "/spaces/$spaceId/drive/artifacts",
      params: { spaceId: home.spaceId },
      search,
    } as const
  return { to: page === "files" ? "/drive" : "/drive/artifacts", search: { space, ...search } } as const
}

export const ArtifactsSearch = Routing.search({ space: Routing.text })
export const Search = Routing.search({ ...ArtifactsSearch.fields, ...FolderSearch.Search.fields })
export type Search = typeof Search.Type

export function useScope() {
  const spaceId = useParams({ strict: false, select: (params) => params.spaceId })
  const search = useSearch({ strict: false })
  const home: Home = spaceId ? { kind: "space", spaceId } : { kind: "org" }
  return { home, space: spaceId ?? search.space, folder: search.folder ?? "", file: search.file }
}

export const preload = (context: Runtime.Context, deps: Pick<Search, "space" | "folder">) =>
  Loader.start(context.queryClient.query(context.api.files.list.queryOptions(DriveQuery.listInput(deps))))

export const preloadArtifacts = (context: Runtime.Context, deps: typeof ArtifactsSearch.Type) =>
  Loader.start(context.queryClient.query(Artifacts.allOptions(context.client, deps.space)))
