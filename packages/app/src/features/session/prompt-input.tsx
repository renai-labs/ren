import { useImperativeHandle, useRef, useState, type ReactNode, type Ref, type RefObject } from "react"
import { Composer, Mentions, type ChatSession } from "@ren/chat"
import { Drive } from "@ren/schema/drive"
import { Session } from "@ren/schema/session"
import { Search } from "@ren/schema/search"
import { SessionMessage } from "@ren/schema/session/message"
import { cn } from "cn"
import type { ComposerEdit, Suggest, SuggestionItem } from "./use-mention-sources.js"
import { toast } from "@ren/ui/sonner"
import {
  IconApps,
  IconLayoutGridAdd,
  IconArrowUp,
  IconChevronDown,
  IconChevronRight,
  IconFolder,
  IconGitBranch,
  IconLoader2,
  IconPaperclip,
  IconPlayerPlay,
  IconPlayerStopFilled,
  IconPlus,
  IconTerminal2,
  IconX,
} from "@tabler/icons-react"
import { AttachmentGroup } from "@ren/ui/attachment"
import { Avatar } from "@ren/ui/avatar"
import { FileIcon } from "@ren/ui/file-icon"
import { Separator } from "@ren/ui/separator"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@ren/ui/command"
import { Spinner } from "@ren/ui/spinner"
import { useUploads, type Target } from "../../lib/use-uploads.js"
import { Bytes } from "@ren/util/bytes"
import { plural } from "../../lib/format.js"
import { UploadChips } from "./attachments.js"
import { DropOverlay } from "../../components/drop-overlay.js"
import { PastedChip } from "./pasted-chip.js"
import { QuoteExcerpt } from "./quote.js"
import { ImageSet } from "../../components/image-set.js"
import { MentionOverlay } from "@ren/ui/mention-overlay"
import type { Artifacts } from "../../lib/artifacts.js"
import { AppAvatarFallback, AppAvatarImage, AppIcon } from "../../components/app-icon.js"
import { Button, IconButton } from "@ren/ui/button"
import { Dropdown, DropdownActions, DropdownMenuSeparator } from "@ren/ui/dropdown-menu"
import { Input } from "@ren/ui/input"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@ren/ui/input-group"
import { PopoverPanel, PopoverTitle } from "@ren/ui/popover"
import { ProfileDialog, useAddManaged, type ProfileTarget } from "../../components/profile-dialog.js"
import { AddAppDialog } from "../../components/add-app-dialog.js"
import { RepositoriesDialog } from "./repositories-picker.js"
import { StatusLine } from "../../components/status-dot.js"
import { Apps } from "@ren/client"
import { useApps } from "../../lib/use-app.js"
import { reportFailure } from "../../lib/errors.js"
import { useSpaceApps } from "./use-space-apps.js"
import { ConnectAction } from "./app-connect.js"
import { ResourceLabel } from "../../components/app-list.js"
import { actionButton } from "../../components/action-form.js"
import { ComposerMotion } from "../../lib/composer-motion.js"
import { ChatReact } from "@ren/chat/react"
import { useHeld } from "../../lib/use-held.js"
import { mentionIcons } from "../../components/mention-icon.js"
import { useRoom } from "../../lib/use-room.js"
import { Drafts } from "../../lib/drafts.js"
import { useRecall, type ShellHistory } from "../../lib/use-shell-history.js"
import { Keyboard } from "../../platform/keyboard.js"
import { FileDrop } from "../../platform/file-drop.js"
import { ChatKeys } from "./chat-keys.js"

export type PromptInputBoot =
  | Exclude<ChatSession.Boot, { readonly _tag: "Ready" }>
  | { readonly _tag: "Reconnecting" }
  | { readonly _tag: "Waiting"; readonly retryAt: number }

