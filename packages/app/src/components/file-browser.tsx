import { createContext, lazy, startTransition, Suspense, use, useEffect, useState, type ReactNode } from "react"
import { type FileTabs, Mentions } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import type { FileSystem } from "@ren/schema/file-system"
import type { Session } from "@ren/schema/session"
import {
  IconDots,
  IconFile,
  IconFileDiff,
  IconFiles,
  IconFolder,
  IconLayoutSidebar,
  IconMarkdown,
} from "@tabler/icons-react"
import { AsyncResult } from "effect/reactivity"
import { Button } from "@ren/ui/button"
import { BreadcrumbLink, BreadcrumbPage } from "@ren/ui/breadcrumb"
import { Dropdown, DropdownActions, DropdownChoices, DropdownMenuGroup, DropdownMenuLabel } from "@ren/ui/dropdown-menu"
import { FileIcon } from "@ren/ui/file-icon"
import { ancestorsOf, FileExplorer, FileHeader, FileToggle, folderOf, TreeAction } from "@ren/ui/file-tree"
import { usePaneSize } from "@ren/ui/resize-handle"
import { Spinner } from "@ren/ui/spinner"
import { FileName } from "@ren/util/file-name"
import { cn } from "cn"
import { ChatPreferences } from "../lib/chat-preferences.js"
import { Preference } from "../lib/preference.js"
import { Bytes } from "@ren/util/bytes"
import { useCopy } from "../lib/use-copy.js"
import { relativePath, type useWorkspaceFiles } from "../lib/use-workspace-files.js"
import { Breadcrumb } from "./breadcrumb.js"
import { Theme } from "./theme.js"
import { Workspace, WorkspaceEmpty, WorkspacePending } from "./workspace-pending.js"

type FileTree = Omit<ReturnType<typeof useWorkspaceFiles>, "root" | "opened" | "setQuery"> & {
  readonly root: AsyncResult.AsyncResult<{ readonly entries: ReadonlyArray<unknown> }, unknown> | undefined
  readonly opened: readonly string[]
  readonly setQuery: (query: string) => void
}

interface FileRead {
  readonly result: AsyncResult.AsyncResult<FileSystem.Content, unknown>
  readonly refresh: () => void
}

const Markdown = lazy(() => import("./markdown.js").then((module) => ({ default: module.Markdown })))
const loadFileView = () => import("@ren/ui/file-view")

const FileView = lazy(() => loadFileView().then((module) => ({ default: module.FileView })))

export interface Browse {
  readonly root: Session.ID
  readonly onOpen: (path: string) => void
}

const siblingLimit = 200

type Location = { path: string; browse?: Browse | undefined; onFolder: (folder: string) => void }

function Siblings({ path, browse, onFolder }: Location & { browse: Browse }) {
  const folder = folderOf(path)
  const { result } = ChatReact.useFolder({ root: browse.root, path: folder })
  if (!AsyncResult.isSuccess(result))
    return (
      <div className="flex justify-center p-2 text-muted-foreground">
        {AsyncResult.isFailure(result) ? (
          <span className="text-xs">Could not list {folder || "the folder"}</span>
        ) : (
          <Spinner />
        )}
      </div>
    )
  const entries = result.value.entries.filter((entry) => FileName.base(entry.path) !== ".git")
  const choices = entries.slice(0, siblingLimit).map(({ path: value, type }) => {
    const name = FileName.base(value)
    const icon = type === "directory" ? IconFolder : <FileIcon name={name} />
    return { value, icon, label: <span className="truncate">{name}</span> }
  })
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel className="truncate">{folder || "Chat folder"}</DropdownMenuLabel>
      <DropdownChoices
        value={path}
        choices={choices}
        onChange={(value) => (value.endsWith("/") ? onFolder(value) : browse.onOpen(value))}
      />
      {entries.length > siblingLimit ? (
        <DropdownMenuLabel className="font-normal">
          {entries.length - siblingLimit} more in the file tree
        </DropdownMenuLabel>
      ) : null}
    </DropdownMenuGroup>
  )
}

function Crumbs({ path, browse, onFolder }: Location) {
  const crumb = (item: string, current?: "page") => {
    const title = FileName.base(item)
    if (current && !browse) return <BreadcrumbPage className="truncate text-xs">{title}</BreadcrumbPage>
    const name = <span className="truncate">{title}</span>
    const color = browse && (current ? "text-foreground" : "text-muted-foreground")
    const className = cn("h-6 min-w-0 shrink px-1.5 text-xs font-normal", color)
    const button = { title, className, variant: "ghost", size: "sm", "aria-current": current } as const
    if (!browse) {
      const link = <Button {...button} onClick={() => onFolder(item)} />
      return <BreadcrumbLink render={link}>{name}</BreadcrumbLink>
    }
    return (
      <Dropdown trigger={<Button {...button} />} label={name} className="max-h-80 w-64">
        <Siblings path={item} browse={browse} onFolder={onFolder} />
      </Dropdown>
    )
  }
  const folders = ancestorsOf(path).map((key) => ({
    key,
    content: crumb(key),
    className: "@max-sm/file-pane:hidden data-[slot=breadcrumb-item]:min-w-8 data-[slot=breadcrumb-item]:shrink-10",
  }))
  return (
    <div className="flex min-w-0 items-center gap-1">
      {use(TreeToggle)}
      <Breadcrumb.Root ancestors={folders}>{crumb(path, "page")}</Breadcrumb.Root>
    </div>
  )
}

