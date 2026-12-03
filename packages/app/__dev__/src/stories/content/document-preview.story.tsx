import { lazy, useState } from "react"
import { useSuspenseQuery } from "@tanstack/react-query"
import { Drive } from "@ren/schema/drive"
import { Viewer } from "../../../../src/components/file-preview/file-preview.js"
import { DriveFilePreview, DriveFileView } from "../../../../src/components/file-preview/drive-file-view.js"
import { BitmapCanvas, PageField } from "../../../../src/components/file-preview/page-field.js"
import { maxPreviewBytes, type Kind } from "../../../../src/components/file-preview/preview.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { fail, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { documents, driveLink, screenshots } from "./assets.js"

const FirstPage = lazy(() =>
  import("../../../../src/components/file-preview/pdf.js").then((m) => ({ default: m.PdfFirstPage })),
)
const section = "Files and code",
  src = "packages/app/src/components/file-preview/",
  space = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"
const frame = { section, width: 860, height: 620 } as const
const kinds = ["pdf", "docx", "pptx", "xlsx", "csv"] as const
const csv = "Region,Revenue,Status\nAmericas,12300,In review\nEMEA,9800,Approved\nAPAC,7600,Approved"
const noop = () => undefined
const hold = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    const abort = () => reject(new DOMException("Aborted", "AbortError"))
    if (signal.aborted) abort()
    else signal.addEventListener("abort", abort, { once: true })
  })
async function bytes(ctx: Ctx, kind: Kind, signal: AbortSignal) {
  if (ctx.is("data", "loading")) return hold(signal)
  if (ctx.is("data", "failed")) throw new Error("File unavailable")
  if (ctx.is("data", "corrupt")) return new Uint8Array([1, 2, 3, 4]).buffer
  if (kind === "csv") return new TextEncoder().encode(ctx.values.csv === undefined ? csv : ctx.text("csv")).buffer
  const response = await fetch(documents[kind](), { signal })
  if (!response.ok) throw new Error("Missing document fixture")
  return response.arrayBuffer()
}
const data = control.data(["loaded", "loading", "too-large", "failed", "corrupt"])
const state = control.state(["view", "find", "matches", "no-match", "zoom-in", "zoom-out"])
const format = control.select("Format", kinds, "csv")
const file = (name: string, size = 300) => ({ name, path: "planning/" + name, size, mime: Drive.typeOf(name) })
function documentStory(locked?: Kind) {
  return story({
    ...frame,
    title: locked ? `${locked.toUpperCase()} document preview` : "Document viewer",
    source: locked ? [src + (locked === "csv" ? "xlsx" : locked) + ".tsx"] : [src + "file-preview.tsx"],
    controls: {
      ...(locked ? {} : { kind: format }),
      data: locked === "csv" ? control.data(["loaded", "loading", "too-large", "failed"]) : data,
      state,
      name: control.text("File name", "Quarterly report"),
      ...(locked === "csv" || !locked ? { csv: control.text("CSV content", csv, { multiline: true }) } : {}),
      query: control.text("Find text", "revenue", { when: { state: ["matches"] } }),
    },
    render: (ctx) => {
      const kind = locked ?? ctx.get<Kind>("kind")
      return (
        <div className="flex h-full min-h-0 flex-col">
          <Viewer
            kind={kind}
            file={file(
              (ctx.text("name") || "Report") + "." + kind,
              ctx.is("data", "too-large") ? maxPreviewBytes + 1 : 300,
            )}
            bytes={(signal) => bytes(ctx, kind, signal)}
            onClose={noop}
            onDownload={noop}
          />
        </div>
      )
    },
    play: async (ctx, play) => {
      if (ctx.is("state", "zoom-in", "zoom-out"))
        return play.click(ctx.is("state", "zoom-in") ? "text=Zoom in" : "text=Zoom out")
      if (ctx.is("state", "view")) return
      await play.click("text=Find")
      if (!ctx.is("state", "find"))
        await play.type(
          ctx.is("state", "no-match") ? "zz-no-match" : ctx.text("query"),
          'input[aria-label="Find in file"]',
        )
    },
  })
}
export default documentStory()
export const pdf = documentStory("pdf"),
  docx = documentStory("docx"),
  slides = documentStory("pptx"),
  workbook = documentStory("xlsx"),
  table = documentStory("csv")