type PromptProps = {
  textareaRef?: Ref<HTMLTextAreaElement | null> | undefined
  value: Composer.Draft
  onChange: (draft: Composer.Draft) => void
  onSubmit: (options: { readonly alternative: boolean }) => void
  onChooseModel?: (() => void) | undefined
  placement: "home" | "chat"
  spaceId: string | undefined
  model: ReactNode
  boot?: PromptInputBoot | undefined
  preparing?: boolean | undefined
  onRetry?: (() => void) | undefined
  onRetryNow?: (() => void) | undefined
  running?: boolean | undefined
  onStop?: (() => void) | undefined
  sending?: boolean | undefined
  suggest?: Suggest | undefined
  artifact?: Artifacts.Mention | undefined
  history?: ShellHistory | undefined
  files: Target
  header?: ReactNode
  queue?: ReactNode
  apps?: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void } | undefined
  alternative?: string | undefined
}

const appStatus = "flex items-center gap-1.5 text-xs text-muted-foreground"
const appsButton = {
  "data-composer-part": "apps",
  className: "-ml-1 font-normal text-muted-foreground data-popup-open:text-foreground",
  size: "sm",
} as const
const smallIcon = { size: "sm", className: "size-4 rounded-sm" } as const

function appsTrigger(apps: ReadonlyArray<{ app: Apps.CatalogApp; status: Apps.Status }>) {
  const only = apps.length === 1 ? apps.at(0)?.app : undefined
  const expired = apps.filter((each) => each.status === "expired").length
  const names = apps.map((each) => each.app.name).join(", ")
  const label = `Apps: ${names}${expired ? `, ${expired} ${Apps.statusLabel.expired.toLowerCase()}` : ""}`
  return (
    <InputGroupButton {...appsButton} aria-label={label}>
      <span className="relative">
        {only ? <AppIcon {...smallIcon} name={only.name} icon={only.icon} /> : <IconApps />}
        {expired ? (
          <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-chart-3 ring-2 ring-card" />
        ) : null}
      </span>
      <span className="max-w-36 truncate @max-sm/composer:sr-only">{only?.name ?? plural(apps.length, "app")}</span>
    </InputGroupButton>
  )
}

const addTrigger = (
  <InputGroupButton
    data-composer-part="add"
    variant="secondary"
    size="icon-sm"
    className="rounded-full [&_svg]:transition-transform data-popup-open:[&_svg]:rotate-45"
    aria-label="Add to this chat"
  />
)

type Tools = ReturnType<typeof useComposer>["tools"]