function FileFallback({ path, file }: { path: string; file?: FileSystem.Content }) {
  const name = FileName.base(path)
  if (file?.mime.startsWith("image/") && !file.truncated && file.encoding === "base64")
    return (
      <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto overscroll-contain p-4">
        <img
          src={`data:${file.mime};base64,${file.content}`}
          alt={name}
          className="max-w-full rounded-md border bg-muted object-contain"
        />
      </div>
    )
  return (
    <WorkspaceEmpty
      icon={<FileIcon name={name} mime={file?.mime} />}
      iconClassName="[&_svg]:size-6"
      title={file ? "No preview" : `No file at ${path}`}
    >
      {file ? `This file is not text (${file.mime}).` : "It may have been moved or deleted."}
    </WorkspaceEmpty>
  )
}

type Mention = { onMention: ((path: string) => void) | undefined }
type RowMenu = BrowserActions & { path: string; close: () => void }

function FileMenu(props: RowMenu | (Mention & { file: FileSystem.Content })) {
  const copy = useCopy()
  const { onMention } = props
  const path = "close" in props ? props.path : props.file.path
  const copyPath = { label: "Copy path", onClick: copy && (() => copy(path, "Path copied")) }
  const mention = { label: "Mention in prompt", onClick: onMention && (() => onMention(path)) }
  if ("close" in props) {
    const { onOpen, onTerminal } = props
    const directory = path.endsWith("/")
    const open = { label: "Open", onClick: () => onOpen(path, { pin: false }) }
    const folder = directory ? path : folderOf(path)
    const terminal = { label: "Reveal in terminal", onClick: onTerminal && (() => onTerminal(folder)) }
    const actions = directory ? [copyPath, terminal] : [open, copyPath, mention, terminal]
    const item = { variant: "ghost", size: "sm", role: "menuitem", className: "justify-start font-normal" } as const
    return actions.map(({ label, onClick }) => {
      if (!onClick) return null
      const select = () => {
        props.close()
        onClick()
      }
      return (
        <Button key={label} {...item} onClick={select}>
          {label}
        </Button>
      )
    })
  }
  const file = props.file
  const text = file.encoding === "utf8"
  const download = () => {
    const content = text ? file.content : Uint8Array.from(atob(file.content), (char) => char.charCodeAt(0))
    const link = document.createElement("a")
    link.href = URL.createObjectURL(new Blob([content], { type: file.mime }))
    link.download = FileName.base(path)
    link.click()
    URL.revokeObjectURL(link.href)
  }
  const actions = [
    copyPath,
    { label: "Copy contents", onClick: copy && text ? () => copy(file.content, "Contents copied") : undefined },
    { label: "Download", onClick: file.truncated ? undefined : download },
    mention,
  ]
  return (
    <Dropdown trigger={Workspace.action("Open in")} label={<IconDots />} align="end" className="w-48">
      <DropdownActions items={actions}>
        <DropdownMenuLabel className="font-normal tabular-nums">{Bytes.format(file.size)}</DropdownMenuLabel>
      </DropdownActions>
    </Dropdown>
  )
}

const TreeToggle = createContext<ReactNode>(null)

type FileProps = Omit<Location, "path"> & Mention & { read: FileRead; tab: FileTabs.Tab }

export function OpenFile({ read, tab, onMention, ...location }: FileProps) {
  const result = read.result
  const path = tab.path
  if (AsyncResult.isFailure(result))
    return (
      <WorkspacePending
        result={result}
        icon={<IconFile />}
        title="Could not open the file"
        onRetry={read.refresh}
        notFound={<FileFallback path={path} />}
      />
    )
  const file = AsyncResult.isSuccess(result) ? result.value : undefined
  const breadcrumb = <Crumbs {...location} path={file?.path ?? path} />
  const menu = file ? <FileMenu file={file} onMention={onMention} /> : null
  const text = file?.encoding === "utf8"
  const fallback = (
    <div className={Workspace.pane}>
      <FileHeader breadcrumb={breadcrumb} actions={text ? null : menu} />
      {!text && file ? (
        <FileFallback path={file.path} file={file} />
      ) : (
        <div className="flex min-h-0 flex-1 animate-in items-center justify-center text-muted-foreground delay-300 duration-200 fade-in-0 fill-mode-backwards motion-reduce:animate-none">
          <Spinner />
        </div>
      )}
    </div>
  )
  if (!text) return fallback
  return (
    <Suspense fallback={fallback}>
      <TextFile key={file.path} file={file} line={tab.line} menu={menu} breadcrumb={breadcrumb} />
    </Suspense>
  )
}

