import { useState } from "react"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { Composer, type ChatState, type Mentions } from "@ren/chat"
import type { SessionMessage } from "@ren/schema/session/message"
import { IconChevronDown, IconChevronRight, IconClock, IconPencil, IconSubtask, IconWebhook } from "@tabler/icons-react"
import { PersonAvatar } from "../../components/person-avatar.js"
import { ActionForm, actionButton } from "../../components/action-form.js"
import { Button, IconButton } from "@ren/ui/button"
import { Tip } from "@ren/ui/tooltip"
import { QuoteCards, UserBubble } from "./quote.js"
import { AttachmentGroup } from "@ren/ui/attachment"
import { ClipboardButton, CodeBlock, CodeBlockContent } from "@ren/ui/code-block"
import { InputGroup, InputGroupAddon } from "@ren/ui/input-group"
import { MessageInput } from "./prompt-input.js"
import { Message, MessageAvatar, MessageContent, MessageFooter, MessageHeader } from "@ren/ui/message"
import { DriveFileCards, FileAttachment } from "./attachments.js"
import { Size } from "@ren/ui/size"
import { Markdown } from "../../components/markdown.js"
import { PastedChip } from "./pasted-chip.js"
import { TimeZone } from "../../lib/time-zone.js"
import { reportFailure } from "../../lib/errors.js"
import { Platform } from "../../platform/platform.js"
import { formatInZone, formatShortDate, formatTimeInZone } from "@ren/ui/time"
import { DateTime } from "effect"
import { ChannelOrigin, OriginMarker } from "./channel-origin.js"
import { messageAction, revealOnHover, useDisclosure } from "./message-actions.js"
import { useSpaceMentions } from "./use-mention-sources.js"
import { useMentionedApps } from "../../lib/use-app.js"
import type { Member } from "../../lib/use-members.js"
import { formatRun, localTimeZone } from "../../lib/schedules.js"
import type { ChatTimeline } from "./use-chat.js"

export type Person = Readonly<Pick<Member, "name" | "image">>

const isPasteBlock = (text: string) => text.length >= 2000 || text.split("\n", 20).length >= 20

function splitPasted(text: string, options: { fold: boolean }) {
  if (!isPasteBlock(text)) return { typed: text }
  const separator = text.indexOf("\n\n")
  if (separator < 0) return { pasted: text }
  const typed = text.slice(0, separator)
  const pasted = text.slice(separator + 2)
  return isPasteBlock(pasted) && (options.fold || !isPasteBlock(typed)) ? { typed, pasted } : { pasted: text }
}

const foldAbove = 20

interface UserMessageProps {
  message: SessionMessage.User
  spaceId?: string | undefined
  fold: boolean
  reveal: boolean
  person: Person
  self?: boolean | undefined
  status: ChatState.PendingStatus | undefined
  editing: boolean
  onEdit?: ((id: SessionMessage.ID) => void) | undefined
  onRetry?: ChatTimeline["onRetry"] | undefined
  onRemove?: ChatTimeline["onRemove"] | undefined
  onCancel: () => void
  onSave: ChatTimeline["onEdit"]
}

function EditPrompt({ text, message, onCancel, onSave }: UserMessageProps & { text: string }) {
  const save = async (next: string) => {
    if (!next || next === text.trim() || (await onSave?.(message, next))) onCancel()
  }
  return (
    <ActionForm className="flex flex-col gap-1.5" onSubmit={(_, read) => void save(read("message"))}>
      <InputGroup layout="editor" className="p-(--ui-space-xl)">
        <MessageInput name="message" defaultValue={text} aria-label="Edit message" onCancel={onCancel} />
        <InputGroupAddon align="block-end" className="justify-end gap-(--ui-space-sm) p-0 pt-(--ui-gutter)">
          {actionButton("Cancel", onCancel, { size: "sm" })}
          <Button type="submit" size="sm">
            Send
          </Button>
        </InputGroupAddon>
      </InputGroup>
      <p className="px-1 text-xs ui-ink-muted">Sending replaces this message and removes everything after it.</p>
    </ActionForm>
  )
}

export function CopyButton(props: { text: string }) {
  const write = Platform.usePlatform().writeClipboardText
  if (!write) return null
  return (
    <ClipboardButton
      value={props.text}
      writeText={write}
      onCopyError={reportFailure("Could not copy the message")}
      className="text-muted-foreground data-copied:text-foreground"
      iconClassName="flex animate-in duration-150 ease-out fade-in-0 zoom-in-75 motion-reduce:animate-none"
    />
  )
}

