import { lazy, Suspense, use, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { IconArrowUpRight } from "@tabler/icons-react"
import { Button, IconButton } from "@ren/ui/button"
import { CodeBlock, CodeBlockContent } from "@ren/ui/code-block"
import { FileIcon } from "@ren/ui/file-icon"
import { Skeleton } from "@ren/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@ren/ui/table"
import { cn } from "cn"
import { DriveFilePreview } from "../../components/file-preview/drive-file-view.js"
import { useSeen } from "../../lib/use-seen.js"
import { parseCsv } from "../../components/file-preview/xlsx.js"
import { Markdown } from "../../components/markdown.js"
import { MediaPlayer, useDriveCard, type DriveItem } from "../../components/media-player.js"
import { HtmlPage, PreviewStatus } from "./html-page.js"
import { plural } from "../../lib/format.js"
import { PageHeights } from "../../lib/page-heights.js"
import { playableKind, useFilePreview, type Files, type Trigger } from "../../lib/use-drive-file.js"
import { Platform } from "../../platform/platform.js"
import { HtmlPageBridge } from "./html-page-bridge.js"
import { OpenPanel } from "./open-panel.js"

const PdfFirstPage = lazy(() =>
  import("../../components/file-preview/pdf.js").then((module) => ({ default: module.PdfFirstPage })),
)

type Drive = ReturnType<typeof useDriveCard>["drive"]

type Kind = "header" | "page" | "image" | "audio" | "video" | "pdf" | "table" | "markdown" | "code" | "text"
type Format = { kind: Kind; label: string }

const byExtension = new Map<string, Format>()
function register(kind: Kind, label: string, ...extensions: string[]) {
  for (const extension of extensions) byExtension.set(extension, { kind, label })
}

register("header", "Spreadsheet", "xlsx", "xls", "ods", "numbers")
register("header", "Document", "docx", "doc", "odt", "rtf", "pages")
register("header", "Slides", "pptx", "ppt", "odp", "key")
register("header", "Archive", "zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar")
register("table", "CSV", "csv")
register("table", "TSV", "tsv")
register("pdf", "PDF", "pdf")
register("markdown", "Markdown", "md", "markdown", "mdx")
register("text", "Text", "txt", "log", "ini", "env", "conf", "cfg")
register("code", "TypeScript", "ts", "tsx")
register("code", "JavaScript", "js", "jsx", "mjs")
register("code", "Python", "py")
register("code", "Ruby", "rb")
register("code", "Rust", "rs")
register("code", "Kotlin", "kt")
register("code", "C", "c", "h")
register("code", "C++", "cpp")
register("code", "C#", "cs")
register("code", "Shell", "sh", "bash", "zsh")
register("code", "YAML", "yaml", "yml")
for (const label of ["Go", "Java", "Swift", "PHP", "SQL", "TOML", "JSON", "XML", "CSS", "SCSS", "HTML"])
  register("code", label, label.toLowerCase())

function formatOf(file: DriveItem["file"], extension: string): Format {
  const mime = file.mime
  if (mime.startsWith("image/")) return { kind: "image", label: "Image" }
  const known = byExtension.get(extension)
  if (mime === "text/html" || ["html", "htm"].includes(extension)) {
    if (file.size <= HtmlPageBridge.maxPageBytes) return { kind: "page", label: "Web page" }
    return known?.kind === "code" ? known : { kind: "code", label: "Code" }
  }
  const playable = playableKind(mime)
  if (playable) return { kind: playable, label: playable === "video" ? "Video" : "Audio" }
  if (mime === "application/pdf") return { kind: "pdf", label: "PDF" }
  return known ?? (mime.startsWith("text/") ? { kind: "text", label: "Text" } : { kind: "header", label: "File" })
}

const textBytes = 64 * 1024

const imageMaxHeight = 360

function OutputImage(props: DriveItem & { drive: Drive; trigger: Trigger }) {
  const storage = Platform.usePlatform().storage
  const { file, drive } = props
  const [loaded, setLoaded] = useState(false)
  if (drive.failed) return <PreviewStatus onRetry={() => void drive.refresh()} />
  const id = `${file.path}:${file.size}`
  const width = PageHeights.get(storage, `w:${id}`)
  const height = PageHeights.get(storage, `h:${id}`)
  const style =
    width !== undefined && height !== undefined && height > 0
      ? { aspectRatio: `${width} / ${height}`, width: `min(100%, ${width}px, ${(imageMaxHeight * width) / height}px)` }
      : { aspectRatio: "4 / 3", width: "min(100%, 320px)" }
  return (
    // oxlint-disable-next-line react/forbid-dom-props -- the image's own size, remembered from the last time it loaded
    <div style={style} className="relative overflow-hidden rounded-xl bg-muted">
      {drive.url ? (
        <Button variant="ghost" {...props.trigger} className="size-full rounded-none border-0 p-0 hover:bg-transparent">
          <img
            src={drive.url}
            alt={file.name}
            onLoad={({ currentTarget: image }) => {
              if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                PageHeights.set(storage, `w:${id}`, image.naturalWidth)
                PageHeights.set(storage, `h:${id}`, image.naturalHeight)
              }
              setLoaded(true)
            }}
            onError={drive.reload}
            className={cn(
              "size-full object-contain transition-opacity duration-200 ease-out motion-reduce:transition-none",
              loaded ? "opacity-100" : "opacity-0",
            )}
          />
        </Button>
      ) : null}
    </div>
  )
}