const markdownFile = /\.(?:md|mdx|markdown|mdown|mkd)$/iu

type TextProps = { file: FileSystem.Content; menu: ReactNode; breadcrumb: ReactNode; line: number | undefined }

function TextFile({ file, menu, breadcrumb, line }: TextProps) {
  const [wrap, setWrap] = Preference.useSetting(ChatPreferences.fileWrap)
  const settings = { theme: Theme.useTheme().preference, wrap, onWrapChange: setWrap }
  const [rendered, setRendered] = useState(false)
  const meta = file.truncated ? `Showing the start of ${Bytes.format(file.size)}` : null
  const markdown = markdownFile.test(file.path)
  const actions = (
    <>
      {markdown ? (
        <FileToggle
          icon={IconMarkdown}
          label="Show rendered Markdown"
          pressed={rendered}
          onChange={(next) => startTransition(() => setRendered(next))}
        />
      ) : null}
      {menu}
    </>
  )
  const header = { breadcrumb, actions, meta }
  if (markdown && rendered)
    return (
      <section aria-label="File viewer" className={Workspace.pane}>
        <FileHeader {...header} />
        <div className="min-h-0 flex-1 scroll-fade-y overflow-y-auto overscroll-contain px-6 py-5">
          <Markdown className="mx-auto max-w-3xl text-sm/6">{file.content}</Markdown>
        </div>
      </section>
    )
  return <FileView {...header} {...settings} path={file.path} contents={file.content} line={line} />
}

function Tree(props: BrowserProps & { toggle: ReactNode }) {
  const tree = props.tree
  const root = tree.root ?? AsyncResult.initial()
  if (!AsyncResult.isSuccess(root))
    return (
      <WorkspacePending
        result={root}
        icon={<IconFiles />}
        title="Could not list the files"
        onRetry={() => tree.refreshFolder("")}
      />
    )
  return (
    <FileExplorer
      key={tree.base}
      {...tree}
      selected={relativePath(tree.base, props.current)}
      dragType={Mentions.fileDragType}
      onSelect={(path) => props.onOpen(tree.base + path, { pin: false })}
      onPin={(path) => props.onOpen(tree.base + path, { pin: true })}
      onExpand={tree.expand}
      onCollapse={tree.collapse}
      onHover={tree.prefetch}
      onQuery={tree.setQuery}
      onRefresh={tree.refresh}
      header={props.header}
      tools={<TreeAction label="Changes" icon={<IconFileDiff />} onClick={props.onChanges} />}
      actions={props.open ? props.toggle : null}
      notice={
        !root.value.entries.length ? (
          <p className="px-3 py-1.5 text-xs text-muted-foreground">This folder is empty</p>
        ) : null
      }
      // ast-grep-ignore: no-render-props -- the tree hands back the row that was right-clicked
      renderMenu={(item, close) => <FileMenu {...props} path={tree.base + item.path} close={close} />}
    />
  )
}

export type BrowserActions = Mention & {
  onOpen: (path: string, options: { readonly pin: boolean }) => void
  onChanges: () => void
  onTerminal: ((folder: string) => void) | undefined
}

type BrowserProps = BrowserActions & {
  tree: FileTree
  header: ReactNode
  current: string | undefined
  open: boolean
  empty: string
  children: ReactNode
}

export function FileBrowser(props: BrowserProps) {
  const [shown, setShown] = Preference.useSetting(ChatPreferences.fileTree)
  const [width, setWidth] = Preference.useSetting(ChatPreferences.fileTreeWidth)
  const [row, handle] = usePaneSize({
    label: "Resize file tree",
    side: "right",
    width,
    min: 160,
    reserve: 256,
    onCommit: setWidth,
    onReset: () => setWidth(ChatPreferences.fileTreeWidth.fallback),
  })
  const toggle = (
    <TreeAction
      label={shown ? "Hide file tree" : "Show file tree"}
      icon={<IconLayoutSidebar stroke={2.25} />}
      onClick={() => setShown(!shown)}
    />
  )
  useEffect(() => {
    void loadFileView()
  }, [])
  return (
    <div className="flex min-h-0 flex-1 px-2 pb-4">
      <div ref={row} className="flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border bg-card">
        {shown || !props.open ? (
          <div className="relative flex w-(--pane-width) shrink-0 flex-col overflow-hidden border-r">
            <Tree {...props} toggle={toggle} />
            {handle}
          </div>
        ) : null}
        <div className="@container/file-pane flex min-w-0 flex-1 flex-col">
          {props.open ? (
            <TreeToggle value={shown ? null : toggle}>{props.children}</TreeToggle>
          ) : (
            <WorkspaceEmpty title="Files" icon={<IconFiles />}>
              {props.empty}
            </WorkspaceEmpty>
          )}
        </div>
      </div>
    </div>
  )
}
