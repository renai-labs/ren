import { useEffect, useRef, useState } from "react"
import { findPattern, textMatches } from "@ren/ui/find-bar"
// oxlint-disable-next-line no-restricted-imports -- types only; the module itself loads with import() below
import type { PDFDocumentProxy, PDFPageProxy, TextLayer } from "pdfjs-dist"
import { useSeen } from "../../lib/use-seen.js"
import { plural } from "../../lib/format.js"
import { pageScale, pageSize, type PreviewProps } from "./preview.js"
import { PageLoading, PagedView, useNear, usePages } from "./page-field.js"
import { useRead, workerTimeoutMs } from "./worker-call.js"
import "pdfjs-dist/web/pdf_viewer.css"

type Hit = { page: number; item: number; last: number }

const assets = `${import.meta.env.BASE_URL}pdfjs/`
const hitClass = "bg-yellow-300/40"
const activeClass = "bg-orange-400/50"

function paint(page: PDFPageProxy, canvas: HTMLCanvasElement, width?: number) {
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: ((width ?? canvas.clientWidth) * devicePixelRatio) / base.width })
  if (width === undefined) canvas.style.aspectRatio = `${base.width} / ${base.height}`
  canvas.width = viewport.width
  canvas.height = viewport.height
  return page.render({ canvas, viewport })
}

type PageRef = { doc: PDFDocumentProxy; number: number }

function Thumbnail(props: PageRef) {
  const { seen, observe } = useSeen("0px")
  const canvas = useRef<HTMLCanvasElement>(null)
  useRead([seen ? props.doc : undefined, props.number], async (doc, signal, cleanup) => {
    const page = await doc.getPage(props.number)
    if (signal.aborted || !canvas.current) return
    const task = paint(page, canvas.current, 96)
    cleanup(() => task.cancel())
    await task.promise
  })
  return <canvas ref={seen ? canvas : observe} className="w-24 bg-white shadow-sm" />
}

type OpenPdf = Awaited<ReturnType<typeof openPdf>>
type PageProps = OpenPdf & {
  number: number
  scale: number
  room: number | undefined
  hits: Map<number, Hit[]> | undefined
  active: Hit | undefined
}

function Page(props: PageProps) {
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const near = useNear(host, "1200px")
  const page = useRead([near ? props.doc : undefined, props.number], (doc) => doc.getPage(props.number))
  const [layer, setLayer] = useState<TextLayer>()
  const size = page?.getViewport({ scale: 1 }) ?? props.first
  const fitted = props.room && page ? Math.min(props.scale, props.room / size.width) : props.scale
  useRead(
    [near ? page : undefined, fitted],
    async (source, signal, cleanup) => {
      const target = canvas.current
      const container = text.current
      if (!target || !container) return
      const viewport = source.getViewport({ scale: fitted })
      container.style.setProperty("--total-scale-factor", String(fitted))
      Object.assign(target, pageSize(viewport, devicePixelRatio))
      const painting = source.render({
        canvas: target,
        viewport,
        transform: [devicePixelRatio, 0, 0, devicePixelRatio, 0, 0],
      })
      cleanup(() => {
        painting.cancel()
        setLayer(undefined)
        target.width = 0
        target.height = 0
        container.replaceChildren()
      })
      await painting.promise.catch(() => undefined)
      signal.throwIfAborted()
      const reading = new props.TextLayer({ textContentSource: source.streamTextContent(), container, viewport })
      cleanup(() => reading.cancel())
      await reading.render().catch(() => undefined)
      return reading
    },
    { apply: setLayer },
  )
  const matches = props.hits?.get(props.number)
  const selected = props.active?.page === props.number ? props.active : undefined
  useEffect(() => {
    if (!layer || !matches) return
    const spans = layer.textDivs
    for (const hit of matches)
      for (const span of spans.slice(hit.item, hit.last + 1))
        span.classList.add(hit === selected ? activeClass : hitClass)
    const active = selected && spans[selected.item]
    active?.setAttribute("data-hit", "active")
    active?.scrollIntoView({ block: "center" })
    return () => {
      active?.removeAttribute("data-hit")
      for (const span of spans) span.classList.remove(hitClass, activeClass)
    }
  }, [matches, selected, layer])
  return (
    <div
      ref={host}
      data-page={props.number}
      className="relative mx-auto shrink-0 bg-white shadow-sm"
      // oxlint-disable-next-line react/forbid-dom-props -- the page size follows the document and the zoom level
      style={pageSize(size, fitted)}
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      {/* oxlint-disable-next-line better-tailwindcss/no-unknown-classes -- pdf.js's stylesheet styles the text layer by this name */}
      <div ref={text} className="textLayer absolute inset-0 text-transparent" />
    </div>
  )
}