function Cover({ ctx }: { ctx: Ctx }) {
  const { data } = useSuspenseQuery({
    queryKey: ["preview-cover", ctx.get("data")],
    queryFn: ({ signal }) => bytes(ctx, "pdf", signal),
  })
  return <FirstPage bytes={data} className="max-h-full max-w-full" />
}
export const cover = story({
  section,
  title: "PDF first page",
  source: [src + "pdf.tsx"],
  width: 280,
  height: 390,
  controls: { data: control.data(["loaded", "corrupt"]) },
  render: (ctx) => <Cover ctx={ctx} />,
})
function PageNumber({ ctx }: { ctx: Ctx }) {
  const total = Math.max(1, ctx.number("total"))
  const [page, setPage] = useState(
    ctx.is("position", "last") ? total : ctx.is("position", "middle") ? Math.ceil(total / 2) : 1,
  )
  return (
    <PageField
      label={ctx.get("label")}
      current={page}
      total={total}
      onGoto={(p) => setPage(Math.min(total, Math.max(1, p)))}
    />
  )
}
export const pageNumber = story({
  title: "Document page number",
  section,
  source: [src + "page-field.tsx"],
  width: 340,
  controls: {
    position: control.select("Position", ["first", "middle", "last"]),
    label: control.select("Unit", ["Page", "Slide"]),
    total: control.number("Total pages", 12, { min: 1, max: 9999 }),
    state: control.state(["idle", "editing", "invalid"]),
  },
  render: (ctx) => <PageNumber ctx={ctx} />,
  play: async (ctx, play) => {
    if (!ctx.is("state", "idle")) await play.type(ctx.is("state", "invalid") ? "xyz" : "3", "input[inputmode=numeric]")
  },
})
const paint = async () => {
  const canvas = document.createElement("canvas")
  canvas.width = 120
  canvas.height = 90
  const g = canvas.getContext("2d")!
  g.fillStyle = "#eceff7"
  g.fillRect(0, 0, 120, 90)
  g.fillStyle = "#6975e2"
  g.fillRect(15, 15, 90, 12)
  for (let i = 0; i < 4; i++) g.fillRect(15, 40 + i * 9, 68 - i * 4, 3)
  return createImageBitmap(canvas)
}
export const bitmap = story({
  title: "Document bitmap canvas",
  section,
  source: [src + "page-field.tsx"],
  controls: {
    data: control.data(["painted", "pending", "no-bitmap", "failed"]),
    width: control.number("Width", 240, { min: 60, max: 720 }),
  },
  render: (ctx) => (
    <BitmapCanvas
      className="block"
      version={ctx.get("data")}
      size={{ width: ctx.number("width"), height: ctx.number("width") * 0.75 }}
      paint={
        ctx.is("data", "pending")
          ? undefined
          : ctx.is("data", "failed")
            ? async () => {
                throw new Error("Page did not render")
              }
            : ctx.is("data", "no-bitmap")
              ? async () => undefined
              : paint
      }
    />
  ),
})
const driveControls = {
  kind: control.select("File type", ["markdown", "image", "video", "csv", "binary"]),
  data: control.data(["loaded", "loading", "missing", "failed"]),
  name: control.text("Base name", "Release checklist"),
  content: control.text("File text", "# Release checklist\n\nConfirm the launch date.", { multiline: true }),
}
function driveProps(ctx: Ctx) {
  const ext = { markdown: "md", image: "png", video: "webm", csv: "csv", binary: "bin" }[
    ctx.get<"markdown" | "image" | "video" | "csv" | "binary">("kind")
  ]
  return { file: file((ctx.text("name") || "Report") + "." + ext), space, onFolder: noop }
}
const driveApi = (ctx: Ctx) => {
  const error = ctx.is("data", "loading")
    ? pending
    : ctx.is("data", "missing")
      ? fail("NotFoundError")
      : ctx.is("data", "failed")
        ? fail(500)
        : undefined
  return {
    "GET /drive/file":
      error ??
      (() =>
        driveLink(
          ctx.is("kind", "image")
            ? screenshots.review()
            : ctx.is("kind", "video")
              ? documents.webm()
              : "data:text/csv," + encodeURIComponent(csv),
        )),
    "GET /files/content":
      error ??
      ((req: MockRequest) => ({
        path: req.query.get("path"),
        mime: driveProps(ctx).file.mime,
        encoding: ctx.is("kind", "binary") ? "base64" : "utf8",
        content: ctx.is("kind", "binary") ? "AQID" : ctx.text("content"),
        size: ctx.text("content").length,
        truncated: false,
      })),
  }
}
export const driveView = story({
  ...frame,
  title: "Drive file view",
  source: [src + "drive-file-view.tsx"],
  controls: driveControls,
  api: driveApi,
  render: (ctx) => (
    <div className="flex h-full min-h-0 flex-col">
      <DriveFileView {...driveProps(ctx)} onClose={noop} />
    </div>
  ),
})
function Modal({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState(ctx.on("open"))
  return <DriveFilePreview {...driveProps(ctx)} open={open} onOpenChange={setOpen} />
}
export const drivePreview = story({
  ...frame,
  overlay: true,
  title: "Drive file preview dialog",
  source: [src + "drive-file-view.tsx"],
  controls: { ...driveControls, open: control.boolean("Open", true) },
  api: driveApi,
  render: (ctx) => <Modal ctx={ctx} />,
})