function ComposerTools(props: Tools & { onAttach: () => void; onRepositories: () => void }) {
  const [localOpen, setLocalOpen] = useState(false)
  const [dialog, setDialog] = useState<"add" | (ProfileTarget & { fromAdding?: boolean })>()
  const control = props.apps ?? { open: localOpen, onOpenChange: setLocalOpen }
  const show = (target: ProfileTarget | "add") => {
    control.onOpenChange(false)
    setDialog(target)
  }
  const add = () => setDialog("add")
  const tools = [
    { label: "Apps", icon: <IconApps />, onClick: add },
    { label: "Repositories", icon: <IconGitBranch />, onClick: props.onRepositories },
  ]
  const menu = (
    <Dropdown trigger={addTrigger} label={<IconPlus />} side="top" className="w-64">
      <DropdownActions items={[{ label: "Upload attachment", icon: <IconPaperclip />, onClick: props.onAttach }]} />
      <DropdownMenuSeparator />
      <DropdownActions items={props.spaceId ? tools : []} />
    </Dropdown>
  )
  const { space, installed } = props
  const from = space.from
  if (!props.spaceId || space.pending || !from) return menu
  const apps = [...installed].flatMap((id) => {
    const app = space.app(id)
    return app ? [{ app, status: space.status(id) }] : []
  })
  const rows = (
    <CommandGroup className="p-0">
      {apps.map(({ app, status }) => (
        <CommandItem
          key={app.id}
          value={app.id}
          keywords={[app.name]}
          className="gap-3 rounded-md p-2 [&>svg:last-child]:hidden"
          onSelect={() => show({ appId: app.id, from })}
        >
          <Avatar // ast-grep-ignore: require-avatar-fallback -- AppAvatarFallback renders the AvatarFallback
            size="sm"
            className="data-[size=sm]:size-5"
          >
            <AppAvatarImage src={app.icon ?? undefined} />
            <AppAvatarFallback name={app.name} />
          </Avatar>
          <ResourceLabel name={app.name}>
            <StatusLine status={status} className={cn(appStatus, "truncate")} />
          </ResourceLabel>
          <ConnectAction
            status={status}
            variant="secondary"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              show(space.target(app.id, from))
            }}
          >
            <IconChevronRight className="text-muted-foreground" />
          </ConnectAction>
        </CommandItem>
      ))}
    </CommandGroup>
  )
  return (
    <>
      {menu}
      {apps.length === 0 ? (
        <InputGroupButton {...appsButton} onClick={add}>
          <IconLayoutGridAdd />
          <span className="@max-sm/composer:sr-only">Add apps</span>
        </InputGroupButton>
      ) : (
        <PopoverPanel root={control} trigger={appsTrigger(apps)} side="top" align="start" className="w-80 gap-0 p-1">
          <PopoverTitle className="sr-only">Apps this chat can use</PopoverTitle>
          <Command
            filter={(_appId, search, names = []) => (Search.matches(search, ...names) ? 1 : 0)}
            className="h-auto rounded-none p-0"
          >
            <CommandInput placeholder="Search apps" aria-label="Search apps" />
            <CommandList className="pt-1">
              <CommandEmpty>No apps found</CommandEmpty>
              {rows}
            </CommandList>
          </Command>
          <Separator className="my-1" />
          {actionButton("Add more apps", () => show("add"), {
            icon: IconPlus,
            className: "justify-start gap-3 px-2 font-normal text-muted-foreground has-data-[icon=inline-start]:pl-2",
          })}
        </PopoverPanel>
      )}
      <AddAppDialog
        space={{ id: from.spaceId, name: from.name }}
        added={installed}
        onPick={(app) => setDialog({ appId: app.id, from, fromAdding: true })}
        open={dialog === "add" || (apps.length === 0 && control.open)}
        onOpenChange={(next) => {
          setDialog(next ? "add" : undefined)
          if (!next) control.onOpenChange(false)
        }}
      />
      {typeof dialog === "object" ? (
        <ProfileDialog {...dialog} onClose={() => setDialog(dialog.fromAdding ? "add" : undefined)} />
      ) : null}
    </>
  )
}

function useComposer(props: PromptProps, textarea: RefObject<HTMLTextAreaElement | null>) {
  const { value: draft, history, spaceId, apps } = props
  const uploads = useUploads(props.files, draft)
  const recall = useRecall(Drafts.useHistory().read)
  const uploading = uploads.uploads.length > 0
  const shell = history !== undefined && Composer.isShell(draft)
  const blank = Composer.isBlank(draft)
  const stop = props.running && blank && !shell ? props.onStop : undefined
  const quotes = Composer.quotes(draft)
  const toggle = () => {
    if (!history || props.sending || (!shell && (uploading || uploads.files.length || quotes.length))) return
    props.onChange(Composer.withMode(draft, shell ? "prompt" : "shell"))
    history.reset()
    props.suggest?.onClose()
    textarea.current?.focus()
  }
  Keyboard.useKeyDown((event) => {
    if (!ChatKeys.toggleShell(event)) return
    event.preventDefault()
    toggle()
  })
  const space = useSpaceApps(spaceId)
  const installed = new Set(space.profiles.map((profile) => profile.appId))
  const tokens = props.suggest?.tokens(draft.text) ?? []
  const ids = new Set(tokens.flatMap(({ item }) => (item.kind === "app" ? [item.id] : [])))
  const absent = [...ids].filter((id) => !installed.has(id) && props.suggest?.apps.byId.has(id))
  const details = useApps(absent)
  const addManaged = useAddManaged()
  const [adding, setAdding] = useState(false)
  const readOnly = props.sending === true || adding
  const pending = readOnly || props.preparing === true
  const submit: PromptProps["onSubmit"] = (options) => {
    if (pending) return
    if (uploading)
      return void toast("Wait for the files to upload", {
        description: "Send the message once every file is uploaded, or remove the ones that failed.",
      })
    if (blank) return stop?.()
    recall.reset()
    const from = space.from
    if (!from || space.pending || details.pending) return props.onSubmit(options)
    const missing = absent.flatMap((id) => details.of(id) ?? []).filter(Apps.hasManaged)
    if (!missing.length) return props.onSubmit(options)
    setAdding(true)
    void Promise.all(
      missing.map((app) => addManaged(app, from).catch(reportFailure(`Couldn’t add ${app.name} to ${from.name}`))),
    )
      .then(() => props.onSubmit(options))
      .finally(() => setAdding(false))
  }
  const send = () => submit({ alternative: false })
  const sendOther = () => submit({ alternative: true })
  const keys = { exitShell: toggle, chooseModel: props.onChooseModel, stop: props.onStop, swallow: undefined }
  const controls = { blank, shell, stop, pending, uploading, send, sendOther }
  const tools = { space, spaceId, installed, apps }
  const suggest = shell ? undefined : props.suggest
  return { tools, suggest, tokens: shell ? [] : tokens, uploads, quotes, readOnly, controls, keys, recall }
}

