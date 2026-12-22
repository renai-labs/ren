import { useState } from "react"
import {
  IconArrowsDiagonal,
  IconArrowsDiagonalMinimize2,
  IconFileDiff,
  IconFiles,
  IconLayoutSidebarRight,
  IconPlus,
  IconTerminal2,
  IconTimeline,
  IconWorld,
  IconX,
} from "@tabler/icons-react"
import { Button, IconButton } from "@ren/ui/button"
import { Command, CommandEmpty, CommandInput, CommandList } from "@ren/ui/command"
import { FileIcon } from "@ren/ui/file-icon"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@ren/ui/tabs"
import { FileName } from "@ren/util/file-name"
import { cn } from "cn"
import { Picker } from "../../components/picker.js"
import { Workspace } from "../../components/workspace-pending.js"
import { ChangesTab } from "./workspace-changes.js"
import { ActivityTab, type ShellReport } from "./workspace-activity.js"
import { FilesTab } from "./workspace-files.js"
import { WorkspaceProject } from "./workspace-project.js"
import { ChatWorkspace } from "../../lib/chat-workspace.js"
import { BrowserTab } from "./workspace-streams.js"
import { TerminalTab } from "./workspace-terminal.js"

type Kind = ChatWorkspace.Tab["kind"]

const byKind = {
  browser: { name: "Browser", description: "See the pages Ren opens", Icon: IconWorld },
  files: { name: "Files", description: "Browse files in this workspace", Icon: IconFiles },
  changes: { name: "Changes", description: "See what changed in this workspace", Icon: IconFileDiff },
  activity: { name: "Activity", description: "See every step Ren took in this chat", Icon: IconTimeline },
  terminal: { name: "Terminal", description: "Run commands in this chat’s environment", Icon: IconTerminal2 },
}

const kinds = ChatWorkspace.Kind.literals.map((id) => {
  const kind = byKind[id]
  return { id, ...kind, value: kind.name, icon: <kind.Icon className="text-muted-foreground" /> }
})

export type PanelTarget =
  | { readonly kind: "terminal"; readonly folder?: string }
  | ({ readonly kind: "files" } & Omit<ChatWorkspace.FileTarget, "preview">)
  | { readonly kind: "changes"; readonly path: string }
  | { readonly kind: "activity"; readonly turn?: string; readonly shell?: ShellReport }
  | { readonly kind: "browser" }

export type PanelRequest = PanelTarget & { readonly id: string }

type OpenTab = ChatWorkspace.Tab & { readonly request?: PanelRequest | undefined }
type FileOptions = Pick<ChatWorkspace.FileTarget, "line" | "drive"> & { pin: boolean }

