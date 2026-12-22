import { type ComponentProps, type ComponentType, type ReactNode, useEffect, useRef, useState } from "react"
import { prepareFileTreeInput, type FileTreeOptions } from "@pierre/trees"
import { FileTree as FileTreePrimitive, useFileTree } from "@pierre/trees/react"
import { IconFoldUp, IconRefresh, IconSearch } from "@tabler/icons-react"
import { cn } from "cn"
import { Button } from "#components/button"
import { SearchField } from "#components/input-group"
import { Toggle } from "#components/toggle-group"
import { Tip } from "#components/tooltip"
import { icons } from "../lib/file-icons.js"

type GitStatus = ReadonlyArray<{ readonly path: string; readonly status: "added" | "deleted" | "modified" }>

export const ancestorsOf = (path: string) => [...path.matchAll(/\//gu)].map((match) => path.slice(0, match.index + 1))

export const folderOf = (path: string) => path.slice(0, path.slice(0, -1).lastIndexOf("/") + 1)

export const prepareTree = (files: GitStatus) => prepareFileTreeInput(files.map((file) => file.path))

const treeClass =
  "h-full [--trees-accent:var(--muted-foreground)] [--trees-bg:var(--card)] [--trees-fg-muted:var(--muted-foreground)] [--trees-fg:var(--foreground)]"

const focusCSS = `
[data-item-focused='true']::before {
  outline: none !important;
}
`

const explorerCSS = `
:host {
  --trees-font-family-override: var(--font-sans);
  --trees-font-size-override: 13px;
  --trees-padding-inline-override: 8px;
  --trees-item-padding-x-override: 3px;
  --trees-item-margin-x-override: 0px;
  --trees-item-row-gap-override: 4px;
  --trees-level-gap-override: 5px;
  --trees-icon-width-override: 14px;
  --trees-icon-nudge-override: 0px;
  --trees-border-radius-override: 6px;
  --trees-git-lane-width-override: 10px;
  --trees-action-lane-width-override: 14px;
  --trees-scrollbar-gutter-override: 6px;
  --trees-theme-sidebar-bg: transparent;
  --trees-theme-sidebar-fg: var(--foreground);
  --trees-theme-list-hover-bg: var(--muted);
  --trees-theme-list-active-selection-bg: var(--secondary);
  --trees-theme-list-active-selection-fg: var(--foreground);
  --trees-theme-focus-ring: var(--ring);
  --trees-status-added-override: var(--chart-2);
  --trees-status-untracked-override: var(--chart-2);
  --trees-status-modified-override: var(--chart-3);
  --trees-status-renamed-override: var(--chart-3);
  --trees-status-deleted-override: var(--chart-4);
  --trees-git-added-color-override: color-mix(in srgb, var(--chart-2) 60%, transparent);
  --trees-git-modified-color-override: color-mix(in srgb, var(--chart-3) 60%, transparent);
  --trees-git-deleted-color-override: color-mix(in srgb, var(--chart-4) 60%, transparent);
}
[data-item-git-status] > [data-item-section='content'] {
  color: var(--trees-theme-sidebar-fg) !important;
}
${focusCSS}
[data-item-section='git'] {
  width: 14px;
  margin-inline-end: 2px;
}
[data-item-section='git'] [data-icon-name='file-tree-icon-dot'] {
  transform: none;
}
`

type TreeSelection = {
  selected: string | undefined
  onSelect: (path: string) => void
  className?: string
}

function useTree<T extends TreeSelection>(props: T, options: FileTreeOptions) {
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })
  const model = useFileTree({
    ...options,
    icons,
    initialSelectedPaths: props.selected ? [props.selected] : [],
    onSelectionChange: ([path]) => {
      if (path && !path.endsWith("/")) latest.current.onSelect(path)
    },
  }).model
  useEffect(() => model.setGitStatus(options.gitStatus), [model, options.gitStatus])
  return { model, latest }
}

