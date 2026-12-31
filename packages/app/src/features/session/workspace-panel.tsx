import { useState, type ReactNode } from "react"
import { WorkspaceTabs, type PreviewRequests } from "@ren/chat"
import type { SessionHandInfo } from "@ren/client"
import type { Preview } from "@ren/schema/preview"
import type { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import { IconArrowsDiagonal, IconArrowsDiagonalMinimize2, IconLayoutSidebarRight, IconPlus } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { FileIcon } from "@ren/ui/file-icon"
import { Tabs, TabsContent } from "@ren/ui/tabs"
import { FileName } from "@ren/util/file-name"
import { revealIn, type Expansion } from "../../lib/use-workspace-files.js"
import { ChatWorkspace } from "../../lib/chat-workspace.js"
import { usePreviewArrival } from "../../lib/use-preview-arrival.js"
import { useRequestArrival } from "../../lib/use-request-arrival.js"
import type { ShellReport } from "./activity-work.js"
import { PlatformIcon, PlatformTab } from "./platform-tab.js"
import { PreviewIcon } from "./preview-state.js"
import { PreviewTab } from "./preview-tab.js"
import { QuickActions } from "./quick-actions.js"
import { useChangedFiles } from "./use-changed-files.js"
import { usePreviews } from "./use-previews.js"
import { ActivityTab } from "./workspace-activity.js"
import { ChangesTab } from "./workspace-changes.js"
import { FilesTab } from "./workspace-files.js"
import { NewTab } from "./workspace-new-tab.js"
import { WorkspaceProject } from "./workspace-project.js"
import { BrowserTab } from "./workspace-streams.js"
import { WorkspaceTabBar, type TabFace } from "./workspace-tab-bar.js"
import { TerminalTab } from "./workspace-terminal.js"

type DriveTarget = { readonly spaceId: string | undefined; readonly file: SessionMessage.DriveFile }

export type PanelTarget =
  | { readonly kind: "terminal"; readonly folder?: string }
  | {
      readonly kind: "files"
      readonly path: string
      readonly line?: number | undefined
      readonly drive?: DriveTarget | undefined
    }
  | { readonly kind: "changes"; readonly path: string }
  | { readonly kind: "activity"; readonly turn?: string; readonly shell?: ShellReport }
  | { readonly kind: "browser" }
  | { readonly kind: "preview"; readonly previewID: Preview.ID; readonly name: string }

export type PanelRequest = PanelTarget & { readonly id: string }

export interface FileTarget {
  readonly path: string
  readonly preview: boolean
  readonly line?: number | undefined
  readonly drive?: DriveTarget | undefined
}

const platformOf = (preview: Preview.Info) => (preview.kind === "artifact" ? undefined : preview.kind)

const kindIcons = new Map<WorkspaceTabs.Kind, ReactNode>([
  ["new", <IconPlus key="new" />],
  ...QuickActions.all.map((each) => [each.kind, <each.icon key={each.kind} />] as const),
])

const drivePrefix = "drive:"

const driveKey = (file: SessionMessage.DriveFile) => `${drivePrefix}${file.path}`

const isDrive = (tab: WorkspaceTabs.Tab) => tab.file?.path.startsWith(drivePrefix) === true

const withoutDrive = (saved: WorkspaceTabs.Saved): WorkspaceTabs.Saved => ({
  ...saved,
  tabs: saved.tabs.filter((tab) => !tab.file?.path.startsWith(drivePrefix)),
})

const folderOf = (path: string) => path.split("/").slice(0, -1).join("/")

const isFor = <K extends PanelRequest["kind"]>(
  request: PanelRequest | undefined,
  kind: K,
): request is Extract<PanelRequest, { kind: K }> => request?.kind === kind

const terminalFolder = (request: PanelRequest | undefined) => (isFor(request, "terminal") ? request.folder : undefined)

interface Shared {
  readonly root: Session.ID
  readonly messages: ReadonlyArray<SessionMessage.Info>
  readonly projects: WorkspaceProject.Projects
  readonly expansion: Expansion
  readonly running: boolean
  readonly shown: boolean
  readonly browserIds: ReadonlyArray<string>
  readonly onOpenFile: (path: string, options: { readonly pin: boolean }) => void
  readonly onChanges: () => void
  readonly onMention: ((path: string) => void) | undefined
  readonly onTerminal: (folder: string) => void
}

function TabBody(props: {
  tab: WorkspaceTabs.Tab
  request: PanelRequest | undefined
  file: FileTarget | undefined
  shared: Shared
  onClose: () => void
}) {
  const request = props.request
  const shared = props.shared
  switch (props.tab.kind) {
    case "changes":
      return (
        <ChangesTab
          root={shared.root}
          messages={shared.messages}
          request={request}
          projects={shared.projects}
          onOpenFile={(path) => shared.onOpenFile(path, { pin: true })}
        />
      )
    case "activity":
      return (
        <ActivityTab
          root={shared.root}
          messages={shared.messages}
          request={isFor(request, "activity") ? request : undefined}
          running={shared.running}
        />
      )
    case "browser":
      return shared.shown ? <BrowserTab root={shared.root} ids={shared.browserIds} running={shared.running} /> : null
    case "files":
      return (
        <FilesTab
          root={shared.root}
          messages={shared.messages}
          file={props.file}
          projects={shared.projects}
          expansion={shared.expansion}
          onOpen={shared.onOpenFile}
          onChanges={shared.onChanges}
          onClose={props.onClose}
          onMention={shared.onMention}
          onTerminal={shared.onTerminal}
        />
      )
    case "terminal":
      return <TerminalTab root={shared.root} focus={request?.id} folder={terminalFolder(request)} />
    case "new":
    case "platform":
    case "preview":
      return null
  }
}

function PanelControls(props: { expanded: boolean; onExpand: (isExpanded: boolean) => void; onClose: () => void }) {
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground"
        aria-label={props.expanded ? "Restore layout" : "Expand workspace"}
        onClick={() => props.onExpand(!props.expanded)}
      >
        {props.expanded ? <IconArrowsDiagonalMinimize2 /> : <IconArrowsDiagonal />}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground"
        aria-label="Close panel"
        onClick={props.onClose}
      >
        <IconLayoutSidebarRight stroke={2.25} />
      </Button>
    </>
  )
}