function Launcher(props: { onPick: (kind: Kind) => void }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <ul className="flex w-full max-w-80 flex-col">
        {kinds.map((each) => (
          <li key={each.id}>
            <Button
              variant="ghost"
              aria-label={`${each.name}: ${each.description}`}
              onClick={() => props.onPick(each.id)}
              className="h-auto w-full items-start justify-start gap-3 px-3 py-2.5 text-left font-normal whitespace-normal active:not-aria-[haspopup]:scale-[0.99] motion-reduce:active:not-aria-[haspopup]:scale-100"
            >
              <each.Icon className="mt-0.5 text-muted-foreground" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm">{each.name}</span>
                <span className="text-xs text-muted-foreground">{each.description}</span>
              </span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function WorkspacePanel(
  props: WorkspaceProject.Chat & {
    saved: ChatWorkspace.Panel
    request: PanelRequest | undefined
    browserIds: ReadonlyArray<string>
    open: boolean
    maximized: boolean
    onMaximize: (maximized: boolean) => void
    onClose: () => void
    onMention: ((path: string) => void) | undefined
    running: boolean
  },
) {
  const [panel, setPanel] = useState<{ tabs: readonly OpenTab[]; active?: string | undefined }>(props.saved)
  const { tabs } = panel
  const activate = (active: string) => setPanel((previous) => ({ tabs: previous.tabs, active }))
  const current = tabs.find((tab) => tab.id === panel.active) ?? tabs.at(-1)
  const { projects, expansion, chosen } = WorkspaceProject.useProjects(props, props.saved)
  ChatWorkspace.useSavePanel(props.root, { tabs, active: current?.id, expanded: expansion.expanded, chosen })
  const find = (accept: (tab: OpenTab) => boolean) => (current && accept(current) ? current : tabs.find(accept))
  const show = (kind: Kind, existing?: OpenTab, patch?: Pick<OpenTab, "file" | "request">) => {
    if (existing && !patch) return activate(existing.id)
    const base = byKind[kind].name
    let label = base
    if (!existing && kind === "terminal") {
      const used = new Set(tabs.filter((tab) => tab.kind === kind).map((tab) => tab.label))
      for (let next = 2; used.has(label); next++) label = `${base} ${next}`
    }
    const tab = { ...(existing ?? { id: crypto.randomUUID(), kind, label }), ...patch }
    setPanel({ active: tab.id, tabs: existing ? tabs.with(tabs.indexOf(existing), tab) : [...tabs, tab] })
  }
  const pick = (kind: Kind, request?: PanelRequest) => {
    const existing = !request && kind === "terminal" ? undefined : find((tab) => tab.kind === kind)
    const focus = request ?? (kind === "activity" ? { kind, id: crypto.randomUUID() } : undefined)
    show(kind, existing, focus && { request: focus })
  }
  const openFile = (path: string, { pin, drive, line }: FileOptions) => {
    const same = tabs.find((tab) => tab.file?.path === path)
    const target = same ?? find((tab) => tab.kind === "files" && (tab.file?.preview ?? tab === current))
    const preview = !pin && same?.file?.preview !== false
    show("files", target, { file: { path, preview, drive, ...(line && { line }) } })
  }
  const pin = (path: string, drive?: ChatWorkspace.DriveTarget) => openFile(path, { pin: true, drive })
  ChatWorkspace.useRequest(props.request, (request) => {
    if (request.kind !== "files") return pick(request.kind, request)
    if (request.drive) return pin(`drive:${request.drive.file.path}`, request.drive)
    const path = request.path.trim().replace(/^\/+/u, "")
    if (path) projects.reveal(path)
    if (!path || path.endsWith("/")) return pick("files")
    openFile(path, { pin: false, line: request.line })
  })
  const close = (tab: OpenTab) => {
    const index = tabs.indexOf(tab)
    const next = tabs.toSpliced(index, 1)
    setPanel({ tabs: next, active: current === tab ? (next[index] ?? next.at(-1))?.id : current?.id })
  }
  const chat = { root: props.root, messages: props.messages, running: props.running, projects }
  const renderTab = (tab: OpenTab) => {
    const request = tab.request
    switch (tab.kind) {
      case "changes":
        return <ChangesTab {...chat} request={request} onOpenFile={pin} />
      case "activity":
        return <ActivityTab {...chat} request={request?.kind === "activity" ? request : undefined} />
      case "browser":
        return props.open ? <BrowserTab root={props.root} ids={props.browserIds} running={props.running} /> : null
      case "files":
        return (
          <FilesTab
            {...chat}
            expansion={expansion}
            file={tab.file}
            onOpen={openFile}
            onChanges={() => pick("changes")}
            onClose={() => close(tab)}
            onMention={props.onMention}
            onTerminal={(folder) => pick("terminal", { kind: "terminal", folder, id: crypto.randomUUID() })}
          />
        )
      case "terminal": {
        const folder = request?.kind === "terminal" ? request.folder : undefined
        return <TerminalTab root={props.root} focus={request?.id} folder={folder} />
      }
    }
  }

  return (
    <aside
      aria-label="Workspace"
      data-slot="workspace-panel"
      className="flex size-full min-w-0 flex-col bg-(--ui-panel)"
    >
      <Tabs value={current?.id ?? ""} onValueChange={activate} className="min-h-0 flex-1 gap-0">
        <div
          data-slot="workspace-bar"
          className="flex h-(--ui-header) shrink-0 items-center gap-(--ui-space-xs) border-b border-(--ui-line) px-(--ui-gutter)"
        >
          <TabsList className="min-w-0 shrink scrollbar-none justify-start overflow-x-auto overscroll-contain">
            {tabs.map((tab) => {
              const TabIcon = byKind[tab.kind].Icon
              const label = tab.file ? (tab.file.drive?.file.name ?? FileName.base(tab.file.path)) : tab.label
              return (
                <span key={tab.id} data-slot="workspace-tab" className="group/tab relative flex shrink-0">
                  <TabsTrigger
                    value={tab.id}
                    title={tab.file?.path}
                    onDoubleClick={() => tab.file?.preview && pin(tab.file.path, tab.file.drive)}
                    onAuxClick={(event) => event.button === 1 && close(tab)}
                    className={cn("flex-none [&_svg]:text-muted-foreground", tab.file?.preview && "italic")}
                  >
                    {tab.file ? <FileIcon name={label} /> : <TabIcon />}
                    <span className="truncate">{label}</span>
                  </TabsTrigger>
                  <IconButton
                    icon={IconX}
                    aria-label={`Close ${label}`}
                    data-workspace-part="close-tab"
                    onClick={() => close(tab)}
                    className="absolute top-1/2 right-(--ui-space-xs) -translate-y-1/2 opacity-0 transition-[color,background-color,opacity] group-hover/tab:opacity-100 focus-visible:opacity-100 group-has-[[data-active]]/tab:opacity-100"
                  />
                </span>
              )
            })}
          </TabsList>
          <Picker.Popup
            trigger={Workspace.action("Open a tab")}
            className="w-60 p-0"
            onChange={pick}
            content={(select) => (
              <Command className="[&_[data-slot=command-item][data-selected=true]>svg]:text-muted-foreground">
                <CommandInput placeholder="Search" />
                <CommandList>
                  <CommandEmpty>Nothing found</CommandEmpty>
                  <Picker.Group choices={kinds} value="" onSelect={(each) => select(each.id)} />
                </CommandList>
              </Command>
            )}
          >
            <IconPlus />
          </Picker.Popup>
          {Workspace.action(props.maximized ? "Restore panel" : "Maximize panel", {
            className: "ml-auto shrink-0",
            onClick: () => props.onMaximize(!props.maximized),
            children: props.maximized ? <IconArrowsDiagonalMinimize2 /> : <IconArrowsDiagonal />,
          })}
          {Workspace.action("Close panel", {
            className: "shrink-0",
            onClick: props.onClose,
            children: <IconLayoutSidebarRight stroke={2.25} />,
          })}
        </div>
        {tabs.length === 0 ? <Launcher onPick={pick} /> : null}
        {tabs
          .filter((tab) => tab.kind !== "files" || tab === current)
          .map((tab) => (
            <TabsContent key={tab.kind === "files" ? "files" : tab.id} value={tab.id} className="flex min-h-0 flex-col">
              {renderTab(tab)}
            </TabsContent>
          ))}
      </Tabs>
    </aside>
  )
}