function FileTree(props: TreeSelection & { files: GitStatus; input?: ReturnType<typeof prepareTree> }) {
  const selected = props.selected
  const preparedInput = props.input ?? prepareTree(props.files)
  const { model, latest } = useTree(
    { ...props, preparedInput },
    { preparedInput, gitStatus: props.files, initialExpansion: "open", unsafeCSS: focusCSS },
  )
  const key = preparedInput.paths.join("\n")
  useEffect(() => model.resetPaths({ preparedInput: latest.current.preparedInput }), [model, key, latest])
  return (
    <FileTreePrimitive
      data-slot="file-tree"
      model={model}
      className={cn(treeClass, props.className)}
      // oxlint-disable-next-line ren/no-comments -- Selection reports only a change, so a click on the file already selected is heard here to choose it again.
      onClick={(event) => {
        if (selected && filePath(event.nativeEvent) === selected) props.onSelect(selected)
      }}
    />
  )
}

function TreeAction({ label, icon, onClick }: { label: string; icon: ReactNode; onClick: () => void }) {
  return (
    <Tip label={label} side="bottom">
      <Button variant="ghost" size="icon-sm" aria-label={label} className="text-muted-foreground" onClick={onClick}>
        {icon}
      </Button>
    </Tip>
  )
}

type ToggleProps = Omit<ComponentProps<typeof Toggle>, "onChange" | "onPressedChange"> & {
  icon: ComponentType
  label: string
  onChange: (pressed: boolean) => void
}

function FileToggle({ icon: Icon, label, onChange, ...props }: ToggleProps) {
  return (
    <Toggle {...props} size="sm" className="text-muted-foreground" aria-label={label} onPressedChange={onChange}>
      <Icon />
    </Toggle>
  )
}

function FileHeader(props: { breadcrumb: ReactNode; actions: ReactNode; meta?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 px-3">
      <div className="min-w-0 flex-1">{props.breadcrumb}</div>
      {props.children}
      {props.actions}
      {props.meta !== undefined ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{props.meta}</span>
      ) : null}
    </div>
  )
}

type Model = ReturnType<typeof useFileTree>["model"]

const folder = (model: Model, path: string) => {
  const item = path && model.getItem(path)
  return item && "expand" in item ? item : undefined
}

const deselect = (model: Model) => {
  for (const path of model.getSelectedPaths()) model.getItem(path)?.deselect()
}

const hoverDelay = 150

const filePath = (event: Event) => {
  const path = event
    .composedPath()
    .find((node): node is Element => node instanceof Element && node.hasAttribute("data-item-path"))
    ?.getAttribute("data-item-path")

  return path && !path.endsWith("/") ? path : undefined
}

type ExplorerProps = TreeSelection & {
  paths: ReadonlyArray<string>
  gitStatus: GitStatus
  opened: ReadonlyArray<string>
  dragType: string
  base: string
  onPin: (path: string) => void
  onExpand: (folder: string) => void
  onCollapse: (folder: string) => void
  onHover: (path: string) => void
  onQuery: (query: string) => void
  onRefresh: () => void
  header?: ReactNode
  tools?: ReactNode
  actions?: ReactNode
  notice?: ReactNode
  // ast-grep-ignore: no-render-props -- the tree hands back the row that was right-clicked
  renderMenu: (item: { readonly path: string; readonly kind: "file" | "directory" }, close: () => void) => ReactNode
}

