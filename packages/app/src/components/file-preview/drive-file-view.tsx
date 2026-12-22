import { lazy, Suspense, useEffect, useEffectEvent, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { IconDownload, IconSearch, IconX } from "@tabler/icons-react"
import { EmptyState } from "../empty-state.js"
import { errorStatus } from "../../lib/errors.js"
import { Button, IconButton } from "@ren/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@ren/ui/dialog"
import { FileIcon } from "@ren/ui/file-icon"
import { FindControls, useFindInput } from "@ren/ui/find-bar"
import { Spinner } from "@ren/ui/spinner"
import { cn } from "cn"
import type { SessionMessage } from "@ren/schema/session/message"
import { QueryResult } from "../../lib/query-result.js"
import { RouterContext } from "../../lib/router-context.js"
import { playableKind, useDriveFile } from "../../lib/use-drive-file.js"
import { PageLoading, useZoom } from "./page-field.js"
import { kindOf, maxPreviewBytes, type Kind } from "./preview.js"

const OpenFile = lazy(() => import("../file-browser.js").then((module) => ({ default: module.OpenFile })))

const views = {
  pdf: lazy(() => import("./pdf.js").then((module) => ({ default: module.PdfView }))),
  docx: lazy(() => import("./docx.js").then((module) => ({ default: module.DocxView }))),
  pptx: lazy(() => import("./pptx.js").then((module) => ({ default: module.PptxView }))),
  xlsx: lazy(() => import("./xlsx.js").then((module) => ({ default: module.XlsxView }))),
  csv: lazy(() => import("./xlsx.js").then((module) => ({ default: module.CsvView }))),
}

type DriveFile = {
  space: string | undefined
  file: SessionMessage.DriveFile
  onFolder: (folder: string) => void
  aside?: ReactNode
}

type Frame = Omit<DriveFile, "space" | "onFolder"> & { onClose: () => void; onDownload: () => void }

function Viewer(props: Frame & { kind: Kind; bytes: (signal: AbortSignal) => Promise<ArrayBuffer> }) {
  const tooLarge = props.file.size > maxPreviewBytes
  const loaded = useQuery({
    // ast-grep-ignore: no-query-key-literal -- reads the file's bytes through its signed drive link, not the API
    queryKey: ["file-preview", props.file.path, props.file.size],
    queryFn: (context) => props.bytes(context.signal),
    enabled: !tooLarge,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  })
  const [broken, setBroken] = useState(false)
  const zoom = useZoom("fit")
  const [focus, setFocus] = useState(0)
  const [value, setValue] = useState("")
  const search = focus ? value.trim() : ""
  const [count, setCount] = useState(0)
  const [active, setActive] = useState(0)
  const input = useFindInput(focus)
  const find = () => setFocus((value) => value + 1)
  const onCount = (next: number) => {
    setCount(next)
    setActive(0)
  }
  const keys = useEffectEvent((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey) {
      if (event.key.toLowerCase() !== "f") return
      event.preventDefault()
      event.stopPropagation()
      find()
    } else if (!(event.target instanceof HTMLInputElement)) {
      if (event.key === "+" || event.key === "=") zoom.increase()
      else if (event.key === "-") zoom.decrease()
      else if (event.key === "0") zoom.reset()
    }
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys(event)
    window.addEventListener("keydown", listener, { capture: true })
    return () => window.removeEventListener("keydown", listener, { capture: true })
  }, [])
  const controls = (
    <>
      {focus ? (
        <FindControls
          preview
          ref={input}
          label="Find in file"
          value={value}
          count={count}
          active={active}
          onValueChange={setValue}
          onStep={(delta) => setActive((current) => (count ? (current + delta + count) % count : 0))}
          onClose={() => setFocus(0)}
        />
      ) : (
        <IconButton icon={IconSearch} aria-label="Find" onClick={find} />
      )}
      {zoom.controls}
    </>
  )
  const View = views[props.kind]
  const query = props.kind === "docx" ? search : search.toLowerCase()
  const view = { zoom: zoom.scale, query, active, onCount, onError: () => setBroken(true) }
  return (
    <ViewerFrame {...props} controls={controls}>
      {tooLarge || broken || loaded.isError ? (
        <Blocked tooLarge={tooLarge} error={loaded.error} onDownload={props.onDownload} />
      ) : (
        <Suspense fallback={<PageLoading />}>
          {loaded.data ? <View bytes={loaded.data} {...view} /> : <PageLoading />}
        </Suspense>
      )}
    </ViewerFrame>
  )
}