function Origins({ spaceId, message }: UserMessageProps) {
  const { schedule, webhook, channel } = message
  const scheduled = (scheduleId: string) =>
    spaceId
      ? ({ to: "/spaces/$spaceId/automations/schedules/$scheduleId", params: { spaceId, scheduleId } } as const)
      : ({ to: "/automations", search: { schedule: scheduleId } } as const)
  return (
    <>
      {schedule ? (
        <OriginMarker icon={<IconClock />}>
          Scheduled · <Link {...scheduled(schedule.scheduleId)}>{schedule.name}</Link> ·{" "}
          {formatRun(schedule.scheduledAt, localTimeZone())}
        </OriginMarker>
      ) : null}
      {webhook ? (
        <OriginMarker icon={<IconWebhook />}>
          Webhook · {webhook.name} · {formatRun(webhook.receivedAt, localTimeZone())}
          {spaceId ? (
            <>
              {" · "}
              <Link
                to="/spaces/$spaceId/automations/webhooks/$webhookId"
                params={{ spaceId, webhookId: webhook.webhookId }}
                search={{ tab: "requests", request: webhook.requestId }}
              >
                View request
              </Link>
            </>
          ) : null}
        </OriginMarker>
      ) : null}
      {channel ? <ChannelOrigin origin={channel} /> : null}
    </>
  )
}

const requestStart = "\n\n<webhook_request>"
const originCard = "flex w-full max-w-md flex-col self-end overflow-hidden rounded-xl border bg-card text-sm"