function RetryCountdown(props: { retryAt: number }) {
  return <span className="mr-auto">Reconnecting in {ChatReact.useSecondsUntil(props.retryAt)}s…</span>
}

const retryButton = { variant: "outline", size: "sm", className: "pointer-events-auto" } as const
const statusLine = "absolute inset-x-4 flex min-w-0 items-center gap-2 ui-text-small ui-leading-tight ui-ink-muted"
const connecting = <IconLoader2 className="size-3.5 animate-spin" />

function inputStatus({ boot, onRetry, onRetryNow }: PromptProps) {
  if (!boot || boot._tag === "Checking" || boot._tag === "Starting") return null
  const line = (position: string, leading: ReactNode, detail: ReactNode, action?: ReactNode) => (
    <div data-composer-part="status" className={cn(statusLine, position)}>
      {leading}
      {detail}
      {action}
    </div>
  )
  if (boot._tag === "Reconnecting") return line("pointer-events-none top-4", connecting, "Reconnecting…")
  if (boot._tag === "Waiting") {
    const countdown = <RetryCountdown retryAt={boot.retryAt} />
    return line("top-3", connecting, countdown, actionButton("Try now", onRetryNow, retryButton))
  }
  const stopped = boot._tag === "Stopped"
  const message = stopped
    ? "This space was shut down. Send a message or retry to start it again."
    : "Couldn’t start this chat"
  const trigger = <Button variant="ghost" size="sm" />
  const details = stopped ? null : (
    <PopoverPanel trigger={trigger} label="Details" side="top" align="end" className="w-80">
      <PopoverTitle>Startup error</PopoverTitle>
      <p className="max-h-40 overflow-y-auto overscroll-contain font-mono text-xs/5 break-all whitespace-pre-wrap text-muted-foreground">
        {boot.reason}
      </p>
    </PopoverPanel>
  )
  return line(
    stopped ? "pointer-events-none top-3" : "top-3",
    <span className="mr-auto min-w-0 text-sm text-muted-foreground">{message}</span>,
    details,
    actionButton("Retry", onRetry, retryButton),
  )
}

function promptText(props: PromptProps, { controls, tokens }: ReturnType<typeof useComposer>) {
  const { shell, blank } = controls
  const marks = props.suggest?.marks(props.value.text, tokens, props.artifact) ?? []
  const status = blank && inputStatus(props)
  const placeholder = shell ? "e.g. git status" : "Ask anything, @ to mention"
  const className = cn(
    "pt-4 leading-relaxed",
    props.placement === "home" && "max-h-80 min-h-24",
    marks.length > 0 && "text-transparent caret-foreground selection:text-transparent",
    shell && "pl-9 font-mono",
  )
  const input = { className, "aria-label": shell ? "Command" : "Message", placeholder: status ? "" : placeholder }
  return { marks, status, input }
}

