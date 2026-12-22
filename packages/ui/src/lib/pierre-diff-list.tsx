import { useEffect, useRef, type ReactNode } from "react"
import { parseDiffFromFile, processFile, type CodeViewDiffItem, type FileDiffMetadata } from "@pierre/diffs"
import { CodeView, type CodeViewHandle } from "@pierre/diffs/react"
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react"
import { cn } from "cn"
import css from "./pierre-diff-list.css?raw"
import { Viewport } from "./file-view.js"
import { contents, diffOptions, type DiffSettings, type Source } from "./pierre-diff.js"

export interface DiffListFile {
  readonly id: string
  readonly path: string
  readonly source: Source
  readonly key: string
  readonly additions: number
  readonly deletions: number
  readonly status: "added" | "deleted" | "modified"
}

// oxlint-disable-next-line ren/no-comments -- The header and separator heights match pierre-diff-list.css: the virtualizer places rows from them.
const metrics = { diffHeaderHeight: 36, hunkSeparatorHeight: 28, spacing: 0, paddingTop: 0, paddingBottom: 8 }

const layout = { paddingTop: 0, paddingBottom: 0, gap: 0 }

const parsed = new Map<string, { fileDiff: FileDiffMetadata; version: number }>()

const types = { added: "new", deleted: "deleted", modified: "change" } as const

const fileDiffOf = (file: DiffListFile) => {
  const cached = parsed.get(file.key)
  if (cached) return cached
  const source = file.source
  const empty = { name: file.path, contents: "" }
  const pair =
    source.kind === "contents" && (source.before || source.after)
      ? contents(file.path, source, file.key)
      : { oldFile: empty, newFile: empty }
  const patch = source.kind === "patch" && source.patch
  const found = patch ? processFile(patch, { cacheKey: file.key, isGitDiff: patch.startsWith("diff --git") }) : null
  const diff = found ?? parseDiffFromFile(pair.oldFile, pair.newFile)
  const fileDiff = { ...diff, name: file.path, type: types[file.status] }
  let version = 0
  for (const char of file.key) version = (Math.imul(31, version) + (char.codePointAt(0) ?? 0)) | 0
  const made = { fileDiff, version }
  parsed.set(file.key, made)
  if (parsed.size > 400) parsed.delete(parsed.keys().next().value ?? file.key)
  return made
}

export function PierreDiffList(
  props: DiffSettings & {
    files: ReadonlyArray<DiffListFile>
    collapsed: ReadonlySet<string>
    onToggle: (id: string) => void
    wrap: boolean
    reveal: { readonly id: string } | undefined
    action?: ((path: string) => ReactNode) | undefined
    className?: string | undefined
  },
) {
  const viewer = useRef<CodeViewHandle<undefined, undefined>>(null)
  const reveal = props.reveal
  useEffect(() => {
    if (reveal) viewer.current?.scrollTo({ type: "item", id: reveal.id, align: "start" })
  }, [reveal])
  const items = props.files.map((file): CodeViewDiffItem => {
    const collapsed = props.collapsed.has(file.id)
    const entry = fileDiffOf(file)
    const version = entry.version * 2 + Number(collapsed)
    return { id: file.id, type: "diff", fileDiff: entry.fileDiff, collapsed, version }
  })
  const byId = new Map(props.files.map((file) => [file.id, file]))
  return (
    <Viewport>
      <CodeView
        ref={viewer}
        items={items}
        className={cn(props.className)}
        options={{
          ...diffOptions(props, css),
          stickyHeaders: true,
          itemMetrics: metrics,
          layout,
        }}
        // ast-grep-ignore: no-render-props -- CodeView hands back the file whose header it draws
        renderHeaderPrefix={(item) => (
          <button
            type="button"
            aria-label={item.collapsed ? `Expand ${item.id}` : `Collapse ${item.id}`}
            aria-expanded={!item.collapsed}
            onClick={() => props.onToggle(item.id)}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {item.collapsed ? <IconChevronRight className="size-4" /> : <IconChevronDown className="size-4" />}
          </button>
        )}
        // ast-grep-ignore: no-render-props -- CodeView hands back the file whose header it draws
        renderHeaderFilenameSuffix={(item) => (
          <>
            {item.type === "diff" && item.fileDiff.hunks.length === 0 ? (
              <span className="text-muted-foreground">No text changes</span>
            ) : null}
            {props.action?.(byId.get(item.id)?.path ?? item.id)}
          </>
        )}
        // ast-grep-ignore: no-render-props -- CodeView hands back the file whose header it draws
        renderHeaderMetadata={(item) => (
          <span className="flex items-center gap-2 text-xs tabular-nums">
            <span className="text-chart-2">+{byId.get(item.id)?.additions ?? 0}</span>
            <span className="text-chart-4">−{byId.get(item.id)?.deletions ?? 0}</span>
          </span>
        )}
      />
    </Viewport>
  )
}
