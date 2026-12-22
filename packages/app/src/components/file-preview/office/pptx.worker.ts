import {
  initWasm,
  needsElementDecode,
  openPresentation,
  paintSlide,
  presentationImageBlob,
  type PresentationHandle,
  type SlideDisplayList,
} from "@betteroffice/pptx"
import { slideFonts } from "./slide-fonts.js"
import { DocumentWorker } from "../document-worker.js"
import { renderCache } from "../render-cache.js"
import type { Deck } from "../pptx.js"
import { deckText, paragraphsOf } from "./slide-text.js"

const emuPerPixel = 9525
const maxBitmapPixels = 3840 * 2160
const maxBitmapSide = 16384
const shadowPixelsPerPixel = 16
const maxImageSide = 2560

const bounded = async (source: ImageBitmap) => {
  const shrink = maxImageSide / Math.max(source.width, source.height)
  if (shrink >= 1) return source
  return createImageBitmap(source, {
    resizeWidth: Math.max(1, Math.round(source.width * shrink)),
    resizeHeight: Math.max(1, Math.round(source.height * shrink)),
    resizeQuality: "high",
  }).then(
    (resized) => {
      source.close()
      return resized
    },
    () => source,
  )
}

function createDeck(handle: PresentationHandle, layout: (index: number) => Promise<SlideDisplayList>) {
  const surface = new OffscreenCanvas(1, 1)
  const frame = renderCache((index: number) => layout(index).catch(() => undefined))
  // oxlint-disable-next-line ren/no-comments -- the worker has no image element, so an SVG paints as nothing
  const resolveImage = renderCache((asset: string) => {
    const blob = presentationImageBlob(handle.mediaBytes(asset))
    return needsElementDecode(blob) ? Promise.resolve(null) : createImageBitmap(blob).then(bounded, () => null)
  })

  return async ({ index, density }: DocumentWorker.Paint) => {
    const laid = await frame(index)
    if (!laid) return
    const scale = Math.min(
      density,
      Math.sqrt(maxBitmapPixels / (laid.width * laid.height)),
      maxBitmapSide / Math.max(laid.width, laid.height),
    )
    surface.width = Math.max(1, Math.round(laid.width * scale))
    surface.height = Math.max(1, Math.round(laid.height * scale))
    const context = surface.getContext("2d")
    if (!context) return
    context.reset()
    // ast-grep-ignore: no-chained-type-assertions -- a worker's 2D context has the members the painter uses
    const painter = context as unknown as CanvasRenderingContext2D // oxlint-disable-line typescript/no-unsafe-type-assertion -- same reason
    await paintSlide(painter, laid, scale, 1, {
      resolveImage,
      maxShadowPixels: surface.width * surface.height * shadowPixelsPerPixel,
    }).catch(() => undefined)
    return surface.transferToImageBitmap()
  }
}

DocumentWorker.serve<DocumentWorker.Paint>(async (bytes) => {
  await initWasm()
  const opened = openPresentation(bytes)
  const snapshot = opened.snapshot()
  const text = deckText(bytes, snapshot)
  if (!("fonts" in self)) throw new Error("This browser has no fonts in workers")
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a worker's global scope has a FontFaceSet that the window's types do not declare
  const layout = await slideFonts(opened, self.fonts as FontFaceSet, text.fonts)
  const value: typeof Deck.Type = {
    width: snapshot.widthEmu / emuPerPixel,
    height: snapshot.heightEmu / emuPerPixel,
    slides: snapshot.slides.map((slide, index) => ({
      hidden: text.hidden[index] ?? false,
      text: paragraphsOf(slide.shapes)
        .map((paragraph) => paragraph.runs.map((run) => run.text).join(""))
        .join("\n"),
    })),
  }
  return { value, read: createDeck(opened, layout) }
})