export function WorkspacePanel(props: {
  root: Session.ID
  hand: SessionHandInfo | undefined
  saved: ChatWorkspace.Panel
  request: PanelRequest | undefined
  messages: ReadonlyArray<SessionMessage.Info>
  browserIds: ReadonlyArray<string>
  shown: boolean
  expanded: boolean
  narrow: boolean
  running: boolean
  requests: ReadonlyArray<PreviewRequests.Open>
  chatButton: ReactNode
  onShowInChat: (request: PreviewRequests.Open | undefined) => void
  onExpand: (isExpanded: boolean) => void
  onClose: () => void
  onArrival: () => void
  onOpenChild: (id: Session.ID) => void
  onMention: ((path: string) => void) | undefined
}) {
  const [state, setState] = useState(() => WorkspaceTabs.restore(props.saved))
  const [requests, setRequests] = useState<ReadonlyMap<string, PanelRequest>>(() => new Map())
  const [drives, setDrives] = useState<ReadonlyMap<string, DriveTarget>>(() => new Map())
  const [handled, setHandled] = useState(() => props.request?.id)
  const [expanded, setExpanded] = useState(props.saved.expanded)
  const [chosen, setChosen] = useState(props.saved.chosen)
  const projects = WorkspaceProject.useProjects(props.root, props.messages, { chosen, onChosen: setChosen })
  const read = usePreviews(props.root, { isSeen: props.shown })
  const previews = new Map<string, Preview.Info>(read.previews.map((preview) => [preview.id, preview]))
  const current = WorkspaceTabs.active(state)
  ChatWorkspace.useSavePanel(props.root, {
    ...withoutDrive(WorkspaceTabs.save(state)),
    expanded,
    ...(chosen && { chosen }),
  })
  usePreviewArrival(read, (preview) => {
    const platform = platformOf(preview)
    if (WorkspaceTabs.waiting(state, platform) || WorkspaceTabs.canShow(state, preview.id)) {
      setState(WorkspaceTabs.open(state, { kind: "preview", previewID: preview.id, name: preview.name, platform }))
      props.onArrival()
    }
  })
  useRequestArrival(props.requests, (request) => {
    if (!WorkspaceTabs.isEmpty(state)) return
    setState(WorkspaceTabs.open(state, { kind: "platform", platform: request.question.platform }))
    props.onArrival()
  })
  const open = (resource: WorkspaceTabs.Resource, options: { kept?: boolean; request?: PanelRequest } = {}) => {
    const next = WorkspaceTabs.open(state, resource, { isKept: options.kept === true })
    setState(next)
    if (options.request) setRequests(new Map([...requests, [next.active, options.request]]))
  }
  const openFile = (
    path: string,
    options: { readonly pin: boolean; readonly line?: number; readonly drive?: DriveTarget },
  ) => {
    if (options.drive) setDrives(new Map([...drives, [path, options.drive]]))
    open({ kind: "files", file: { path, line: options.line } }, { kept: options.pin })
  }
  const openActivity = () => open({ kind: "activity" }, { request: { kind: "activity", id: crypto.randomUUID() } })
  const openQuick = (kind: QuickActions.Kind) => {
    if (kind === "activity") return openActivity()
    return open(kind === "terminal" ? { kind, isAnother: true } : { kind })
  }
  const openPath = (typed: string, line: number | undefined) => {
    const path = typed.trim().replace(/^\/+/u, "")
    if (path) {
      setExpanded((previous) => revealIn(previous, path))
      projects.reveal(path)
    }
    if (!path || path.endsWith("/")) return open({ kind: "files" })
    return openFile(path, { pin: false, ...(line && { line }) })
  }
  const openRequest = (request: PanelRequest) => {
    if (request.kind === "preview") return open(request)
    if (request.kind !== "files") return open({ kind: request.kind }, { request })
    if (request.drive) return openFile(driveKey(request.drive.file), { pin: true, drive: request.drive })
    return openPath(request.path, request.line)
  }
  if (props.request && props.request.id !== handled) {
    setHandled(props.request.id)
    openRequest(props.request)
  }
  const close = (ids: ReadonlyArray<string>) => setState(WorkspaceTabs.close(state, ids))
  const faceOf = (tab: WorkspaceTabs.Tab): TabFace => {
    if (tab.kind === "preview") {
      const preview = previews.get(tab.previewID ?? "")
      return {
        label: preview?.name ?? tab.label,
        title: preview?.address,
        icon: <PreviewIcon preview={preview} />,
      }
    }
    if (tab.kind === "platform") return { label: tab.label, icon: <PlatformIcon platform={tab.platform} /> }
    if (!tab.file) return { label: tab.label, icon: kindIcons.get(tab.kind) }
    const name = drives.get(tab.file.path)?.file.name ?? FileName.base(tab.file.path)
    return { label: name, title: isDrive(tab) ? name : tab.file.path, icon: <FileIcon name={name} /> }
  }
  const placeOf = (tab: WorkspaceTabs.Tab) => {
    if (tab.kind === "terminal") return terminalFolder(requests.get(tab.id))
    return tab.file && !isDrive(tab) ? folderOf(tab.file.path) : undefined
  }
  const fileOf = (tab: WorkspaceTabs.Tab): FileTarget | undefined =>
    tab.file && {
      path: tab.file.path,
      preview: tab.isTemporary,
      line: tab.file.line,
      drive: drives.get(tab.file.path),
    }
  const shared: Shared = {
    root: props.root,
    messages: props.messages,
    projects,
    expansion: { expanded, setExpanded },
    running: props.running,
    shown: props.shown,
    browserIds: props.browserIds,
    onOpenFile: openFile,
    onChanges: () => open({ kind: "changes" }),
    onMention: props.onMention,
    onTerminal: (folder) =>
      open({ kind: "terminal" }, { request: { kind: "terminal", folder, id: crypto.randomUUID() } }),
  }
  const requestOf = new Map(props.requests.map((request) => [request.question.platform, request]))
  const others = state.tabs.filter((tab) => tab.kind !== "new")
  const bodies = state.tabs.filter((tab) => tab.kind !== "files" || tab.id === current?.id)
  return (
    <aside aria-label="Workspace" className="flex size-full min-w-0 flex-col">
      <Tabs
        value={state.active}
        onValueChange={(value: string) => setState(WorkspaceTabs.select(state, value))}
        className="min-h-0 flex-1 gap-0"
      >
        <WorkspaceTabBar state={state} faceOf={faceOf} narrow={props.narrow} shown={props.shown} onChange={setState}>
          {props.narrow ? null : (
            <>
              {props.chatButton}
              <PanelControls expanded={props.expanded} onExpand={props.onExpand} onClose={props.onClose} />
            </>
          )}
        </WorkspaceTabBar>
        {bodies.map((tab) => (
          <TabsContent
            key={tab.kind === "files" ? "files" : `${tab.kind}:${tab.id}`}
            value={tab.id}
            keepMounted={tab.kind === "preview"}
            className="@container-size/tab flex min-h-0 flex-col"
          >
            {tab.kind === "new" ? (
              <NewTabBody
                root={props.root}
                hand={props.hand}
                messages={props.messages}
                projects={projects}
                previews={read.previews}
                openTabs={others
                  .filter((each) => each.kind !== "preview")
                  .map((each) => {
                    const face = faceOf(each)
                    return { tab: each, label: face.label, icon: face.icon, place: placeOf(each) }
                  })}
                reopenable={WorkspaceTabs.canReopen(state)}
                onQuick={openQuick}
                onPreview={(preview) => open({ kind: "preview", previewID: preview.id, name: preview.name })}
                onPlatform={(platform) => open({ kind: "platform", platform })}
                onFile={(path) => openFile(path, { pin: false })}
                onSelect={(id) => setState(WorkspaceTabs.select(WorkspaceTabs.close(state, [tab.id]), id))}
                onReopen={() => setState(WorkspaceTabs.reopen(state))}
                onCloseAll={() => close(state.tabs.map((each) => each.id))}
                onOpenChild={props.onOpenChild}
              />
            ) : null}
            {tab.kind === "platform" && tab.platform ? (
              <PlatformTab
                platform={tab.platform}
                request={requestOf.get(tab.platform)}
                running={props.running}
                onShowInChat={props.onShowInChat}
              />
            ) : null}
            {tab.kind === "preview" ? (
              <PreviewTab
                root={props.root}
                preview={previews.get(tab.previewID ?? "")}
                isActive={tab.id === state.active}
                panelOpen={props.shown}
                onClose={() => close([tab.id])}
              />
            ) : null}
            <TabBody
              tab={tab}
              request={requests.get(tab.id)}
              file={fileOf(tab)}
              shared={shared}
              onClose={() => close([tab.id])}
            />
          </TabsContent>
        ))}
      </Tabs>
    </aside>
  )
}

function NewTabBody(
  props: Omit<Parameters<typeof NewTab>[0], "changedFiles"> & {
    messages: ReadonlyArray<SessionMessage.Info>
    projects: WorkspaceProject.Projects
  },
) {
  const { messages, projects, ...rest } = props
  return <NewTab {...rest} changedFiles={useChangedFiles(props.root, { messages, projects })} />
}
