import { use, type ReactNode } from "react"
import { PreviewRequests } from "@ren/chat"
import { PreviewPlatform } from "@ren/schema/preview-platform"
import type { PreviewRequest } from "@ren/schema/preview-request"
import type { Session } from "@ren/schema/session"
import { IconBan, IconCircleDashed, IconDeviceDesktop, IconDownload, IconUserFilled } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@ren/ui/card"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@ren/ui/item"
import { cn } from "cn"
import { formatBytes } from "../../lib/format.js"
import { ComputerName } from "./computer-name.js"
import { useAsk } from "./use-previews.js"

type Question = PreviewRequests.Question
type Ask = ReturnType<typeof useAsk>

const titleOf = (question: Question, computer: string | undefined) => {
  const label = PreviewPlatform.labels[question.platform]
  const place = computer ? ` on ${computer}` : ""
  switch (question.ask) {
    case "install":
      return `Install ${label} tools${place}?`
    case "manual":
      return `Your steps for ${label}${place}`
    case "device":
      return `Where should ${label} run?`
  }
}

const mediaClass =
  "group-has-[[data-slot=item-description]]/item:translate-y-0 group-has-[[data-slot=item-description]]/item:self-center"

function Row(props: { icon: ReactNode; name: string; detail: string; muted?: boolean; children?: ReactNode }) {
  return (
    <Item
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Item renders a div inside the group's list
      role="listitem"
      className="py-2"
    >
      <ItemMedia variant="icon" className={mediaClass}>
        {props.icon}
      </ItemMedia>
      <ItemContent className="min-w-0 basis-40 gap-0">
        <ItemTitle className={cn(props.muted && "text-muted-foreground")}>{props.name}</ItemTitle>
        <ItemDescription className="line-clamp-none text-xs">{props.detail}</ItemDescription>
      </ItemContent>
      <ItemActions className="text-xs text-muted-foreground empty:hidden">{props.children}</ItemActions>
    </Item>
  )
}

function StepIcon(props: { ask: Question["ask"]; step: PreviewRequest.Step }) {
  if (props.step.by === "person") return <IconUserFilled className="text-chart-3" />
  return props.ask === "manual" ? <IconCircleDashed /> : <IconDownload />
}

const noteOf = (step: PreviewRequest.Step) => {
  if (step.sizeBytes) return `About ${formatBytes(step.sizeBytes)}`
  return step.by === "person" ? "Your step" : null
}

function Steps(props: { ask: Question["ask"]; steps: ReadonlyArray<PreviewRequest.Step> }) {
  return (
    <ItemGroup className="gap-0 rounded-lg border *:rounded-none *:not-last:border-b-border">
      {props.steps.map((step) => (
        <Row key={step.name} icon={<StepIcon ask={props.ask} step={step} />} name={step.name} detail={step.detail}>
          {noteOf(step)}
        </Row>
      ))}
    </ItemGroup>
  )
}

function Devices(props: { question: Extract<Question, { ask: "device" }>; open: boolean; ask: Ask }) {
  const { ask, question } = props
  return (
    <ItemGroup className="gap-0">
      {question.devices.map((device) => (
        <Row
          key={device.name}
          icon={<IconDeviceDesktop />}
          name={device.name}
          detail={device.detail}
          muted={!device.isOnline}
        >
          {device.isOnline ? null : (
            <span className="flex items-center gap-1.5">
              <IconBan aria-hidden className="size-3" />
              Offline
            </span>
          )}
          {device.isOnline && props.open ? (
            <Button
              variant="secondary"
              size="sm"
              aria-label={`Review move to ${device.name}`}
              disabled={ask.isBusy}
              onClick={() => ask.ask(PreviewRequests.answers.move(question, device.name))}
            >
              Review move
            </Button>
          ) : null}
        </Row>
      ))}
    </ItemGroup>
  )
}

function Answers(props: { question: Question; computer: string | undefined; ask: Ask }) {
  const { ask, question } = props
  if (question.ask === "device") return null
  const main =
    question.ask === "install"
      ? {
          label: props.computer ? `Install on ${props.computer}` : "Install",
          text: PreviewRequests.answers.install(question),
        }
      : { label: "Check again", text: PreviewRequests.answers.checkAgain(question) }
  const end =
    question.ask === "install"
      ? { label: "Not now", text: PreviewRequests.answers.notNow(question) }
      : { label: "Cancel setup", text: PreviewRequests.answers.cancel(question) }
  const other = { label: "Use another device", text: PreviewRequests.answers.otherDevice(question) }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" className="max-w-full min-w-0" disabled={ask.isBusy} onClick={() => ask.ask(main.text)}>
        <span className="truncate">{main.label}</span>
      </Button>
      {[other, end].map((each) => (
        <Button key={each.label} variant="ghost" size="sm" disabled={ask.isBusy} onClick={() => ask.ask(each.text)}>
          {each.label}
        </Button>
      ))}
    </div>
  )
}

export function PreviewRequestCard(props: { root: Session.ID; request: PreviewRequests.Asked; open: boolean }) {
  const { question } = props.request
  const name = use(ComputerName)
  // oxlint-disable-next-line ren/no-comments -- The chat can be on another device by the time a person reads an old card.
  const computer = props.open ? name : undefined
  const ask = useAsk(props.root)
  const title = titleOf(question, computer)
  const stays = `This chat stays on ${computer ?? "its device"} until you confirm a move.`
  return (
    <Card
      data-preview-request={props.request.id}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Card renders a div
      role="group"
      aria-label={title}
      tabIndex={-1}
      size="sm"
      className="outline-none focus-visible:ring-ring"
    >
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {question.detail ? <CardDescription className="text-xs">{question.detail}</CardDescription> : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {question.ask === "device" ? (
          <Devices question={question} open={props.open} ask={ask} />
        ) : (
          <Steps ask={question.ask} steps={question.steps} />
        )}
        {props.open ? (
          <Answers question={question} computer={computer} ask={ask} />
        ) : (
          <span className="text-xs text-muted-foreground">Answered</span>
        )}
        {props.open && question.ask === "device" ? (
          <span className="text-xs text-muted-foreground">{stays}</span>
        ) : null}
      </CardContent>
    </Card>
  )
}