const suggestionIcons = {
  ...mentionIcons,
  command: <IconTerminal2 />,
  folder: <IconFolder />,
  tasks: mentionIcons.task,
  chats: mentionIcons.chat,
  apps: <IconApps />,
  agents: mentionIcons.agent,
  files: <IconFolder />,
  repos: mentionIcons.repository,
}

const drill = (
  <CommandShortcut className="-mr-1 flex">
    <IconChevronRight stroke={2.75} />
  </CommandShortcut>
)
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

function SuggestionMenu(props: {
  suggest: Suggest
  tools: Tools
  anchor: RefObject<HTMLElement | null>
  below: boolean
  onChoose: (item: SuggestionItem) => void
}) {
  const { suggest, tools } = props
  const room = useRoom(props.anchor, { open: suggest.open, prefer: props.below ? "below" : "above", want: 304 })
  // oxlint-disable-next-line ren/no-comments -- While a search runs, the menu keeps the last results it showed, hidden under Searching…, so it holds its height instead of following each half-finished query.
  const items = useHeld(suggest.items, {
    holding: suggest.searching,
    key: (list) => list.map((item) => item.value).join("\n"),
  })
  if (!suggest.open) return null
  const status = (id: string) => {
    const app = tools.space.app(id)
    if (!tools.spaceId || (app && Apps.isBundle(app))) return null
    const value = tools.space.status(id, { managed: suggest.apps.managed(id) })
    return <StatusLine status={value} className={cn(appStatus, "shrink-0")} />
  }
  const groups = [...Map.groupBy(items, (item) => item.group)].map(([heading, group]) => (
    <CommandGroup key={heading ?? ""} heading={heading}>
      {group.map((item) => {
        const { kind, label, description, value } = item
        const entry = kind === "app" ? item.entry : undefined
        const glyph = kind === "category" ? item.category : kind
        const icon = () => {
          if (kind === "file") return <FileIcon name={label} />
          if (!entry) return glyph && suggestionIcons[glyph]
          const image = entry.app?.icon ?? suggest.apps.byId.get(entry.item.id)?.icon
          return <AppIcon {...smallIcon} name={label} icon={image} />
        }
        return (
          <CommandItem key={value} value={value} onMouseDown={keepFocus} onSelect={() => props.onChoose(item)}>
            {icon()}
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium text-foreground">{label}</span>
              {description ? <span className="text-muted-foreground"> {description}</span> : null}
            </span>
            {entry && status(entry.item.id)}
            {item.drill && drill}
          </CommandItem>
        )
      })}
    </CommandGroup>
  ))
  return (
    <Command
      value={suggest.active ?? ""}
      shouldFilter={false}
      className={cn(
        "absolute inset-x-0 z-20 h-auto overscroll-contain rounded-(--ui-r-panel) ui-menu-surface p-(--ui-space-xs)",
        (room?.below ?? props.below) ? "top-full mt-2" : "bottom-full mb-2",
        suggest.searching && "min-h-11",
      )}
      // oxlint-disable-next-line react/forbid-component-props -- the menu is only as tall as the room its pane leaves it
      style={room ? { maxHeight: room.height } : undefined}
    >
      {suggest.searching ? (
        <output className="absolute inset-x-0 top-0 z-10 flex animate-in items-center gap-2 px-3.5 py-3 text-sm text-muted-foreground delay-100 duration-150 fade-in-0 fill-mode-backwards motion-reduce:animate-none">
          <Spinner aria-hidden className="size-3.5" />
          Searching…
        </output>
      ) : null}
      <CommandList
        className={cn(
          "max-h-72 min-h-0 flex-1 transition-opacity duration-150 ease-out motion-reduce:transition-none",
          suggest.searching && "opacity-0",
        )}
        label={suggest.label}
        inert={suggest.searching}
      >
        {groups}
      </CommandList>
    </Command>
  )
}

const stopAction = { label: "Stop", icon: <IconPlayerStopFilled /> }
const runAction = { label: "Run command", icon: <IconPlayerPlay /> }
const sendAction = { label: "Send", icon: <IconArrowUp /> }
const pendingAction = { label: "pending", icon: <IconLoader2 className="animate-spin" /> }

