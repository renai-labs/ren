import { type ReactNode, useState } from "react"
import { FileDiff } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import {
  IconArrowsVertical,
  IconArrowUpRight,
  IconFileDiff,
  IconFold,
  IconGitBranch,
  IconLayoutColumns,
  IconLayoutRows,
  IconRefresh,
  IconTextWrap,
} from "@tabler/icons-react"
import { AsyncResult } from "effect/reactivity"
import { Button } from "@ren/ui/button"
import { FileToggle, FileTree, prepareTree } from "@ren/ui/file-tree"
import { DiffList } from "@ren/ui/diff-list"
import { ToggleGroup, ToggleGroupItem } from "@ren/ui/toggle-group"
import { Picker } from "../../components/picker.js"
import { Theme } from "../../components/theme.js"
import { diffProps, editsOf, totals, type Change } from "./workspace-edits.js"
import type { PanelRequest } from "./workspace-panel.js"
import { ProjectPicker } from "./project-picker.js"
import type { WorkspaceProject } from "./workspace-project.js"
import { Workspace, WorkspaceEmpty, WorkspacePending } from "../../components/workspace-pending.js"
import { ChatPreferences } from "../../lib/chat-preferences.js"
import { ChatWorkspace } from "../../lib/chat-workspace.js"
import { plural } from "../../lib/format.js"
import { Preference } from "../../lib/preference.js"
import { useRefreshOn, useRevalidate } from "../../lib/use-refresh-on.js"
import { projectView } from "../../lib/use-workspace-files.js"

type Source = "repository" | "edits"

type Focus = Extract<PanelRequest, { kind: "changes" }>
type FileSelection = { onOpenFile: (path: string) => void }

const pending = { icon: <IconFileDiff />, title: "Could not read the changes" }

const refreshBoth = (first: () => void, second: () => void) => () => {
  first()
  second()
}

const selection = <T extends string>(value: T, set: (next: T) => void, ...choices: NoInfer<T>[]) => ({
  size: "sm" as const,
  value: [value],
  onValueChange: ([next]: string[]) => {
    const choice = choices.find((each) => each === next)
    if (choice) set(choice)
  },
})

function Changes(props: FileSelection & { changes: readonly Change[]; empty: string; focus?: Focus | undefined }) {
  const theme = Theme.useTheme().preference
  const [style, setStyle] = Preference.useSetting(ChatPreferences.diffStyle)
  const [wrap, setWrap] = Preference.useSetting(ChatPreferences.diffWrap)
  const [reveal, setReveal] = ChatWorkspace.useView(props.focus, props.focus && { id: props.focus.path })
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  if (props.changes.length === 0)
    return (
      <WorkspaceEmpty title="No changes yet" icon={<IconFileDiff />}>
        {props.empty}
      </WorkspaceEmpty>
    )
  const byPath = new Map(props.changes.map((change) => [change.path, change]))
  const input = prepareTree(props.changes)
  const files = input.paths.flatMap((path) => {
    const change = byPath.get(path)
    if (!change) return []
    return change.views.map((view, index) => {
      const id = index === 0 ? path : `${path}#${index}`
      return Object.assign(diffProps(view), { id, path, key: view.diff.cacheKey, status: change.status })
    })
  })
  const count = plural(props.changes.length, "file")
  const { additions, deletions } = totals(props.changes)
  const toggle = (id: string, options?: { checked: boolean }) =>
    setCollapsed((previous) => Picker.toggleKey(previous, id, options))
  const select = (path: string) => {
    toggle(path, { checked: false })
    setReveal({ id: path })
  }
  const folded = files.every((file) => collapsed.has(file.id))
  const Fold = folded ? IconArrowsVertical : IconFold
  const toggleAll = () => setCollapsed(new Set(folded ? [] : files.map((file) => file.id)))
  return (
    <div className="@container/changes mx-2 mb-4 flex min-h-0 flex-1 overflow-hidden rounded-xl border bg-card">
      <div className="hidden w-52 shrink-0 flex-col border-r @xl/changes:flex">
        <div className="flex h-9 shrink-0 items-center gap-2 px-3 text-xs text-muted-foreground tabular-nums">
          {count}
          <span className="text-chart-2">+{additions}</span>
          <span className="text-chart-4">−{deletions}</span>
        </div>
        <div className="min-h-0 flex-1">
          <FileTree files={props.changes} input={input} selected={reveal?.id} onSelect={select} />
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div {...Workspace.subbar("gap-2 ui-leading-compact tabular-nums")}>
          <span className="@xl/changes:hidden">{count}</span>
          <div className="ml-auto flex items-center gap-1">
            <FileToggle icon={IconTextWrap} label="Wrap long lines" pressed={wrap} onChange={setWrap} />
            <ToggleGroup aria-label="Diff style" {...selection(style, setStyle, "unified", "split")}>
              <ToggleGroupItem value="unified" aria-label="Stacked diff" className="text-muted-foreground">
                <IconLayoutRows />
              </ToggleGroupItem>
              <ToggleGroupItem value="split" aria-label="Split diff" className="text-muted-foreground">
                <IconLayoutColumns />
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={toggleAll}>
            <Fold data-icon="inline-start" />
            {folded ? "Expand all" : "Collapse all"}
          </Button>
        </div>
        <DiffList
          files={files}
          collapsed={collapsed}
          onToggle={toggle}
          diffStyle={style}
          wrap={wrap}
          theme={theme}
          reveal={reveal}
          action={(path) =>
            byPath.get(path)?.status === "deleted" || path.startsWith("/")
              ? null
              : Workspace.action(`Open ${path}`, {
                  children: <IconArrowUpRight />,
                  onClick: () => props.onOpenFile(path),
                })
          }
          className="min-h-0 flex-1 overflow-auto overscroll-contain"
        />
      </div>
    </div>
  )
}

