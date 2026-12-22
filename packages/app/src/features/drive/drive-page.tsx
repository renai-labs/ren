import { useRef } from "react"
import type { FileSystemEntry } from "@ren/client"
import { Button } from "@ren/ui/button"
import { FileIcon } from "@ren/ui/file-icon"
import { Input } from "@ren/ui/input"
import { formatDate } from "@ren/ui/time"
import { Drive } from "@ren/schema/drive"
import { Bytes } from "@ren/util/bytes"
import { FileName } from "@ren/util/file-name"
import { IconCalendar, IconFolder, IconRuler2, IconUpload } from "@tabler/icons-react"
import { useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import { DropOverlay } from "../../components/drop-overlay.js"
import { DriveFilePreview } from "../../components/file-preview/drive-file-view.js"
import { useFolder } from "../../components/file-table.js"
import { PageActions } from "../../components/page.js"
import { property } from "../../components/property.js"
import { DriveSearch } from "../../lib/drive-search.js"
import { uploadEntry, useDriveUpload, warnTooLarge } from "../../lib/use-uploads.js"
import { FileDrop } from "../../platform/file-drop.js"
import { DriveFrame } from "./drive-views.js"

type Scope = ReturnType<typeof DriveSearch.useScope>
const maxSize = Bytes.format(Drive.maxUploadBytes)

function Upload(props: Scope & { listed: ReturnType<typeof useFolder>["listed"] }) {
  const listed = props.listed
  const send = useDriveUpload(() => void listed.refetch())
  const picker = useRef<HTMLInputElement>(null)
  const folder = listed.data
  if (!send || (!listed.isPending && !folder?.actions.includes("upload"))) return null
  const upload = (incoming: ReadonlyArray<File>) => {
    if (!folder) return
    warnTooLarge(incoming)
    const taken = new Set(folder.entries.map((entry) => entry.path))
    const prepare = uploadEntry(props.space, props.folder, taken, "drive")
    for (const file of incoming) void send(prepare(file))
  }
  return (
    <>
      <PageActions>
        <Button disabled={!folder} onClick={() => picker.current?.click()}>
          <IconUpload data-icon="inline-start" />
          Upload
        </Button>
      </PageActions>
      <DropOverlay
        title="Drop files to upload"
        detail={`Into ${props.folder || "the top folder"}, up to ${maxSize} each`}
        onFiles={upload}
      />
      <Input ref={picker} {...FileDrop.input(upload)} />
    </>
  )
}

function Facts(props: { path: string; entry: FileSystemEntry | undefined; onFolder: (folder: string) => void }) {
  const name = FileName.base(props.path)
  const folder = props.path.slice(0, props.path.lastIndexOf("/") + 1)
  const extension = name.includes(".") ? (name.split(".").at(-1) ?? "").toUpperCase() : ""
  const entry = props.entry
  return (
    <aside
      aria-label="File properties"
      data-slot="viewer-aside"
      className={cn(
        "flex flex-none flex-col overflow-y-auto overscroll-contain border-s border-s-(--ui-line) *:flex *:min-w-0 *:flex-col *:items-start @max-4xl:hidden [&_h2]:ui-label [&_h2]:ui-ink-muted",
        "in-data-[slot-viewer=drive]:w-(--ui-detail-min) in-data-[slot-viewer=drive]:gap-(--ui-detail-gap) in-data-[slot-viewer=drive]:[&_h2]:mb-(--ui-space-sm)",
        "in-data-[slot-viewer=drive]:pt-(--ui-space-3xl) in-data-[slot-viewer=drive]:pr-(--ui-space-2xl) in-data-[slot-viewer=drive]:pb-(--ui-space-4xl) in-data-[slot-viewer=drive]:pl-(--ui-space-4xl)",
      )}
    >
      <section>
        <h2>Properties</h2>
        {property(<FileIcon name={name} mime={entry?.mime} />, extension ? `${extension} file` : "File")}
        {entry?.size === undefined ? null : property(<IconRuler2 />, Bytes.format(entry.size))}
        {entry?.modifiedAt ? property(<IconCalendar />, formatDate(entry.modifiedAt)) : null}
      </section>
      <section>
        <h2>Location</h2>
        <Button variant="ghost" onClick={() => props.onFolder(folder)}>
          <IconFolder />
          <span className="truncate">{folder ? FileName.base(folder) : "Drive"}</span>
        </Button>
      </section>
    </aside>
  )
}

function DriveFiles(props: Scope) {
  const navigate = useNavigate()
  const folder = useFolder(props)
  const listed = folder.listed
  const close = (patch: { folder?: string }) =>
    void navigate({ to: ".", search: (previous) => ({ ...previous, ...patch, file: undefined }) })
  const show = (next: string) => close({ folder: next })
  const path = props.file
  const entry = listed.data?.entries.find((each) => each.path === path)
  const name = FileName.base(path ?? "")
  return (
    <>
      {folder.toolbar}
      <Upload {...props} listed={listed} />
      {folder.files}
      {path && listed.data ? (
        <DriveFilePreview
          space={props.space}
          onFolder={show}
          open
          onOpenChange={(open) => !open && close({})}
          file={{ path, name, mime: entry?.mime ?? Drive.typeOf(name), size: entry?.size ?? 0 }}
          aside={<Facts path={path} entry={entry} onFolder={show} />}
        />
      ) : null}
    </>
  )
}

export function DrivePage() {
  const scope = DriveSearch.useScope()
  return (
    <DriveFrame page="files" scope={scope}>
      <DriveFiles key={`${scope.space ?? ""}:${scope.folder}`} {...scope} />
    </DriveFrame>
  )
}
