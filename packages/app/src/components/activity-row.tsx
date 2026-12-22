import { createContext, use, type ReactNode } from "react"
import { TimelineText } from "@ren/chat"
import { cn } from "cn"
import { useNow } from "../lib/use-now.js"

const Clock = createContext(0)

export function ActivityClock(props: { children: ReactNode }) {
  return <Clock value={useNow(1000)}>{props.children}</Clock>
}

export function Elapsed(props: { started: number; completed?: number | undefined; className?: string | undefined }) {
  const now = props.completed ?? use(Clock)
  return (
    <span className={cn("text-xs text-muted-foreground tabular-nums", props.className)}>
      {TimelineText.elapsed(now - props.started)}
    </span>
  )
}