const pdfPageClass = "aspect-[17/22] w-50 rounded-md bg-white shadow-sm ring-1 ring-black/10"

const arrive = "animate-in fade-in-0 slide-in-from-bottom-1 duration-200 ease-out motion-reduce:animate-none"

const previewRows = 6
const previewLines = 14
const codeStyle =
  "text-xs [&_[data-slot=code-block-footer]]:hidden [&_[data-slot=code-block-header]]:hidden [&_[data-slot=code-block]]:m-0 [&_[data-slot=code-block]]:rounded-none [&_[data-slot=code-block]]:border-0"

function TablePreview(props: { text: string; whole: boolean }) {
  const parsed = parseCsv(props.text).rows
  const available = props.whole ? parsed.length : Math.max(0, parsed.length - 1)
  const rows = parsed.slice(0, Math.min(available, previewRows + 1))
  const more = available - rows.length
  const renderRow = (cells: readonly string[], row: number) => {
    const Cell = row === 0 ? TableHead : TableCell
    const background = row === 0 ? "bg-muted/30 text-muted-foreground hover:bg-muted/30" : "hover:bg-transparent"
    return (
      <TableRow key={row} className={background}>
        {Array.from(cells.entries(), ([column, text]) => (
          <Cell key={column} className={row === 0 ? undefined : "max-w-60 truncate"}>
            {text}
          </Cell>
        ))}
      </TableRow>
    )
  }
  return (
    <div className="flex flex-col">
      <Table className="text-xs tabular-nums">
        <TableHeader>{renderRow(rows[0] ?? [], 0)}</TableHeader>
        <TableBody>{rows.slice(1).map((cells, index) => renderRow(cells, index + 1))}</TableBody>
      </Table>
      {more > 0 || !props.whole ? (
        <span className="border-t px-3 py-1.5 text-xs text-muted-foreground tabular-nums">
          {props.whole ? plural(more, "more row") : "More rows"}
        </span>
      ) : null}
    </div>
  )
}

function TextPreview(props: { text: string; kind: Kind; extension: string }) {
  const lines = props.text.split("\n", previewLines + 1)
  const head = lines.slice(0, previewLines).join("\n")
  const cut = lines.length > previewLines
  const code = props.kind === "code"
  return (
    <div className={cn("relative max-h-64 overflow-hidden", cut && "mask-b-from-60% mask-b-to-100%")}>
      {code || props.kind === "markdown" ? (
        <Markdown className={code ? codeStyle : "px-4 py-3 text-sm"}>
          {code ? `\`\`\`${props.extension}\n${head}\n\`\`\`` : props.text.slice(0, 2400)}
        </Markdown>
      ) : (
        <CodeBlock size="sm">
          <CodeBlockContent wrap className="leading-5 text-muted-foreground">
            {head}
          </CodeBlockContent>
        </CodeBlock>
      )}
    </div>
  )
}

