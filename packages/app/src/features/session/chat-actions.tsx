import { useState, type ReactNode } from "react"
import type { PullRequestInfo, SessionLinksInfo } from "@ren/client"
import type { Session } from "@ren/schema/session"
import { useNavigate } from "@tanstack/react-router"
import { IconArchive, IconDots, IconLink, IconPencil, IconSubtask } from "@tabler/icons-react"
import { IconButton } from "@ren/ui/button"
import {
  Dropdown,
  DropdownActions,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@ren/ui/dropdown-menu"
import { ChannelMark } from "../../components/channel-mark.js"
import { ConfirmDialog } from "../../components/confirm-dialog.js"
import { PullRequestIcon } from "../../components/pull-request-icon.js"
import { Channels } from "../../lib/channels.js"
import { useCopyLink } from "../../lib/use-copy.js"
import { RouterContext } from "../../lib/router-context.js"
import { Platform } from "../../platform/platform.js"

const repositoryOf = (url: string) => URL.parse(url)?.pathname.split("/").slice(1, 3).join("/") ?? url

const linearKey = /(?:^|\/)([A-Z][A-Z0-9]*-\d+)(?:\/|$)/u

const noLinks: SessionLinksInfo = { tasks: [], pullRequests: [], issues: [], threads: [] }

function ChatLinks(props: { links: SessionLinksInfo; pulls: ReadonlyArray<PullRequestInfo> }) {
  const navigate = useNavigate()
  const open = Platform.usePlatform().openExternal
  const links = props.links
  const pulls = new Map(props.pulls.map((pull) => [pull.url, pull]))
  const row = (key: string, icon: ReactNode, label: string, shortcut: string) => ({ key, icon, label, shortcut })
  const group = (label: string, rows: ReturnType<typeof row>[], onOpen = open) =>
    rows.length ? (
      <>
        <DropdownMenuGroup>
          <DropdownMenuLabel>{label}</DropdownMenuLabel>
          {rows.map((item) => (
            <DropdownMenuItem key={item.key} onClick={() => onOpen(item.key)}>
              {item.icon}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              <DropdownMenuShortcut>{item.shortcut}</DropdownMenuShortcut>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
      </>
    ) : null
  const tasks = links.tasks.map((item) => row(item.id, <IconSubtask />, item.title, item.identifier))
  const requests = links.pullRequests.map((pull) => {
    const info = pulls.get(pull.url)
    const icon = <PullRequestIcon state={info?.state} />
    return row(pull.url, icon, info?.title ?? repositoryOf(pull.url), `#${pull.number}`)
  })
  const mark = (provider: Channels.Provider) => <ChannelMark provider={provider} className="text-foreground" />
  const issues = links.issues.map(({ url, kind }) => {
    const path = URL.parse(url)?.pathname ?? ""
    if (kind === "github_issue") return row(url, mark("github"), repositoryOf(url), `#${path.split("/").at(4) ?? ""}`)
    return row(url, mark("linear"), linearKey.exec(path)?.[1] ?? "Linear issue", "Linear")
  })
  const threads = links.threads.map(({ url, provider, place }) => {
    const title = Channels.byId[provider].title
    const label = place ? Channels.label(provider, place) : `${title} thread`
    return row(url, mark(provider), label, title)
  })
  return (
    <>
      {group("Tasks", tasks, (taskId) => void navigate({ to: "/tasks/$taskId", params: { taskId } }))}
      {group("Pull requests", requests)}
      {group("Issues", issues)}
      {group("Threads", threads)}
    </>
  )
}

export function ChatActions(props: {
  sessionId: Session.ID
  archive: { readonly title: string; readonly onArchive: () => Promise<unknown> } | undefined
  onRename?: (() => void) | undefined
}) {
  const [archiving, setArchiving] = useState(false)
  const target = { id: props.sessionId }
  const linked = RouterContext.useRead((api) => api.link.session.links, target)
  const links = linked.data ?? noLinks
  const hasPulls = links.pullRequests.length > 0
  const pulled = RouterContext.useRead((api) => api.link.session.pullRequests, target, { enabled: hasPulls })
  const onOpenChange = (next: boolean) => {
    if (!next) return
    void linked.refetch()
    if (hasPulls) void pulled.refetch()
  }
  const copy = useCopyLink()
  const actions = [
    { label: "Rename chat", icon: <IconPencil />, onClick: props.onRename },
    { label: "Copy link", icon: <IconLink />, onClick: copy && (() => copy(window.location.href)) },
  ].filter((action) => action.onClick !== undefined)
  return (
    <>
      <Dropdown
        root={{ onOpenChange }}
        trigger={<IconButton icon={IconDots} className="text-muted-foreground" aria-label="Chat actions" />}
        align="end"
        className="w-72"
        finalFocus={false}
      >
        <ChatLinks links={links} pulls={pulled.data ?? []} />
        {actions.length ? <DropdownActions items={actions} /> : null}
        {props.archive ? (
          <>
            {actions.length ? <DropdownMenuSeparator /> : null}
            <DropdownMenuGroup>
              <DropdownMenuItem variant="destructive" onClick={() => setArchiving(true)}>
                <IconArchive />
                Archive chat
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : null}
      </Dropdown>
      {props.archive ? (
        <ConfirmDialog
          open={archiving}
          onOpenChange={setArchiving}
          confirmation={{
            title: `Archive “${props.archive.title}”?`,
            description: "It leaves your chat list. Only the API can bring it back.",
            action: "Archive",
          }}
          onConfirm={props.archive.onArchive}
        />
      ) : null}
    </>
  )
}
