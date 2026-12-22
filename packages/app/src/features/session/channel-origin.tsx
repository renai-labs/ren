import type { SessionMessage } from "@ren/schema/session/message"
import type { ReactNode } from "react"
import { Channel } from "@ren/schema/channel"
import { Link } from "@ren/ui/link"
import { Marker, MarkerContent, MarkerIcon } from "@ren/ui/marker"
import { ChannelMark } from "../../components/channel-mark.js"

type Origin = NonNullable<SessionMessage.User["channel"]>

function senderOf(origin: Origin) {
  if (!origin.handle) return origin.sender
  return origin.handle === origin.sender ? `@${origin.handle}` : `${origin.sender} (@${origin.handle})`
}

export function Note(props: { children: ReactNode; separator?: boolean; icon?: ReactNode; className?: string }) {
  return (
    <Marker variant={props.separator ? "separator" : "default"} className={props.className}>
      {props.icon ? <MarkerIcon>{props.icon}</MarkerIcon> : null}
      <MarkerContent>{props.children}</MarkerContent>
    </Marker>
  )
}

export function OriginMarker(props: { icon: ReactNode; children: ReactNode }) {
  return <Note className="justify-end text-xs" {...props} />
}

export function ChannelOrigin(props: { origin: Origin }) {
  const origin = props.origin
  const title = Channel.titles[origin.provider]
  const sender = senderOf(origin)
  return (
    <OriginMarker icon={<ChannelMark provider={origin.provider} className="size-4" />}>
      {origin.trigger
        ? `Started on ${title} by “${origin.trigger}” in ${origin.place}, for ${sender}`
        : `Sent from ${title} by ${sender} in ${origin.place}`}
      {origin.threadUrl ? (
        <>
          {" · "}
          <Link href={origin.threadUrl} external appearance="plain">
            Open on {title}
          </Link>
        </>
      ) : null}
    </OriginMarker>
  )
}
