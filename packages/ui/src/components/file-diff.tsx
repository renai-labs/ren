import { type ReactNode, lazy, Suspense } from "react"
import { cn } from "cn"
import { FileIcon } from "#components/file-icon"
import type { DiffSettings, Source } from "../lib/pierre-diff.js"

const PierreDiff = lazy(() => import("../lib/pierre-diff.js").then((module) => ({ default: module.PierreDiff })))

const windowLines = 200

const statusLabels = { added: "Added", deleted: "Deleted" } as const

interface Line {
  readonly type: "context" | "addition" | "deletion"
  readonly text: string
}

function PlainLines(props: { lines: ReadonlyArray<Line> }) {
  return (
    <div className="max-h-120 overflow-y-auto overscroll-contain font-mono text-xs leading-5">
      {props.lines.slice(0, 120).map((line, index) => (
        <div
          // oxlint-disable-next-line react/no-array-index-key -- diff lines have no identity besides their place
          key={index}
          className={cn(
            "px-3 break-all whitespace-pre-wrap",
            line.type === "addition" && "bg-chart-2/10",
            line.type === "deletion" && "bg-chart-4/10",
          )}
        >
          {line.text.replace(/\n$/u, "") || " "}
        </div>
      ))}
    </div>
  )
}

function FileDiffView(props: {
  path: string
  status?: "added" | "deleted" | "modified" | undefined
  additions: number
  deletions: number
  source: Source
  lines: ReadonlyArray<Line>
  theme: DiffSettings["theme"]
  title?: ReactNode
  action?: ReactNode
}) {
  const slash = props.path.lastIndexOf("/")
  const name = props.path.slice(slash + 1)
  const folder = slash < 0 ? "" : props.path.slice(0, slash)
  const source = props.source
  const empty = source.kind === "patch" ? !source.patch : source.before === source.after
  return (
    <figure data-slot="file-diff" className="overflow-hidden rounded-lg border bg-background">
      <figcaption className="flex h-9 items-center gap-2 border-b px-3 text-xs">
        <FileIcon name={name} />
        <span className="min-w-0 truncate font-medium">{props.title ?? name}</span>
        {folder ? <span className="min-w-0 truncate text-muted-foreground">{folder}</span> : null}
        {props.status && props.status !== "modified" ? (
          <span className="shrink-0 text-muted-foreground">{statusLabels[props.status]}</span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-2 tabular-nums">
          <span className="text-chart-2">+{props.additions}</span>
          <span className="text-chart-4">−{props.deletions}</span>
        </span>
        {props.action}
      </figcaption>
      {empty ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">No text changes</p>
      ) : (
        <Suspense fallback={<PlainLines lines={props.lines} />}>
          <PierreDiff
            path={props.path}
            source={source}
            theme={props.theme}
            diffStyle="unified"
            windowed={Math.max(props.additions, props.deletions) > windowLines}
          />
        </Suspense>
      )}
    </figure>
  )
}

export { FileDiffView }
