import { useEffect, useState } from "react"
import { ChatReact } from "@ren/chat/react"
import type { Session } from "@ren/schema/session"
import { toast } from "@ren/ui/sonner"
import { AsyncResult } from "effect/reactivity"
import { Debounce } from "@ren/client/react"
import { ancestorsOf } from "@ren/ui/file-tree"
import { useRefreshOn } from "./use-refresh-on.js"

const searchDelay = 200

const gitFolder = /(?:^|\/)\.git(?:\/|$)/u

const dependencyFolder = /(?:^|\/)node_modules\/$/u

const aheadLimit = 50

const listedOf = (result: ReturnType<typeof ChatReact.useFolder>["result"] | undefined) =>
  result && AsyncResult.isSuccess(result) ? result.value.entries : []

export const relativePath = (base: string, path?: string) =>
  path?.startsWith(base) && path !== base && !gitFolder.test(path) ? path.slice(base.length) : undefined

export const projectView = (root: Session.ID, projects: Navigation["projects"]) => {
  const handRoot = !projects.current && projects.list.some((each) => !each.path)
  return { root, path: handRoot ? "." : projects.current }
}

export type Expansion = {
  expanded: readonly string[]
  setExpanded: (change: (previous: readonly string[]) => readonly string[]) => void
}

export const expand = (expansion: Expansion, folders: readonly string[]) =>
  expansion.setExpanded((previous) => {
    const missing = folders.filter((folder) => !previous.includes(folder))
    return missing.length ? [...previous, ...missing] : previous
  })

type Navigation = {
  root: Session.ID
  expansion: Expansion
  projects: { current: string; list: readonly { path: string }[]; refresh: () => void; reveal: (path: string) => void }
}

export function useWorkspaceFiles({ root, projects, expansion }: Navigation, edited: readonly string[]) {
  const base = projects.current
  const expanded = expansion.expanded
  const [query, setQuery] = useState("")
  const opened = base && !expanded.includes(base) ? [base, ...expanded] : expanded
  const { results, refresh } = ChatReact.useFolders(root, opened)
  const folders = [...results.keys()].filter((path) => path.startsWith(base))
  const ahead = folders.flatMap((folder) => {
    const paths: string[] = []
    for (const { type, path } of listedOf(results.get(folder))) {
      if (type !== "directory" || results.has(path) || gitFolder.test(path) || dependencyFolder.test(path)) continue
      paths.push(path)
      if (paths.length === aheadLimit) break
    }
    return paths
  })
  const prefetched = ChatReact.useFolders(root, ahead)
  const found = ChatReact.useFiles({ root, query: Debounce.useValue(query, searchDelay), type: "file" })
  const diff = ChatReact.useVcsDiff({ ...projectView(root, projects), mode: "working" })
  const prefetchFile = ChatReact.usePrefetchFile(root)
  const listed = new Set<string>()
  const add = (file: string, options?: { ancestors: boolean }) => {
    const path = relativePath(base, file)
    if (!path) return
    if (options?.ancestors) for (const folder of ancestorsOf(path)) listed.add(folder)
    listed.add(path)
  }
  for (const folder of [...folders, ...ahead]) {
    for (const entry of listedOf(results.get(folder) ?? prefetched.results.get(folder))) add(entry.path)
  }
  if (query && AsyncResult.isSuccess(found)) {
    for (const entry of found.value) if (entry.type === "file") add(entry.path, { ancestors: true })
  }
  const gitStatus = AsyncResult.isSuccess(diff.result)
    ? diff.result.value.map((file) => ({ path: file.file, status: file.status }))
    : []
  const failures = [...results]
    .flatMap(([path, result]) => (path && AsyncResult.isFailure(result) ? [path] : []))
    .join("\n")
  useEffect(() => {
    for (const path of failures.split("\n").filter(Boolean))
      toast.error("Could not list the files", {
        id: path,
        description: path,
        action: { label: "Retry", onClick: () => refresh(path) },
      })
  }, [failures, refresh])
  useRefreshOn(edited.length, () => {
    for (const path of new Set(edited.flatMap((file) => ["", ...ancestorsOf(file)]))) refresh(path)
  })
  useRefreshOn(listedOf(results.get("")).filter((entry) => entry.type === "directory").length, projects.refresh)
  return {
    base,
    root: results.get(base),
    paths: [...listed],
    opened: expanded.flatMap((path) => relativePath(base, path) ?? []),
    gitStatus,
    setQuery,
    prefetch: (path: string) => prefetchFile(base + path),
    expand: (path: string) => expand(expansion, [base + path]),
    collapse: (path: string) => expansion.setExpanded((previous) => previous.filter((each) => each !== base + path)),
    reveal: projects.reveal,
    refreshFolder: (path: string) => refresh(base + path),
    refresh: () => {
      for (const path of results.keys()) refresh(path)
      diff.refresh()
      projects.refresh()
    },
  }
}
