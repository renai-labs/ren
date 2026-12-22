import type { ReactNode } from "react"
import type { FileSystemAction, FileSystemEntry, FileSystemPage } from "@ren/client"
import { DriveQuery } from "@ren/client/react"
import { Memory } from "@ren/schema/memory"
import { Search } from "@ren/schema/search"
import { Badge } from "@ren/ui/badge"
import { FileIcon } from "@ren/ui/file-icon"
import { toast } from "@ren/ui/sonner"
import { TableCell, TableRow } from "@ren/ui/table"
import { formatDate } from "@ren/ui/time"
import { Bytes } from "@ren/util/bytes"
import { FileName } from "@ren/util/file-name"
import { IconBrowser, IconDownload, IconFile, IconFolder, IconTrash } from "@tabler/icons-react"
import type { UseQueryResult } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import { DriveSearch } from "../lib/drive-search.js"
import { reportFailure } from "../lib/errors.js"
import { FolderSearch } from "../lib/folder-search.js"
import { QueryResult } from "../lib/query-result.js"
import { RouterContext } from "../lib/router-context.js"
import { useDriveDownload } from "../lib/use-drive-file.js"
import { useSpaces } from "../lib/use-spaces.js"
import { spaceOptions } from "./filter-menu.js"
import { DataTable, PageTools, SectionLoading, TableEmpty, ViewTabs } from "./page.js"
import { RowMenu } from "./row-menu.js"
import { applyToRows, RowCheck, RowSelection } from "./row-selection.js"
import { plural } from "../lib/format.js"
import { useToolbarSearch } from "./toolbar-search.js"
import { WorkspacePending } from "./workspace-pending.js"

export function DriveViews(props: { page: DriveSearch.View; space?: string | undefined; home?: DriveSearch.Home }) {
  const navigate = useNavigate()
  return (
    <ViewTabs
      value={props.page}
      items={{ files: "Files", artifacts: "Artifacts" }}
      onChange={(page) =>
        void navigate(DriveSearch.destination(page, props.home ?? { kind: "org" }, { space: props.space }))
      }
    />
  )
}

type Result = { data: unknown; error: unknown; refetch: () => Promise<unknown> }

export function FilePending({ result, title, icon }: { result: Result; title: string; icon?: ReactNode }) {
  const retry = () => void result.refetch()
  return <WorkspacePending result={QueryResult.of(result)} icon={icon ?? <IconFile />} title={title} onRetry={retry} />
}

const size = { label: "File size", className: "w-32" }
const modified = { label: "Date modified", className: "w-44" }
const link = { label: "Link", className: "w-64" }
const folderFailure = { title: "Could not open this folder" }
const failure = { title: "Could not load the artifacts", icon: <IconBrowser /> }
const artifacts = { resource: "artifacts", count: 4, failure }
const lists = {
  memory: { resource: "memory", count: 4, failure: folderFailure, columns: [size] },
  drive: { resource: "files", count: 6, failure: folderFailure, columns: [modified, size] },
  artifacts: { ...artifacts, columns: [link, { label: "Space", className: "w-48" }, modified] },
  spaceArtifacts: { ...artifacts, columns: [link, modified] },
}

export function FileListing(props: {
  source: keyof typeof lists
  result: Result
  pinned?: DriveSearch.Scope & { query: string }
  empty: string
  placeholder?: ReactNode
  children: readonly ReactNode[]
}) {
  const { result, children } = props
  const { columns, count, failure, ...loading } = lists[props.source]
  if (!result.data && result.error) return <FilePending result={result} {...failure} />
  const details = columns.map(({ label, className }) => ({ label, className: cn("max-md:hidden", className) }))
  const empty =
    !children.length && props.empty ? <TableEmpty columns={columns.length + 2}>{props.empty}</TableEmpty> : null
  const rows = result.data ? (
    <>
      {props.pinned ? <PinnedRows {...props.pinned}>{empty}</PinnedRows> : empty}
      {children}
    </>
  ) : (
    Array.from({ length: count }, (_, index) => (
      <FileRow
        key={index}
        media={<span className="size-5 rounded-sm bg-muted" />}
        name={<span>Loading file name</span>}
        cells={columns.map(() => "Loading")}
      />
    ))
  )
  return (
    <SectionLoading {...loading} loading={!result.data}>
      {(result.data ? props.placeholder : undefined) ?? (
        <DataTable
          layout="bleed"
          data-file-table=""
          data-selectable={loading.resource === "artifacts" ? "" : undefined}
          className="table-fixed"
          columns={[{ label: "Name", className: "max-md:w-full" }, ...details, { label: "", className: "w-14" }]}
          headerClassName="hover:bg-transparent in-data-[screen=drive-artifacts]:[&>:nth-child(2)]:w-52 in-data-[screen=drive-artifacts]:[&>:nth-child(3)]:w-36 in-data-[screen=drive-artifacts]:[&>:nth-child(4)]:w-32"
          bodyClassName="[&_tr:last-child]:border-b"
        >
          {rows}
        </DataTable>
      )}
    </SectionLoading>
  )
}