function SendGlyph(props: { current: string; primary: typeof sendAction }) {
  return (
    <span className="grid place-items-center">
      {[pendingAction, props.primary, stopAction].map((each) => (
        <span
          key={each.label}
          data-active={each.label === props.current}
          className="col-start-1 row-start-1 flex transition-[opacity,scale,filter] duration-150 ease-out data-[active=false]:scale-75 data-[active=false]:opacity-0 data-[active=false]:blur-xs data-[active=false]:[&_svg]:animate-none"
        >
          {each.icon}
        </span>
      ))}
    </span>
  )
}

const alternateShortcut = ChatKeys.apple ? "⌘↵" : "Ctrl ↵"
const half =
  "text-inherit hover:bg-current/10 hover:text-inherit aria-expanded:bg-current/10 aria-expanded:text-inherit active:not-aria-[haspopup]:scale-100"
const optionsTrigger = (
  <InputGroupButton
    size="icon-sm"
    className={cn("w-7 rounded-none pr-0.5 [&_svg:not([class*='size-'])]:size-3.5", half)}
    aria-label="Send options"
  />
)

type Controls = ReturnType<typeof useComposer>["controls"]

function sendButton(props: PromptProps, controls: Controls) {
  const { blank, stop, pending, uploading, shell } = controls
  const alternative = shell ? undefined : props.alternative
  const empty = blank && !stop
  const filled = !props.preparing && !empty
  const primary = shell ? runAction : sendAction
  const action = stop ? stopAction : primary
  const blocked = props.preparing || uploading
  const variant = filled ? "default" : "secondary"
  const button = () => (
    <InputGroupButton
      data-composer-part="send"
      data-filled={filled}
      variant={alternative ? "ghost" : variant}
      size="icon-sm"
      className={cn(
        alternative ? ["w-8.5 rounded-none pl-0.5", half] : "rounded-full",
        blocked && "pointer-events-none",
        uploading && "opacity-50",
      )}
      disabled={empty && !pending}
      aria-disabled={blocked || undefined}
      aria-label={action.label}
      onClick={controls.send}
    >
      <SendGlyph current={pending ? "pending" : action.label} primary={primary} />
    </InputGroupButton>
  )
  if (!alternative) return button()
  return (
    <span
      className={cn(
        "flex h-8 shrink-0 items-center overflow-hidden rounded-full border ui-contact-shadow transition-colors duration-150 ease-out",
        filled
          ? "border-transparent bg-(--ui-accent) text-(--ui-accent-fg)"
          : "border-(--ui-edge) bg-(--ui-chip) ui-ink-muted",
      )}
    >
      {button()}
      <span aria-hidden className="h-4 w-px shrink-0 bg-current opacity-20" />
      <Dropdown
        trigger={optionsTrigger}
        disabled={blank || uploading || pending}
        label={<IconChevronDown />}
        align="end"
        className="w-max"
      >
        <DropdownActions items={[{ label: alternative, shortcut: alternateShortcut, onClick: controls.sendOther }]} />
      </Dropdown>
    </span>
  )
}

export function MessageInput(props: React.ComponentProps<typeof InputGroupTextarea> & { onCancel?: () => void }) {
  const { onKeyDown, onCancel, className, ...input } = props
  return (
    <InputGroupTextarea
      {...input}
      dir="auto"
      // oxlint-disable-next-line jsx-a11y/no-autofocus -- focus the active composer or the editor the person opened
      autoFocus
      className={cn("max-h-60 min-h-16 px-4", className)}
      onKeyDown={(event) => {
        if (event.key === "Escape") onCancel?.()
        if (event.nativeEvent.isComposing) return
        if (onKeyDown) return onKeyDown(event)
        if (event.key !== "Enter" || event.shiftKey) return
        event.preventDefault()
        event.currentTarget.form?.requestSubmit()
      }}
    />
  )
}

