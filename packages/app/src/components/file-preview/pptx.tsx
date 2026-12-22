import { Schema } from "effect"
import { occurrences } from "@ren/ui/find-bar"
import { BitmapCanvas, PageLoading, PagedView, useMatch, usePages } from "./page-field.js"
import { pageSize, type PreviewProps } from "./preview.js"
import { useDocumentWorker } from "./worker-call.js"

export const Deck = Schema.Struct({
  width: Schema.Number,
  height: Schema.Number,
  slides: Schema.Array(Schema.Struct({ hidden: Schema.Boolean, text: Schema.String })),
})
const decodeDeck = Schema.decodeUnknownSync(Deck)

const thumbnailWidth = 112

export function PptxView(props: PreviewProps) {
  const client = useDocumentWorker(
    props,
    () => new Worker(new URL("./office/pptx.worker.ts", import.meta.url), { type: "module" }),
    decodeDeck,
  )
  const slides = client?.data.slides ?? []
  const pages = usePages(slides.length)
  const hits = slides.flatMap((slide, index) =>
    Array.from({ length: occurrences(slide.text, props.query) }, () => index + 1),
  )
  useMatch(props, hits, pages.setCurrent)
  if (!client || !slides[pages.current - 1]) return <PageLoading label="Slide" />
  const deck = client.data
  const canvas = (number: number, zoom?: number) => {
    const scale = zoom ?? thumbnailWidth / deck.width
    const density = scale * devicePixelRatio
    return (
      <BitmapCanvas
        paint={() => client.call({ type: "paint", index: number - 1, density })}
        version={`${number}:${density}`}
        className="bg-white shadow-sm"
        size={pageSize(deck, scale, zoom === undefined ? thumbnailWidth : undefined)}
        virtual={zoom === undefined}
      />
    )
  }
  const fit = Math.max(0.05, Math.min(pages.box.width / deck.width, pages.box.height / deck.height))
  const scale = props.zoom === "fit" ? fit : fit * props.zoom
  return (
    <PagedView label="Slide" {...pages} hidden={(number) => slides[number - 1]?.hidden ?? false} thumbnail={canvas}>
      <div className="m-auto">{canvas(pages.current, scale)}</div>
    </PagedView>
  )
}