export const rowLink =
  "min-w-0 truncate outline-none after:absolute after:inset-0 focus-visible:after:ring-3 focus-visible:after:ring-ring/50"

export function FileRow(props: {
  select?: { id: string; name: string }
  media?: ReactNode | undefined
  name: ReactNode
  badge?: ReactNode | undefined
  cells: ReadonlyArray<ReactNode>
  menu?: ReactNode | undefined
  className?: string | undefined
}) {
  return (
    <TableRow data-file-row="" className={cn("relative cursor-pointer", props.className)}>
      <TableCell>
        {!props.media && props.select ? <RowCheck {...props.select} /> : null}
        <span
          data-file-name=""
          className="flex min-w-0 items-center gap-4 in-data-file-table:gap-(--ui-space-lg) [&>a]:ui-ink-secondary"
        >
          {props.media === undefined ? null : (
            <span
              data-file-media=""
              className="relative flex w-6 shrink-0 items-center justify-center ui-ink-muted in-data-file-table:w-(--ui-icon) [&_svg]:size-5 in-data-file-table:[&_svg]:size-(--ui-icon)"
            >
              {props.select ? <RowCheck {...props.select} /> : null}
              <span data-row-icon="">{props.media}</span>
            </span>
          )}
          {props.name}
          {props.badge}
        </span>
      </TableCell>
      {props.cells.map((cell, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- a cell's position is its column
        <TableCell key={index} className="truncate tabular-nums max-md:hidden">
          {cell}
        </TableCell>
      ))}
      <TableCell className="tabular-nums">
        <span className="relative flex justify-end">{props.menu}</span>
      </TableCell>
    </TableRow>
  )
}

const roots = {
  memory: { search: "Search memory", empty: "Nothing remembered yet." },
  drive: { search: "Search Drive", empty: "" },
}
const memoryBadge = (
  <Badge variant="secondary" className="shrink-0">
    In every chat
  </Badge>
)
const deleteDescription = {
  memory: "Agents stop remembering what it says, and you can’t undo this.",
  drive: "It leaves the drive for everyone, and you can’t undo this.",
}

export type Scope = { readonly source: "memory"; readonly spaceId?: string | undefined }
type Source = { scope: Scope } | DriveSearch.Scope
type Location = Source & { folder: string }

function entryLink(name: string, location: Source, search: DriveSearch.Search, page: DriveSearch.View = "files") {
  const destination =
    "home" in location
      ? DriveSearch.destination(page, location.home, { space: location.space, ...search })
      : { to: "." as const, search }
  return (
    <Link {...destination} className={rowLink}>
      {name}
    </Link>
  )
}

export function useFolder(location: Location) {
  const folder = location.folder
  const scope = "scope" in location ? location.scope : DriveQuery.listInput({ space: location.space })
  const listed = RouterContext.useRead((api) => api.files.list, { ...scope, ...(folder && { folder }) })
  const filter = useToolbarSearch(
    folder || (scope.source === "drive" && scope.spaceId) ? "Search this folder" : roots[scope.source].search,
  )
  const files = <FolderListing location={location} scope={scope} listed={listed} query={filter.query} />
  return { listed, files, toolbar: <PageTools>{filter.toolbar}</PageTools> }
}

