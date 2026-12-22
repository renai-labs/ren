import type { Activity } from "@ren/chat"
import { useState, type ReactNode } from "react"
import { IconArrowUpRight, IconBrain, IconDeviceDesktop, IconHandStop } from "@tabler/icons-react"
import { cn } from "cn"
import { AppIcon } from "../../components/app-icon.js"
import { useApp } from "../../lib/use-app.js"
import { useSteady } from "../../lib/use-steady.js"
import { toolIcons } from "./tool-icons.js"

export interface LiveLine {
  readonly text: string
  readonly kind: Activity.Line["kind"] | "starting" | "waiting"
  readonly app?: string | undefined
}

const icons = {
  ...toolIcons,
  thinking: IconBrain,
  starting: IconDeviceDesktop,
  waiting: IconHandStop,
}

const iconKey = (line: LiveLine) => `${line.kind}:${line.app ?? ""}`
const keyOf = (line: LiveLine) => `${iconKey(line)}:${line.text}`

function AppMark(props: { app: string; children: ReactNode }) {
  const app = useApp(props.app).app
  return app ? <AppIcon name={app.name} icon={app.icon} className="size-4 rounded-sm" /> : props.children
}

export function LineIcon(props: Pick<LiveLine, "kind" | "app"> & { children?: ReactNode; className?: string }) {
  const Icon = icons[props.kind]
  const fallback = props.children ?? <Icon className={props.className ?? "size-4"} />
  return props.app === undefined ? fallback : <AppMark app={props.app}>{fallback}</AppMark>
}

export function LiveActivity(props: { line: LiveLine; onOpen?: (() => void) | undefined }) {
  const line = useSteady(props.line, { key: keyOf, minMs: 300 })
  const content = (
    <>
      <span
        key={iconKey(line)}
        aria-hidden
        className="flex size-4 shrink-0 animate-in items-center justify-center duration-200 ease-out fade-in-0 motion-reduce:animate-none"
      >
        <LineIcon {...line} />
      </span>
      <span
        key={line.text}
        className="min-w-0 animate-in truncate duration-200 ease-out fade-in-0 slide-in-from-bottom-1 motion-reduce:animate-none"
      >
        <span className={cn(line.kind !== "waiting" && "shimmer motion-reduce:shimmer-none")}>{line.text}</span>
      </span>
    </>
  )
  return (
    <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
      {props.onOpen ? (
        // oxlint-disable-next-line react/forbid-elements -- the whole line opens Progress; a Button would add padding and a fill the line must not have
        <button
          type="button"
          title="Open in Progress"
          className="group/live -mx-2 -my-1 flex min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left transition-[color,background-color,scale] duration-150 ease-out outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.98] motion-reduce:transition-colors motion-reduce:active:scale-100"
          onClick={props.onOpen}
        >
          {content}
          <IconArrowUpRight
            aria-hidden
            className="-ml-0.5 size-3.5 shrink-0 transition-[opacity,translate] duration-150 ease-out group-hover/live:translate-0 group-hover/live:opacity-100 group-focus-visible/live:translate-0 group-focus-visible/live:opacity-100 motion-reduce:transition-opacity pointer-fine:-translate-x-0.5 pointer-fine:translate-y-0.5 pointer-fine:opacity-0"
          />
        </button>
      ) : (
        <span className="flex min-w-0 items-center gap-2">{content}</span>
      )}
    </div>
  )
}

const firstLine = /^[#>*\-\s]*([^#>*\-\s][^\n]*)/u

// oxlint-disable-next-line ren/no-comments -- The newest thing Ren wrote between tool calls, one grey line under the live line. Each line stays at least 400ms, and a new one crossfades over the old. The row keeps its height while the run is on, even before Ren writes anything, so nothing jumps.
export function Narration(props: { text: string | undefined }) {
  const text = useSteady(props.text?.match(firstLine)?.[1]?.trim() ?? "", { key: (value) => value, minMs: 400 })
  const [previous, setPrevious] = useState({ current: text, old: "" })
  if (previous.current !== text) setPrevious({ current: text, old: previous.current })
  return (
    <div aria-live="polite" className="grid min-h-5 min-w-0 pl-6 text-sm/5 text-muted-foreground">
      {previous.old ? (
        <span
          key={`old:${previous.old}`}
          aria-hidden
          className="col-start-1 row-start-1 animate-out truncate duration-200 ease-out fade-out-0 fill-mode-forwards motion-reduce:hidden"
        >
          {previous.old}
        </span>
      ) : null}
      <span
        key={text}
        className="col-start-1 row-start-1 animate-in truncate duration-200 ease-out fade-in-0 motion-reduce:animate-none"
      >
        {text}
      </span>
    </div>
  )
}
