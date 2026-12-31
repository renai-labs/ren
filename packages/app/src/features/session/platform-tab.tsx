import { use, type ReactNode } from "react"
import type { PreviewRequests } from "@ren/chat"
import { PreviewPlatform } from "@ren/schema/preview-platform"
import { IconDeviceMobile, IconTool, IconWorld } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Spinner } from "@ren/ui/spinner"
import { ComputerName } from "./computer-name.js"
import { PreviewNotice } from "./preview-notice.js"

export function PlatformIcon(props: { platform: PreviewPlatform.Name | undefined }) {
  return props.platform === "web" ? <IconWorld /> : <IconDeviceMobile />
}

interface Words {
  readonly state: string
  readonly title: string
  readonly detail: string
}

const wordsOf = (question: PreviewRequests.Question, computer: string): Words => {
  const label = PreviewPlatform.labels[question.platform]
  switch (question.ask) {
    case "install":
      return {
        state: "Setup required",
        title: "Answer in chat to continue",
        detail: `Ren asked to install ${label} tools on ${computer}.`,
      }
    case "manual":
      return {
        state: "Waiting for you",
        title: `Finish the steps for ${label} to continue`,
        detail: "The steps are in chat. Everything else keeps working.",
      }
    case "device":
      return {
        state: "Needs a device",
        title: "Choose a device in chat",
        detail: `This chat stays on ${computer} until you confirm a move.`,
      }
  }
}

function Frame(props: { mark: ReactNode; state: string; place: string | undefined; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 px-3 text-xs text-muted-foreground">
        <output className="flex shrink-0 items-center gap-1.5 [&_svg]:size-3">
          {props.mark}
          {props.state}
        </output>
        <span className="ml-auto truncate">{props.place}</span>
      </div>
      <div className="min-h-0 flex-1">{props.children}</div>
    </div>
  )
}

// oxlint-disable-next-line ren/no-comments -- The preview of the platform takes the place of this tab when it goes live.
export function PlatformTab(props: {
  platform: PreviewPlatform.Name
  request: PreviewRequests.Open | undefined
  running: boolean
  onShowInChat: (request: PreviewRequests.Open | undefined) => void
}) {
  const { platform, request } = props
  const computer = use(ComputerName)
  const label = PreviewPlatform.labels[platform]
  const icon = <PlatformIcon platform={platform} />
  const showInChat = (
    <Button size="sm" variant="secondary" onClick={() => props.onShowInChat(request)}>
      Show in chat
    </Button>
  )
  if (request) {
    const words = wordsOf(request.question, computer ?? "this device")
    return (
      <Frame
        mark={<IconTool aria-hidden className="text-chart-3" />}
        state={words.state}
        place={request.question.ask === "device" ? undefined : computer}
      >
        <PreviewNotice icon={icon} title={words.title} detail={words.detail}>
          {showInChat}
        </PreviewNotice>
      </Frame>
    )
  }
  if (props.running)
    return (
      <Frame mark={<Spinner />} state="Working" place={computer}>
        <PreviewNotice
          icon={icon}
          title={`Ren is preparing ${label}`}
          detail="The app opens here when it runs. Ren asks in chat if it needs you."
        />
      </Frame>
    )
  return (
    <Frame mark={null} state="Not running" place={computer}>
      <PreviewNotice icon={icon} title={`No app on ${label} yet`} detail="Ren’s last message in chat says why.">
        {showInChat}
      </PreviewNotice>
    </Frame>
  )
}