function WebhookRequest(props: { request: string }) {
  const { open, trigger } = useDisclosure()
  const bytes = new TextEncoder().encode(props.request).length
  const Chevron = open ? IconChevronDown : IconChevronRight
  return (
    <div className={originCard}>
      <Button variant="ghost" className="justify-start gap-2 rounded-none px-3.5" {...trigger}>
        <Chevron data-icon="inline-start" />
        Request
        <span className="text-muted-foreground">{bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`}</span>
      </Button>
      {open ? (
        <CodeBlock size="sm">
          <CodeBlockContent wrap className="max-h-80">
            {props.request}
          </CodeBlockContent>
        </CodeBlock>
      ) : null}
    </div>
  )
}

function TaskHandoff({ task }: { task: NonNullable<SessionMessage.User["task"]> }) {
  const { open, trigger } = useDisclosure()
  return (
    <div className={originCard}>
      <div className="relative flex items-center gap-3 px-3.5 py-3 transition-colors duration-150 ease-out hover:bg-muted/50">
        <IconSubtask className="size-4.5 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-xs text-muted-foreground">
            Task assigned<span className="font-mono"> · {task.identifier}</span>
          </span>
          <Link
            to="/tasks/$taskId"
            params={{ taskId: task.taskId }}
            className="truncate font-medium after:absolute after:inset-0"
          >
            {task.title}
          </Link>
        </div>
        {task.brief ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="relative z-10 text-muted-foreground"
            aria-label={open ? "Hide the brief" : "Show the brief"}
            {...trigger}
          >
            <IconChevronDown className={cn("transition-transform duration-150 ease-out", open && "rotate-180")} />
          </Button>
        ) : null}
      </div>
      {open && task.brief ? (
        <p className="max-h-72 overflow-y-auto overscroll-contain border-t px-3.5 py-3 whitespace-pre-wrap text-muted-foreground">
          {task.brief}
        </p>
      ) : null}
    </div>
  )
}

function TypedBubble(props: UserMessageProps & { text: string }) {
  const message = props.message
  const foldable = props.fold && !message.schedule && !message.webhook && !message.channel
  const { open, trigger } = useDisclosure(props.reveal)
  const [tall, setTall] = useState(() => props.text.split("\n", foldAbove + 1).length > foldAbove)
  const apps = useMentionedApps(props.text)
  const space = useSpaceMentions(props.spaceId)
  const mention = (item: SessionMessage.AgentAttachment | SessionMessage.SkillAttachment): Mentions.Item => {
    const id = "id" in item ? item.id : item.name
    return { kind: "id" in item ? "skill" : "agent", id, label: item.name, handle: id, sent: item.mention?.text }
  }
  const mentions = [
    ...(message.agents ?? []).map(mention),
    ...(message.skills ?? []).map(mention),
    ...space.repos,
    ...space.agents,
  ]
  const long = foldable && tall
  return (
    <UserBubble contentClassName="min-w-0">
      <div className={cn(long && !open && "max-h-[12lh] overflow-clip mask-b-from-[calc(100%-(--spacing(10)))]")}>
        <div
          data-searchable=""
          data-quotable={`${props.person.name}'s message`}
          ref={(node) => {
            if (!node || !foldable) return
            return Size.observe((entries) => {
              const line = Number.parseFloat(getComputedStyle(node).lineHeight)
              setTall((entries[0]?.contentRect.height ?? 0) > foldAbove * line)
            }, node)
          }}
        >
          <Markdown source="user" apps={apps} mentioned={mentions} className="text-base leading-[1.6]">
            {props.text}
          </Markdown>
        </div>
      </div>
      {long ? (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-0 text-sm text-muted-foreground hover:bg-transparent hover:text-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground aria-expanded:hover:text-foreground"
          {...trigger}
        >
          {open ? "Show less" : "Read more"}
          <IconChevronDown
            data-icon="inline-end"
            className="transition-transform duration-150 ease-out group-aria-expanded/button:rotate-180 motion-reduce:transition-none"
          />
        </Button>
      ) : null}
    </UserBubble>
  )
}

function UserBody(props: UserMessageProps & { text: string }) {
  const message = props.message
  if (message.task) return <TaskHandoff task={message.task} />
  const at = message.webhook ? message.text.indexOf(requestStart) : -1
  const parts = splitPasted(at >= 0 ? message.text.slice(0, at) : props.text, props)
  const files = (message.files ?? []).map((file, index) => {
    const image = file.mime.startsWith("image/") && file.source.type === "inline" && file.data
    const thumbnail = image ? `data:${file.mime};base64,${file.data}` : undefined
    // oxlint-disable-next-line react/no-array-index-key -- two attachments can share a name and type
    return <FileAttachment key={`${file.name ?? file.mime}-${index}`} file={file} thumbnail={thumbnail} />
  })
  const align = "max-w-full justify-end-safe"
  return (
    <>
      {message.uploads?.length ? (
        <DriveFileCards spaceId={props.spaceId} files={message.uploads} className={align} />
      ) : null}
      {files.length ? <AttachmentGroup className={align}>{files}</AttachmentGroup> : null}
      {message.presentation ? <QuoteCards comments={message.presentation.comments} /> : null}
      {parts.pasted ? <PastedChip text={parts.pasted} /> : null}
      {parts.typed ? <TypedBubble {...props} text={parts.typed} /> : null}
      {at >= 0 ? <WebhookRequest request={message.text.slice(at + 2)} /> : null}
    </>
  )
}

function UserFooter({ message, status, onRetry, onRemove, onEdit }: UserMessageProps) {
  const unsent = status === "unsent"
  const edit = onEdit && (status === undefined || status === "queued") ? () => onEdit(message.id) : undefined
  return (
    <MessageFooter className="justify-end px-0">
      {status === "unreachable" ? (
        <span className="px-1 text-xs text-muted-foreground">Can’t reach Ren. Trying again…</span>
      ) : null}
      {unsent ? <span className="px-1 text-xs text-destructive">Not sent</span> : null}
      {unsent && onRetry && actionButton("Retry", () => void onRetry(message.id), messageAction)}
      {unsent && onRemove && actionButton("Remove", () => onRemove(message.id), messageAction)}
      <span data-slot="message-actions" className={cn("-mr-1.25 flex items-center gap-1", revealOnHover)}>
        {edit ? (
          <IconButton icon={IconPencil} className="text-muted-foreground" aria-label="Edit" onClick={edit} />
        ) : null}
        <CopyButton text={Composer.copyText(message)} />
      </span>
    </MessageFooter>
  )
}

function QueuedMark() {
  return (
    <Tip label="Queued. Ren reads it after the current step.">
      <span
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- keyboard users reach the tooltip that explains the icon
        tabIndex={0}
        className="flex animate-in rounded-sm duration-200 ease-out fade-in-0 outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:animate-none"
      >
        <IconClock aria-hidden className="size-3.5" />
        <span className="sr-only">Queued</span>
      </span>
    </Tip>
  )
}

export function UserMessage(props: UserMessageProps) {
  const timeZone = TimeZone.current(Platform.usePlatform().storage)
  const sentAt = DateTime.formatIso(props.message.time.created)
  const text = props.message.presentation?.displayText ?? props.message.text
  return (
    <>
      <div className="mb-(--ui-space-2xl) flex justify-center ui-text-mini ui-leading-none ui-weight-medium text-(--ui-text-4) tabular-nums">
        <time dateTime={sentAt} title={formatInZone(sentAt, timeZone)}>
          {formatShortDate(sentAt, timeZone)} at {formatTimeInZone(sentAt, timeZone)}
        </time>
      </div>
      <Message
        align="end"
        data-turn={props.message.id}
        data-self={props.self || undefined}
        className={cn("scroll-mt-16 @transcript:-mr-13.5", props.editing ? "w-full" : "w-auto")}
      >
        <MessageAvatar className="ml-3.5">
          <PersonAvatar name={props.person.name} image={props.person.image} size={6} />
        </MessageAvatar>
        <MessageContent>
          <MessageHeader className="gap-1.5 px-0">
            {props.status === "steering" ? <QueuedMark /> : null}
            {props.person.name}
          </MessageHeader>
          <Origins {...props} />
          {props.editing ? <EditPrompt {...props} text={text} /> : <UserBody {...props} text={text} />}
          {props.editing ? null : <UserFooter {...props} />}
        </MessageContent>
      </Message>
    </>
  )
}