function Blocked(props: { tooLarge: boolean; error: unknown; onDownload: () => void }) {
  const missing = !props.tooLarge && errorStatus(props.error) === 404
  const failure = missing ? "Not in the drive" : "Couldn't preview this file"
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm">
      <p>{props.tooLarge ? "Too large to preview" : failure}</p>
      {missing ? null : (
        <Button variant="outline" size="sm" onClick={props.onDownload}>
          <IconDownload />
          Download
        </Button>
      )}
    </div>
  )
}

function ViewerFrame(props: Frame & { controls?: ReactNode; children: ReactNode }) {
  return (
    <>
      <div
        data-slot="viewer-bar"
        className={cn("flex h-11 items-center border-b px-3", props.controls ? "gap-1" : "shrink-0 gap-2")}
      >
        {props.controls ? null : <FileIcon name={props.file.name} className="ml-1" />}
        <p
          data-slot="viewer-name"
          className={cn("min-w-0 flex-1 truncate text-sm font-medium", props.controls && "px-1")}
        >
          {props.file.name}
        </p>
        {props.controls}
        <IconButton icon={IconDownload} aria-label="Download" onClick={props.onDownload} />
        <IconButton icon={IconX} aria-label="Close" onClick={props.onClose} />
      </div>
      {props.aside ? (
        <div className="flex min-h-0 flex-1">
          <div data-slot="viewer-body" className="flex min-h-0 min-w-0 flex-1 flex-col">
            {props.children}
          </div>
          {props.aside}
        </div>
      ) : (
        props.children
      )}
    </>
  )
}

function Media(props: { name: string; kind: "image" | "video" | "audio"; drive: ReturnType<typeof useDriveFile> }) {
  const { link, url } = props.drive
  const [failedUrl, setFailedUrl] = useState<string>()
  const retry = async () => {
    const result = await link.refetch()
    if (result.isSuccess) setFailedUrl(undefined)
  }
  if ((!url && link.isError) || (url && failedUrl === url))
    return (
      <EmptyState
        title={errorStatus(link.error) === 404 ? "File not found" : "Could not open the preview"}
        action={
          <Button variant="outline" size="sm" disabled={link.isFetching} onClick={() => void retry()}>
            Try again
          </Button>
        }
      >
        {props.name}
      </EmptyState>
    )
  if (!url) return <Spinner aria-label="Loading preview" />
  const source = { src: url, onError: () => setFailedUrl(url) }
  if (props.kind === "image")
    return <img {...source} alt={props.name} className="max-h-full max-w-full rounded-md object-contain" />
  const Player = props.kind
  const className = Player === "video" ? "max-h-full max-w-full rounded-md" : "w-full max-w-xl"
  return <Player {...source} controls className={className} />
}

export function DriveFileView(props: DriveFile & { onClose: () => void }) {
  const file = props.file
  const drive = useDriveFile(props.space, file, { preview: true })
  const kind = kindOf(file)
  const media = drive.image ? "image" : playableKind(file.mime)
  const read = RouterContext.useRead(
    (api) => api.files.read,
    { source: "drive", ...(props.space && { spaceId: props.space }), path: file.path },
    { enabled: !kind && !media },
  )
  if (kind) return <Viewer {...props} kind={kind} bytes={drive.bytes} onDownload={drive.download} />
  return (
    <ViewerFrame {...props} onDownload={drive.download}>
      {media ? (
        <div
          data-slot="viewer-media"
          className="flex min-h-0 flex-1 items-center justify-center overflow-auto overscroll-contain bg-muted/40 p-6"
        >
          <Media name={file.name} kind={media} drive={drive} />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<PageLoading />}>
            <OpenFile
              read={{ result: QueryResult.of(read), refresh: () => void read.refetch() }}
              tab={{ path: file.path, preview: false }}
              onFolder={props.onFolder}
              onMention={undefined}
            />
          </Suspense>
        </div>
      )}
    </ViewerFrame>
  )
}

export function DriveFilePreview(props: DriveFile & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        data-slot-viewer={props.aside ? "drive" : undefined}
        showCloseButton={false}
        layout="fill"
        flush
        className={cn(
          "flex max-w-none flex-col gap-0 overflow-hidden p-0",
          props.aside
            ? "top-(--ui-gutter) left-(--ui-gutter) h-[calc(100dvh-2*var(--ui-gutter))] max-h-none w-[calc(100vw-2*var(--ui-gutter))] translate-none rounded-(--ui-r-panel) data-open:zoom-in-100 data-closed:zoom-out-100"
            : "h-[min(90vh,--spacing(260))] w-[min(96vw,--spacing(380))] sm:max-w-none",
        )}
      >
        <DialogTitle className="sr-only">{props.file.name}</DialogTitle>
        <DialogDescription className="sr-only">Preview of {props.file.name}</DialogDescription>
        {props.open ? <DriveFileView {...props} onClose={() => props.onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}