export function PromptInput(props: PromptProps) {
  const textarea = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle<HTMLTextAreaElement | null, HTMLTextAreaElement | null>(props.textareaRef, () => textarea.current)
  const { value: draft, onChange: change, history, sending } = props
  const [repositories, setRepositories] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const onAttach = () => picker.current?.click()
  const composer = useComposer(props, textarea)
  const { tools, uploads, controls, quotes, recall, tokens, readOnly, suggest } = composer
  const { shell, blank } = controls
  const text = draft.text
  const attached = uploads.files.length + quotes.length + draft.pasted.length
  const attach = (incoming: ReadonlyArray<File>) => {
    if (!sending && !shell) uploads.add(incoming)
  }
  const home = props.placement === "home"
  const commit = (edit: ComposerEdit | undefined) => {
    if (!edit) return
    const next = "draft" in edit ? edit.draft : Composer.withText(draft, edit.text)
    const cursor = edit.cursor
    change(next)
    if (cursor === undefined) return
    requestAnimationFrame(() => {
      const node = textarea.current
      if (!node || node.value !== next.text) return
      node.focus()
      node.setSelectionRange(cursor, cursor)
    })
  }
  const caret = () => textarea.current?.selectionStart ?? text.length
  const choose = (item: SuggestionItem) => commit(suggest?.onChoose(item, draft, caret()))
  const browse = (event: React.KeyboardEvent<HTMLTextAreaElement>, direction: "up" | "down") => {
    const node = event.currentTarget
    if (!shell && node.selectionStart !== node.selectionEnd) return
    const moved = (shell ? history : recall)?.step(direction, shell ? text : draft, node.selectionStart)
    if (!moved) return
    const cursor = moved.cursor === "start" ? 0 : moved.entry.text.length
    commit(shell ? { text: moved.entry.text, cursor } : { draft: Composer.fromHistory(draft, moved.entry), cursor })
    event.preventDefault()
  }
  const shortcuts = { apple: ChatKeys.apple, running: Boolean(props.running), shell: shell ? text : undefined }
  const actions = {
    ...composer.keys,
    send: blank ? undefined : controls.send,
    sendOther: blank ? undefined : controls.sendOther,
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggest?.open && suggest.onKey(event, choose)) return event.preventDefault()
    const removed = suggest?.unmention(text, tokens, event)
    if (removed) {
      event.preventDefault()
      return commit(removed)
    }
    const action = ChatKeys.intent(event, shortcuts)
    if (!action) return
    if (action === "historyUp") return browse(event, "up")
    if (action === "historyDown") return browse(event, "down")
    event.preventDefault()
    actions[action]?.()
  }
  const root = useRef<HTMLDivElement | null>(null)
  ComposerMotion.useComposer(root, props)
  const { marks, status, input } = promptText(props, composer)
  const quoteChips = quotes.map((quote) => (
    <div
      key={quote.id}
      data-composer-part="quote"
      title={quote.text}
      className="flex ui-pill max-w-72 min-w-0 flex-none animate-in snap-start items-center gap-(--ui-space-sm) bg-(--ui-control) pr-(--ui-space-2xs) pl-(--ui-gutter) ui-leading-normal ui-weight-normal ui-ink-secondary duration-150 ease-out fade-in-0 zoom-in-95 ui-chip-edge motion-reduce:animate-none"
    >
      <QuoteExcerpt
        text={quote.text}
        open
        icon="mt-0 size-(--ui-icon-xs) ui-ink-muted"
        className="block flex-1 overflow-hidden ui-leading-none text-ellipsis whitespace-nowrap"
      />
      <IconButton
        icon={IconX}
        aria-label="Remove quote"
        disabled={sending}
        onClick={() => change(Composer.withoutQuote(draft, quote.id))}
      />
    </div>
  ))
  return (
    <div
      ref={root}
      data-slot="composer"
      data-placement={props.placement}
      data-blank={blank}
      className="@container/composer relative flex flex-col gap-2"
    >
      {suggest ? <SuggestionMenu tools={tools} suggest={suggest} anchor={root} below={home} onChoose={choose} /> : null}
      <DropOverlay
        title="Drop files to attach"
        detail={`Up to ${Session.maxDriveFiles} files, ${Bytes.format(Drive.maxUploadBytes)} each`}
        onFiles={attach}
      />
      <Input ref={picker} {...FileDrop.input(attach)} />
      <div
        data-composer-part="header"
        className="flex flex-wrap items-center gap-1 ui-text-small ui-ink-muted empty:hidden"
      >
        {props.header}
      </div>
      {repositories && props.spaceId ? (
        <RepositoriesDialog spaceId={props.spaceId} onClose={() => setRepositories(false)} />
      ) : null}
      {props.queue}
      <InputGroup
        layout="editor"
        data-shell={shell}
        className="data-[shell=true]:ring-3 data-[shell=true]:ring-primary/15"
        onDragOver={(event) => {
          if (suggest && event.dataTransfer.types.includes(Mentions.fileDragType)) event.preventDefault()
        }}
        onDrop={(event) => {
          const path = event.dataTransfer.getData(Mentions.fileDragType)
          if (!suggest || !path) return
          event.preventDefault()
          commit(Mentions.insertFile(text, path, caret()))
        }}
      >
        {attached + uploads.uploads.length > 0 ? (
          <InputGroupAddon align="block-start" data-composer-part="attachments" className="px-3 pt-3">
            <ImageSet>
              <AttachmentGroup className="w-full py-0">
                <UploadChips {...uploads} disabled={sending} />
                {quoteChips}
                {draft.pasted.map((block) => (
                  <PastedChip
                    key={block.id}
                    text={block.text}
                    disabled={sending}
                    onEdit={() => change(Composer.showPasted(draft, block.id, text.length).draft)}
                    onRemove={() => change(Composer.removePasted(draft, block.id))}
                  />
                ))}
              </AttachmentGroup>
            </ImageSet>
          </InputGroupAddon>
        ) : null}
        {status}
        <MentionOverlay textarea={textarea} text={text} marks={marks} />
        <MessageInput
          {...input}
          value={text}
          onChange={(event) => {
            const next = event.target.value
            recall.reset()
            if (shell) history?.reset()
            else if (next === "!" && history && !suggest?.open && blank && !attached && !draft.mentions?.length)
              return change(Composer.withMode(draft, "shell"))
            commit({ text: next })
            suggest?.onCursor(next, event.target.selectionStart)
          }}
          onBlur={props.suggest?.onClose}
          onPaste={(event) => {
            const data = event.clipboardData
            const pasted = data.getData("text/plain")
            const items = [...data.items]
            const kind = Composer.paste(
              { types: data.types, kinds: items.map((item) => item.kind), text: pasted },
              { readClipboardImage: false },
            )
            if (kind === "text" || (shell && kind === "block")) return
            event.preventDefault()
            if (shell) return
            if (kind === "block")
              return change(Composer.addPasted(draft, { id: SessionMessage.ID.create(), text: pasted }))
            if (data.files.length) return attach([...data.files])
            attach(items.flatMap((item) => (item.kind === "file" ? (item.getAsFile() ?? []) : [])))
          }}
          ref={(node) => {
            if (!node || textarea.current === node) return
            textarea.current = node
            node.setSelectionRange(node.value.length, node.value.length)
          }}
          onKeyDown={onKeyDown}
          readOnly={readOnly}
          rows={1}
        />
        {shell ? (
          <span
            aria-hidden
            data-composer-part="shell-prefix"
            className="pointer-events-none absolute top-4 left-4 font-mono leading-relaxed ui-ink-muted"
          >
            $
          </span>
        ) : null}
        <InputGroupAddon align="block-end" data-composer-part="toolbar" className="px-3 pt-0 pb-3">
          {shell ? (
            <span className="mr-auto pl-1 text-sm text-muted-foreground">Shell</span>
          ) : (
            <>
              <ComposerTools {...tools} onAttach={onAttach} onRepositories={() => setRepositories(true)} />
              <span aria-hidden className="ml-auto" />
              {props.model}
            </>
          )}
          {sendButton(props, controls)}
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}