function FileExplorer(props: ExplorerProps) {
  const paths = props.paths
  const silent = useRef(false)
  const onSelect = (path: string) => {
    if (!silent.current) props.onSelect(path)
  }
  const { model, latest } = useTree(
    { ...props, onSelect },
    {
      paths,
      gitStatus: props.gitStatus,
      density: 0.8,
      itemHeight: 24,
      unsafeCSS: explorerCSS,
      initialExpandedPaths: props.opened,
      search: false,
      dragAndDrop: { canDrop: () => false },
    },
  )
  const reported = useRef(new Set<string>())
  const shown = useRef(paths)
  useEffect(() => {
    if (shown.current !== paths) {
      const added = new Set(paths)
      if (shown.current.some((path) => !added.delete(path))) {
        const search = model.getSearchValue()
        model.resetPaths(paths, { initialExpandedPaths: [...reported.current] })
        if (search) {
          model.closeSearch()
          model.setSearch(search)
        }
      } else if (added.size) model.batch(Array.from(added, (path) => ({ type: "add" as const, path })))
      shown.current = paths
    }
    const folders = paths.filter((path) => path.endsWith("/")).map((path) => folder(model, path))
    const report = () => {
      for (const item of folders) {
        if (!item) continue
        const path = item.getPath()
        if (item.isExpanded()) {
          if (reported.current.has(path)) continue
          reported.current.add(path)
          latest.current.onExpand(path)
        } else if (reported.current.delete(path)) latest.current.onCollapse(path)
      }
    }
    report()
    return model.subscribe(report)
  }, [model, paths, latest])
  const selected = props.selected && paths.includes(props.selected) ? props.selected : undefined
  useEffect(() => {
    if (!selected) return
    const item = model.getItem(selected)
    if (!item || item.isSelected()) return
    const dragging = silent.current
    silent.current = true
    folder(model, folderOf(selected))?.expand()
    deselect(model)
    item.select()
    model.scrollToPath(selected, { offset: "nearest" })
    silent.current = dragging
  }, [model, selected])
  const [query, setQuery] = useState<string>()
  const hovered = useRef<{ path: string; timer: number } | undefined>(undefined)
  useEffect(() => () => clearTimeout(hovered.current?.timer), [])
  const hover = (path?: string) => {
    if (path === hovered.current?.path) return
    clearTimeout(hovered.current?.timer)
    hovered.current = path
      ? { path, timer: window.setTimeout(() => latest.current.onHover(path), hoverDelay) }
      : undefined
  }
  const change = (value?: string) => {
    setQuery(value)
    const term = value?.trim() ?? ""
    model.setSearch(term || null)
    props.onQuery(term)
  }
  const collapse = () => {
    for (const path of reported.current) folder(model, path)?.collapse()
  }
  return (
    <div
      data-slot="file-explorer"
      className={cn("flex min-h-0 flex-1 flex-col", props.className)}
      onDragStartCapture={(event) => {
        const path = filePath(event.nativeEvent)
        if (!path) return
        silent.current = true
        event.dataTransfer.setData(props.dragType, props.base + path)
      }}
      onPointerOver={(event) => hover(filePath(event.nativeEvent))}
      onPointerLeave={() => hover()}
      onDoubleClick={(event) => {
        const path = filePath(event.nativeEvent)
        if (path) props.onPin(path)
      }}
      onDragEnd={() => {
        if (!silent.current) return
        silent.current = false
        deselect(model)
      }}
    >
      <div className="flex h-9 shrink-0 items-center gap-0.5 px-1.5">
        <Tip label="Search files" side="bottom">
          <FileToggle
            icon={IconSearch}
            label="Search files"
            pressed={query !== undefined}
            onChange={(next) => (next ? setQuery("") : change())}
          />
        </Tip>
        {props.tools}
        <TreeAction label="Collapse all" icon={<IconFoldUp />} onClick={collapse} />
        <TreeAction label="Refresh" icon={<IconRefresh />} onClick={props.onRefresh} />
        <div className="ml-auto flex items-center">{props.actions}</div>
      </div>
      {query !== undefined ? (
        <div className="shrink-0 px-2 pb-1.5">
          <SearchField
            groupClassName="h-7"
            type="search"
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- Search opens from its toggle.
            autoFocus
            value={query}
            label="Search files"
            onChange={change}
            onKeyDown={(event) => {
              if (event.key === "Escape") change()
            }}
          />
        </div>
      ) : null}
      {props.header ? <div className="flex shrink-0 items-center px-2 pb-1">{props.header}</div> : null}
      {props.notice}
      <FileTreePrimitive
        data-slot="file-tree"
        model={model}
        aria-label="Files"
        className={cn(treeClass, "min-h-0 flex-1")}
        // ast-grep-ignore: no-render-props -- @pierre/trees takes its context menu as a function
        renderContextMenu={(item, context) => (
          <div
            role="menu"
            data-file-tree-context-menu-root="true"
            className="flex min-w-40 flex-col rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-overlay"
          >
            {props.renderMenu(item, context.close)}
          </div>
        )}
      />
    </div>
  )
}

export { FileExplorer, FileHeader, FileToggle, FileTree, TreeAction }
