import { SessionTitle } from "@ren/chat"
import { ChatQueries } from "../lib/chat-queries.js"
import { chatLink } from "../lib/navigation.js"
import { RelativeTime } from "@ren/util/relative-time"
import type { ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { ChatMention, ChatMentionRaw } from "@ren/ui/chat-mention"
import { RouterContext } from "../lib/router-context.js"

export function ChatChip(props: {
  id: string
  child?: string | undefined
  href?: string | undefined
  label: ReactNode
}) {
  const context = RouterContext.useRouterContext()
  const navigate = useNavigate()
  const chat = useQuery({ ...ChatQueries.useSession(props.id), retry: false })
  const child = { enabled: props.child !== undefined, retry: false }
  const subagent = RouterContext.useRead((api) => api.session.get, { idOrSlug: props.child ?? "" }, child)
  if (chat.isError)
    return <ChatMentionRaw href={props.href} label={props.label} note="Chat not found or not shared with you" />
  const info = chat.data
  return (
    <ChatMention
      href={`${context.platform.appUrl}/sessions/${props.id}${props.child ? `?child=${props.child}` : ""}`}
      title={info ? SessionTitle.display(info.title) : props.label}
      childTitle={subagent.data ? SessionTitle.display(subagent.data.title, "Subagent") : undefined}
      archived={info !== undefined && info.archivedAt !== null}
      details={
        info ? (
          <>
            <span>{info.status === "busy" ? "Working" : "Idle"}</span>
            <span>Updated {RelativeTime.format(info.updatedAt)}</span>
            {info.archivedAt === null ? null : <span>Archived</span>}
          </>
        ) : undefined
      }
      onOpen={() => void navigate({ ...chatLink(props.id), search: props.child ? { child: props.child } : {} })}
    />
  )
}
