import type { Preview } from "@ren/schema/preview"
import { IconBan, IconCircleX, IconChartLine, IconWorld } from "@tabler/icons-react"
import { Spinner } from "@ren/ui/spinner"
import { cn } from "cn"

const labels: Readonly<Record<Preview.State, string>> = {
  starting: "Starting",
  live: "Live",
  sleeping: "Sleeping",
  reconnecting: "Reconnecting…",
  offline: "Offline",
  failed: "Failed",
  stopped: "Stopped",
}

export function PreviewIcon(props: { kind: Preview.Kind | undefined }) {
  return props.kind === "artifact" ? <IconChartLine /> : <IconWorld />
}

function StateMark(props: { state: Preview.State }) {
  if (props.state === "starting" || props.state === "reconnecting") return <Spinner className="size-3" />
  if (props.state === "offline") return <IconBan aria-hidden className="size-3" />
  if (props.state === "failed") return <IconCircleX aria-hidden className="size-3 text-destructive" />
  return (
    <span
      aria-hidden
      className={cn("size-1.5 rounded-full", props.state === "live" ? "bg-chart-2" : "bg-muted-foreground")}
    />
  )
}

export function PreviewState(props: { state: Preview.State; className?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground", props.className)}>
      <StateMark state={props.state} />
      {labels[props.state]}
    </span>
  )
}