function FolderListing(props: {
  location: Location
  scope: Entry["scope"]
  listed: UseQueryResult<FileSystemPage>
  query: string
}) {
  const location = props.location
  const folder = location.folder
  const source = props.scope.source
  const remove = RouterContext.useRouterContext().api.files.delete
  const write = RouterContext.useWrite()
  const matches = (props.listed.data?.entries ?? []).filter((entry) =>
    Search.matches(props.query, FileName.base(entry.path)),
  )
  const shown =
    source === "memory"
      ? matches.toSorted((a, b) => Number(b.path === Memory.root) - Number(a.path === Memory.root))
      : matches
  const canDelete = props.listed.data?.actions.includes("remove")
  return (
    <RowSelection
      label="files"
      name={(file) => FileName.base(file.path)}
      rows={shown}
      id={(entry) => entry.path}
      copy={{ "Copy paths": (entry) => entry.path, "Copy names": (entry) => FileName.base(entry.path) }}
      remove={{
        action: "Delete",
        allowed: (file) => Boolean(canDelete && file.type === "file"),
        description:
          source === "memory"
            ? "Agents stop remembering these files. You can’t undo this."
            : "These files leave the drive for everyone. You can’t undo this.",
        run: (files) =>
          applyToRows(
            files,
            (file) => write(remove, { ...props.scope, path: file.path }),
            `${plural(files.length, "file")} deleted`,
          ),
      }}
    >
      <FileListing
        source={source}
        result={props.listed}
        {...(!folder && "home" in location && { pinned: { ...location, query: props.query } })}
        empty={Search.empty(props.query, folder && source === "memory" ? "This folder is empty." : roots[source].empty)}
      >
        {shown.map((entry) => (
          <EntryRow
            key={entry.path}
            entry={entry}
            location={location}
            scope={props.scope}
            actions={props.listed.data?.actions}
          />
        ))}
      </FileListing>
    </RowSelection>
  )
}

function PinnedRows(props: DriveSearch.Scope & { query: string; children: ReactNode }) {
  const spaces = useSpaces()
  const scoped = props.home.kind === "space"
  if (!scoped && props.space) return props.children
  const pins = scoped ? [{ value: props.space, label: "Artifacts", icon: IconBrowser }] : spaceOptions(spaces.joined)
  const matches = pins.filter((pin) => Search.matches(props.query, pin.label))
  if (!matches.length) return props.children
  return matches.map((pin) => (
    <FileRow
      key={pin.value ?? pin.label}
      media={<pin.icon />}
      name={entryLink(pin.label, props, { space: pin.value }, scoped ? "artifacts" : "files")}
      cells={["", ""]}
    />
  ))
}

type Entry = { path: string; name: string; scope: Scope | ReturnType<typeof DriveQuery.listInput> }

function EntryMenu(props: Entry & { actions: readonly FileSystemAction[] | undefined }) {
  const write = RouterContext.useWrite()
  const remove = RouterContext.useRouterContext().api.files.delete
  const scope = props.scope
  const download = useDriveDownload(scope.spaceId)
  const name = props.name
  const save = {
    label: "Download",
    icon: IconDownload,
    onSelect: () => download(props.path).catch(reportFailure(`Could not download ${name}`)),
  }
  const remover = {
    label: "Delete",
    icon: IconTrash,
    onSelect: () =>
      write(remove, { ...scope, path: props.path }).then(
        () => toast.success(`${name} deleted`),
        reportFailure("Could not delete the file"),
      ),
    confirm: { title: `Delete ${name}?`, description: deleteDescription[scope.source], action: "Delete" },
  }
  return (
    <RowMenu
      label={`${name} actions`}
      className="flex text-muted-foreground"
      items={[...(scope.source === "memory" ? [] : [save]), ...(props.actions?.includes("remove") ? [remover] : [])]}
    />
  )
}

function EntryRow(
  props: Omit<Entry, "path" | "name"> & {
    entry: FileSystemEntry
    location: Location
    actions: readonly FileSystemAction[] | undefined
  },
) {
  const entry = props.entry
  const path = entry.path
  const name = FileName.base(path)
  const memory = props.scope.source === "memory"
  const directory = entry.type === "directory"
  const search = directory ? { folder: path } : FolderSearch.at(path, props.location.folder)
  const title = entryLink(name, props.location, search)
  const select = { id: path, name }
  if (directory)
    return <FileRow select={select} media={<IconFolder />} name={title} cells={memory ? ["—"] : ["", ""]} />
  const size = entry.size === undefined ? "—" : Bytes.format(entry.size)
  return (
    <FileRow
      select={select}
      media={<FileIcon name={name} mime={entry.mime} />}
      name={title}
      badge={memory && path === Memory.root ? memoryBadge : null}
      cells={memory ? [size] : [entry.modifiedAt ? formatDate(entry.modifiedAt) : "—", size]}
      menu={<EntryMenu path={path} name={name} scope={props.scope} actions={props.actions} />}
    />
  )
}