function FileContent(props: DriveItem & { drive: Drive; near: boolean; kind: Kind; extension: string }) {
  const pdf = props.kind === "pdf"
  const { spaceId, file, drive } = props
  const [broken, setBroken] = useState<ArrayBuffer>()
  const content = useQuery({
    // ast-grep-ignore: no-query-key-literal -- reads the file's bytes through its signed drive link, not the API
    queryKey: [pdf ? "file-output-pdf" : "file-output-text", spaceId, file.path, file.size],
    enabled: props.near && Boolean(spaceId),
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) =>
      pdf ? drive.bytes(signal) : new TextDecoder().decode(await drive.bytes(signal, textBytes)),
  })
  if (content.isError || (broken && content.data === broken)) {
    const retry = async () => {
      if (await drive.refresh()) await content.refetch()
    }
    return <PreviewStatus onRetry={() => void retry()} />
  }
  if (pdf) {
    const waiting = <div className={pdfPageClass} />
    return (
      <div className="flex justify-center bg-muted/20 p-4">
        <Suspense fallback={waiting}>
          {content.data instanceof ArrayBuffer ? (
            <PdfFirstPage bytes={content.data} className={pdfPageClass} onError={setBroken} />
          ) : (
            waiting
          )}
        </Suspense>
      </div>
    )
  }
  if (typeof content.data !== "string") return <Skeleton className="h-40 rounded-none bg-muted/30" />
  if (!content.data) return <p className="p-4 text-center text-xs text-muted-foreground">This file is empty.</p>
  if (props.kind === "table") return <TablePreview text={content.data} whole={file.size <= textBytes} />
  return <TextPreview text={content.data} kind={props.kind} extension={props.extension} />
}

function PreviewCard(props: DriveItem & { onArrived: (() => void) | undefined; trigger: Trigger }) {
  const { spaceId, file } = props
  const dot = file.name.lastIndexOf(".")
  const extension = dot < 0 ? "" : file.name.slice(dot + 1).toLowerCase()
  const { kind, label } = formatOf(file, extension)
  const { seen, observe } = useSeen(kind === "pdf" ? "0px" : undefined)
  const { drive, description, download } = useDriveCard(props, { near: kind === "image" && seen, label })
  const animation = props.onArrived && arrive
  if (kind === "page")
    return (
      <div className={cn(animation)} onAnimationEnd={props.onArrived}>
        <HtmlPage spaceId={spaceId} file={file} />
      </div>
    )
  const preview = () => {
    if (drive.deleted || kind === "header") return null
    if (kind !== "image" && kind !== "video" && kind !== "audio")
      return <FileContent {...props} kind={kind} drive={drive} extension={extension} near={seen} />
    const media = kind === "image" ? <OutputImage {...props} drive={drive} /> : <MediaPlayer {...props} kind={kind} />
    return <div className={cn("p-2", kind === "image" && "flex justify-center")}>{media}</div>
  }
  const body = preview()
  return (
    <div
      ref={observe}
      onAnimationEnd={props.onArrived}
      className={cn("group/output overflow-hidden rounded-xl border bg-card", animation)}
    >
      <div className={cn("relative flex items-center gap-2.5 py-2 pr-2 pl-2.5", body && "border-b")}>
        {!drive.deleted ? (
          <Button
            variant="ghost"
            {...props.trigger}
            className="absolute inset-0 h-auto rounded-none border-0 p-0 hover:bg-muted/40 focus-visible:ring-inset"
          />
        ) : null}
        <FileIcon name={file.name} mime={file.mime} className="ml-1 size-5" />
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="truncate text-sm font-medium">{file.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{description}</span>
        </span>
        {download ? (
          <span className="relative z-10 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 ease-out group-focus-within/output:opacity-100 group-hover/output:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100">
            <IconButton icon={IconArrowUpRight} {...props.trigger} />
            <IconButton {...download} />
          </span>
        ) : null}
      </div>
      {body}
    </div>
  )
}

export function FileOutputs(props: Files) {
  const panel = use(OpenPanel)
  const spaceId = props.spaceId
  const preview = useFilePreview(
    props,
    panel && ((file) => panel({ kind: "files", path: file.path, drive: { spaceId, file } })),
  )
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(props.files.map((file) => file.path)))
  return (
    <div className="flex flex-col gap-3">
      {props.files.map((file) => (
        <PreviewCard
          key={file.path}
          spaceId={spaceId}
          file={file}
          trigger={preview.trigger(file)}
          onArrived={
            opened.has(file.path) ? undefined : () => setOpened((previous) => new Set([...previous, file.path]))
          }
        />
      ))}
      {preview.dialog ? <DriveFilePreview {...preview.dialog} /> : null}
    </div>
  )
}
