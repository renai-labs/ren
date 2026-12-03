import { ChatReact } from "@ren/chat/react"
import type { SessionInfo } from "@ren/client"
import { useSuspenseQuery } from "@tanstack/react-query"
import { cn } from "cn"
import { RouterContext } from "../../lib/router-context.js"
import { pickerPageSize } from "../../lib/pagination.js"
import { ChatAttention } from "./chat-attention.js"
import { InboxPanes } from "./inbox-panes.js"
import { useSpace } from "./use-space.js"

export function ChatState(props: { chat: SessionInfo }) {
  const attention = ChatReact.useAttention(props.chat.id, { busy: props.chat.status === "busy" })
  const state = ChatAttention.labels[attention]
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <state.icon className={cn("size-3.5", state.className)} />
      {state.label}
    </span>
  )
}

export function SpaceInbox(props: {
  mine: boolean
  onMineChange: (mine: boolean) => void
  session: string | undefined
  onSessionChange: (session: string | undefined, options: { replace: boolean }) => void
}) {
  const { api } = RouterContext.useRouterContext()
  const space = useSpace()

  const agents = useSuspenseQuery(api.agent.list.queryOptions({ spaceId: space.id, page: 1, pageSize: pickerPageSize }))
    .data.items
  const agentName = (agentId: string | null) =>
    agentId === null ? "Ren" : (agents.find((agent) => agent.id === agentId)?.name ?? "Archived agent")
  return (
    <InboxPanes
      {...props}
      agentName={agentName}
      agentIcon={(agentId) => agents.find((agent) => agent.id === agentId)?.icon}
    />
  )
}