const findHits = async (doc: PDFDocumentProxy, needle: string, signal: AbortSignal) => {
  const found: Hit[] = []
  const pattern = findPattern(needle, "g")
  for (let number = 1; needle && number <= doc.numPages && !signal.aborted; number++) {
    // oxlint-disable-next-line no-await-in-loop -- read one page at a time so a long document does not parse all at once
    const content = await (await doc.getPage(number)).getTextContent()
    const parts = content.items.flatMap((item) =>
      "str" in item ? [item.str.toLowerCase() + (item.hasEOL ? " " : "")] : [],
    )
    for (const { first, last } of textMatches(parts, pattern))
      found.push({ page: number, item: first.index, last: last.index })
  }
  return found
}

async function openPdf(bytes: ArrayBuffer, signal: AbortSignal) {
  // oxlint-disable-next-line no-restricted-imports -- this module is itself a lazy chunk, and the import runs when a PDF opens
  const pdfjs = await import("pdfjs-dist")
  signal.throwIfAborted()
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href
  const task = pdfjs.getDocument({
    data: new Uint8Array(structuredClone(bytes)),
    cMapUrl: `${assets}cmaps/`,
    standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`,
  })
  const destroy = () => {
    clearTimeout(timer)
    void task.destroy()
  }
  const timer = setTimeout(destroy, workerTimeoutMs)
  signal.addEventListener("abort", destroy, { once: true })
  const doc = await task.promise.finally(() => clearTimeout(timer))
  const page = await doc.getPage(1)
  return { doc, page, first: page.getViewport({ scale: 1 }), TextLayer: pdfjs.TextLayer }
}

export function PdfView(props: PreviewProps) {
  const opened = useRead([props.bytes], openPdf, props)
  const doc = opened?.doc
  const pages = usePages(doc?.numPages ?? 0)
  const { scroller, box } = pages
  const [hits, setHits] = useState<{ all: Hit[]; byPage: Map<number, Hit[]> }>()
  useRead([doc, props.query], (source, signal) => findHits(source, props.query, signal), {
    apply: (found) => {
      setHits({ all: found, byPage: Map.groupBy(found, (hit) => hit.page) })
      props.onCount(found.length)
    },
  })
  const hit = hits?.all[props.active]
  useEffect(() => {
    if (hit && !scroller.current?.querySelector('[data-hit="active"]'))
      scroller.current?.querySelector(`[data-page="${hit.page}"]`)?.scrollIntoView({ block: "center" })
  }, [hit, scroller])
  if (!opened) return <PageLoading label="Page" />
  const scale = pageScale(props.zoom, opened.first.width, box.width)
  const room = props.zoom === "fit" ? box.width : undefined
  const page = { ...opened, scale, room, hits: hits?.byPage, active: hit }
  return (
    <PagedView {...pages} thumbnail={(number) => <Thumbnail doc={opened.doc} number={number} />}>
      {pages.numbers.map((number) => (
        <Page key={number} {...page} number={number} />
      ))}
    </PagedView>
  )
}

export function PdfFirstPage(props: { bytes: ArrayBuffer; className: string; onError: (bytes: ArrayBuffer) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [pages, setPages] = useState<number>()
  useRead([props.bytes], openPdf, {
    apply: async ({ doc, page }) => {
      const target = canvas.current
      if (!target) return
      setPages(doc.numPages)
      await paint(page, target).promise
    },
    onError: () => props.onError(props.bytes),
  })
  return (
    <div className="flex flex-col gap-1.5">
      <canvas ref={canvas} className={props.className} />
      {pages ? (
        <span className="text-xs text-muted-foreground tabular-nums">{plural(pages, "page", "pages")}</span>
      ) : null}
    </div>
  )
}
