import type { ReactNode } from "react"
import { Badge } from "@ren/ui/badge"

export type StatusTone = "ok" | "warn" | "error" | "neutral"

export function StatusBadge(props: { tone: StatusTone; className?: string; children: ReactNode }) {
  return (
    <Badge variant="secondary" data-tone={props.tone} className={props.className}>
      {props.children}
    </Badge>
  )
}