function ChangeFrame({ picker, refresh, children }: { picker: ReactNode; refresh?: () => void; children: ReactNode }) {
  return (
    <div className={Workspace.pane}>
      <div className="@container/bar hidden h-10 shrink-0 items-center gap-2 px-3 has-[>div>*]:flex">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">{picker}</div>
        <div className="flex shrink-0 items-center gap-1">
          {refresh && Workspace.action("Refresh changes", { children: <IconRefresh />, onClick: refresh })}
        </div>
      </div>
      {children}
    </div>
  )
}

type Repository = { view: ReturnType<typeof projectView>; version: number; refresh: () => void }

function RepositoryChanges(props: Repository & FileSelection & { picker: ReactNode }) {
  const diff = ChatReact.useVcsDiff({ ...props.view, mode: "working" })
  useRevalidate(props.version, diff)
  const changes = AsyncResult.isSuccess(diff.result)
    ? diff.result.value.map((file) => ({ ...file, path: file.file, views: [FileDiff.normalize(file)] }))
    : undefined
  return (
    <ChangeFrame picker={props.picker} refresh={refreshBoth(props.refresh, diff.refresh)}>
      {changes ? (
        <Changes
          changes={changes}
          onOpenFile={props.onOpenFile}
          empty="The repository has no changes since its last commit."
        />
      ) : (
        <WorkspacePending {...pending} result={diff.result} onRetry={diff.refresh} />
      )}
    </ChangeFrame>
  )
}

export function ChangesTab(props: WorkspaceProject.Scope & FileSelection & { request: PanelRequest | undefined }) {
  const { projects, root, messages, request, onOpenFile } = props
  const focus = request?.kind === "changes" ? request : undefined
  const view = projectView(root, projects)
  const vcs = ChatReact.useVcs(view)
  // oxlint-disable-next-line ren/no-comments -- Any finished tool call may have changed the files, a shell command included, so each one reads the repository again.
  const edits = editsOf(messages)
  useRefreshOn(edits.version, refreshBoth(vcs.refresh, projects.refresh))
  const repository = AsyncResult.isSuccess(vcs.result) && vcs.result.value.provider ? vcs.result.value : undefined
  const [source, setSource] = ChatWorkspace.useView<Source>(focus, focus ? "edits" : "repository")
  if (AsyncResult.isInitial(vcs.result))
    return <WorkspacePending {...pending} result={vcs.result} onRetry={vcs.refresh} />
  const picker = (
    <>
      <ProjectPicker projects={projects} />
      {repository ? (
        <ToggleGroup {...selection(source, setSource, "repository", "edits")}>
          <ToggleGroupItem value="repository">Repository</ToggleGroupItem>
          <ToggleGroupItem value="edits">Ren’s edits</ToggleGroupItem>
        </ToggleGroup>
      ) : null}
      {repository?.branch.current ? (
        <span className="hidden min-w-0 items-center gap-1 text-xs text-muted-foreground @md/bar:flex">
          <IconGitBranch className="size-3.5 shrink-0" />
          <span className="truncate font-mono">{repository.branch.current}</span>
        </span>
      ) : null}
    </>
  )
  if (repository && source === "repository") {
    const repo = { view, version: edits.version, refresh: vcs.refresh }
    return <RepositoryChanges {...repo} picker={picker} onOpenFile={(path) => onOpenFile(projects.current + path)} />
  }
  const empty = "Files Ren creates or edits in this chat show up here as diffs."
  return (
    <ChangeFrame picker={picker}>
      <Changes changes={edits.changes()} empty={empty} focus={focus} onOpenFile={onOpenFile} />
    </ChangeFrame>
  )
}
