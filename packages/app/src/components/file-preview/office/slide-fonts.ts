import type { PositionedTextRun, PresentationHandle, SlideDisplayList, SlidePrimitive } from "@betteroffice/pptx"
import { loadBundledFontBytes, type BundledFontFace } from "@betteroffice/fonts"
import { presentationFace } from "./fonts.js"
import type { FontRequest } from "./slide-text.js"

type Face = FontRequest & { css: string }
type Loaded = Face & { buffer: ArrayBuffer; browser: FontFace }

function load(source: BundledFontFace, face: Face) {
  const result = Promise.withResolvers<Loaded | undefined>()
  const timer = setTimeout(() => result.resolve(undefined), 10_000)
  void Promise.try(async () => {
    const buffer = await loadBundledFontBytes(source)
    const browser = await new FontFace(face.css, buffer, {
      weight: face.style.bold ? "700" : "400",
      style: face.style.italic ? "italic" : "normal",
    }).load()
    return { ...face, buffer, browser }
  }).then(result.resolve, () => result.resolve(undefined))
  return result.promise.finally(() => clearTimeout(timer))
}

function textRuns(primitives: readonly SlidePrimitive[]): PositionedTextRun[] {
  return primitives.flatMap((primitive) => {
    if (primitive.kind === "textBox") return primitive.lines.flatMap((line) => line.runs)
    if (primitive.kind === "table" || primitive.kind === "chart") return textRuns(primitive.primitives)
    return []
  })
}

export async function slideFonts(deck: PresentationHandle, fonts: FontFaceSet, initial: readonly FontRequest[]) {
  const names = new Map<string, string>()
  const faces = new Map<number, Face>()
  const entries = new Map<string, Promise<Loaded | undefined> | null>()

  const request = (face: FontRequest) => {
    const source = presentationFace(face)
    if (!source) return []
    const want = face.want
    const family = "script" in want ? `script:${want.script}` : `family:${want.family.toLowerCase()}`
    const style = { bold: source.weight === 700, italic: source.style === "italic" }
    const key = `${family}|${style.bold}|${style.italic}`
    const cached = entries.get(key)
    if (cached === null) return []
    if (cached) return [[key, cached] as const]
    const css = names.get(family) ?? `slide-${names.size}`
    names.set(family, css)
    const pending = load(source, { want, style, css })
    entries.set(key, pending)
    return [[key, pending] as const]
  }

  const register = async (requests: ReturnType<typeof request>) => {
    const batch = new Map(requests)
    const loaded = await Promise.all(batch.values())
    // oxlint-disable-next-line ren/no-comments -- register in request order, even when a later layout finished a shared font first
    for (const [index, key] of [...batch.keys()].entries()) {
      if (entries.get(key) === null) continue
      entries.set(key, null)
      const face = loaded[index]
      if (!face) continue
      const { want, style, css } = face
      fonts.add(face.browser)
      const registration = {
        family: "script" in want ? css : want.family,
        ...style,
        bytes: new Uint8Array(face.buffer),
      }
      const id = "script" in want ? deck.registerFallbackFont(registration) : deck.registerFont(registration)
      faces.set(id, { want, style, css })
    }
    return loaded.some(Boolean)
  }

  const layout = async (index: number, passes = 8): Promise<SlideDisplayList> => {
    const frame = deck.layoutSlide(index)
    const missing = textRuns(frame.primitives).flatMap((run) => {
      const face = faces.get(run.fontId)
      if (!face) return []
      run.fontFamily = face.css
      if (passes <= 1 || (face.style.bold === run.bold && face.style.italic === run.italic)) return []
      return request({ want: face.want, style: run })
    })
    return missing.length && (await register(missing)) ? layout(index, passes - 1) : frame
  }

  await register(initial.flatMap(request))
  return layout
}
