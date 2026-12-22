import { cn } from "cn"
import { Apps, type SessionInfo } from "@ren/client"
import type { ReactNode } from "react"
import { useChatAttention } from "../lib/chat.js"

export function ChatDot(props: { chat: SessionInfo; className?: string }) {
  const attention = useChatAttention(props.chat)
  if (attention === "idle") return null
  const asking = attention === "asking"
  const label = asking ? "Needs your input" : "Working"
  return (
    <span
      aria-label={label}
      title={label}
      className={cn("size-2 shrink-0 rounded-full", asking ? "bg-chart-3" : "bg-chart-2", props.className)}
    />
  )
}

export function StatusDot(props: { status: Apps.Status }) {
  const color = Apps.isReady(props.status) ? "bg-chart-2" : "bg-chart-3"
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-full", color)} />
}

export function StatusLine(props: { status: Apps.Status; className?: string; children?: ReactNode }) {
  return (
    <span className={props.className ?? "inline-flex items-center gap-2"}>
      <StatusDot status={props.status} />
      {props.children ?? Apps.statusLabel[props.status]}
    </span>
  )
}
