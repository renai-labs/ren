import { Schema } from "effect"
import { inspectPresentation, type DeckSnapshot, type ParagraphSnapshot, type ShapeSnapshot } from "@betteroffice/pptx"

type FallbackScript = "hebrew" | "arabic"
type FontStyle = { readonly bold: boolean; readonly italic: boolean }
export type FontRequest = { want: { family: string } | { script: FallbackScript }; style: FontStyle }

const optional = <S extends Schema.Constraint>(schema: S) => Schema.optional(Schema.NullOr(schema))
const RunStyle = Schema.Struct({
  bold: optional(Schema.Boolean),
  italic: optional(Schema.Boolean),
  fontFamily: optional(Schema.String),
})

const TextRun = Schema.Struct({ text: Schema.String, properties: optional(RunStyle) })
const Body = Schema.Struct({ paragraphs: Schema.Array(Schema.Struct({ runs: Schema.Array(TextRun) })) })

type Drawing = {
  readonly text?: typeof Body.Type | null | undefined
  readonly children?: readonly Drawing[] | undefined
  readonly data?: typeof Table.Type | null | undefined
}

const cells = Schema.Array(Schema.Struct({ text: optional(Body) }))
const Table = Schema.Struct({ rows: Schema.optional(Schema.Array(Schema.Struct({ cells }))) })

const Drawing: Schema.Codec<Drawing> = Schema.Struct({
  text: optional(Body),
  children: Schema.optional(Schema.Array(Schema.suspend((): Schema.Codec<Drawing> => Drawing))),
  data: optional(Table),
})

const ThemeFont = Schema.Struct({ latin: Schema.String })
const fontScheme = optional(Schema.Struct({ majorFont: ThemeFont, minorFont: ThemeFont }))
const shapes = Schema.Array(Drawing)
const levels = Schema.Array(Schema.Struct({ defaultRun: optional(RunStyle) }))
const textStyles = optional(Schema.Record(Schema.String, levels))

const Inspected = Schema.Struct({
  slides: Schema.Array(Schema.Struct({ hidden: Schema.optional(Schema.Boolean), shapes })),
  layouts: Schema.optional(Schema.Array(Schema.Struct({ shapes }))),
  masters: Schema.optional(Schema.Array(Schema.Struct({ shapes, textStyles }))),
  themes: Schema.optional(Schema.Array(Schema.Struct({ theme: optional(Schema.Struct({ fontScheme })) }))),
})

const isInspected = Schema.is(Inspected)

const scriptRanges: readonly (readonly [FallbackScript, RegExp])[] = [
  ["hebrew", /[\u0590-\u05FF\uFB1D-\uFB4F]/u],
  ["arabic", /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/u],
]

export function deckText(bytes: Uint8Array, snapshot: DeckSnapshot) {
  const inspected = inspectPresentation(withoutMedia(bytes))
  if (!isInspected(inspected))
    return summarize(
      snapshot.slides.flatMap((slide) => paragraphsOf(slide.shapes).flatMap((paragraph) => paragraph.runs)),
      snapshot.slides.map(() => false),
    )
  const masters = inspected.masters ?? []
  const pages = [...inspected.slides, ...(inspected.layouts ?? []), ...masters]
  const defaults = masters.flatMap((master) => Object.values(master.textStyles ?? {}).flat())
  const scheme = inspected.themes?.find((item) => item.theme?.fontScheme)?.theme?.fontScheme
  return summarize(
    [
      ...pages.flatMap((page) => page.shapes.flatMap(drawingRuns)),
      ...defaults.flatMap((level) => (level.defaultRun ? [{ text: "", style: level.defaultRun }] : [])),
    ],
    inspected.slides.map((slide) => slide.hidden ?? false),
    (family) => {
      if (!family || family.startsWith("+mn")) return scheme?.minorFont.latin ?? ""
      if (family.startsWith("+mj")) return scheme?.majorFont.latin ?? ""
      return family.startsWith("+") ? "" : family
    },
  )
}

function withoutMedia(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = endOfDirectory(view)
  if (end === undefined) return bytes
  const count = view.getUint16(end + 10, true)
  const directory = view.getUint32(end + 16, true)
  if (count === 0xffff || directory === 0xffffffff || directory > end) return bytes
  const entries = readEntries(bytes, view, directory, end, count)
  if (!entries?.some((entry) => entry.media)) return bytes
  const sorted = entries.toSorted((a, b) => a.local - b.local)
  const ends = new Map(sorted.map((entry, i) => [entry.local, sorted[i + 1]?.local ?? directory]))
  if (ends.size !== count) return bytes
  const kept = entries
    .filter((entry) => !entry.media)
    .map(({ local, record }) => ({ data: bytes.subarray(local, ends.get(local)), record }))
  const size = kept.reduce((sum, entry) => sum + entry.data.length, 0)
  const directorySize = kept.reduce((sum, entry) => sum + entry.record.length, 0)
  const out = new Uint8Array(size + directorySize + 22)
  const writer = new DataView(out.buffer)
  let local = 0
  let record = size
  for (const part of kept) {
    out.set(part.data, local)
    out.set(part.record, record)
    writer.setUint32(record + 42, local, true)
    local += part.data.length
    record += part.record.length
  }
  out.set(bytes.subarray(end, end + 22), record)
  writer.setUint16(record + 8, kept.length, true)
  writer.setUint16(record + 10, kept.length, true)
  writer.setUint32(record + 12, directorySize, true)
  writer.setUint32(record + 16, size, true)
  writer.setUint16(record + 20, 0, true)
  return out
}

function endOfDirectory(view: DataView) {
  const last = view.byteLength - 22
  const first = Math.max(0, last - 0xffff)

  for (let at = last; at >= first; at--) if (view.getUint32(at, true) === 0x06054b50) return at

  return
}

function readEntries(bytes: Uint8Array, view: DataView, directory: number, end: number, count: number) {
  const decoder = new TextDecoder()
  const entries = []
  let record = directory
  while (entries.length < count) {
    if (record + 46 > end || view.getUint32(record, true) !== 0x02014b50) return
    const nameLength = view.getUint16(record + 28, true)
    const length = 46 + nameLength + view.getUint16(record + 30, true) + view.getUint16(record + 32, true)
    const local = view.getUint32(record + 42, true)
    if (record + length > end || local + 30 > directory) return
    const name = decoder.decode(bytes.subarray(record + 46, record + 46 + nameLength))
    entries.push({ media: name.startsWith("ppt/media/"), record: bytes.subarray(record, record + length), local })
    record += length
  }
  return entries
}

type Run = { readonly text: string; readonly style: typeof RunStyle.Type | null | undefined }

function drawingRuns(drawing: Drawing): Run[] {
  return [
    ...bodyRuns(drawing.text),
    ...(drawing.data?.rows ?? []).flatMap((row) => row.cells.flatMap((cell) => bodyRuns(cell.text))),
    ...(drawing.children ?? []).flatMap(drawingRuns),
  ]
}

function bodyRuns(body: typeof Body.Type | null | undefined): Run[] {
  return (body?.paragraphs ?? []).flatMap((paragraph) =>
    paragraph.runs.map((run) => ({ text: run.text, style: run.properties })),
  )
}

export const paragraphsOf = (shapes: ShapeSnapshot[]): ParagraphSnapshot[] =>
  shapes.flatMap((shape) => [
    ...shape.textStories.flatMap((story) => story.paragraphs),
    ...paragraphsOf(shape.children),
  ])

function summarize(runs: readonly Run[], hidden: readonly boolean[], resolve = (family: string) => family) {
  type Family = { name: string; weight: number; styles: FontStyle[] }
  const families = new Map<string, Family>()
  const body = resolve("").trim().toLowerCase()
  const text = runs.map((run) => run.text).join("")

  for (const run of runs) {
    const style = run.style ?? {}
    const name = resolve(style.fontFamily ?? "").trim()
    if (!name) continue
    const key = name.toLowerCase()
    const family: Family = families.get(key) ?? { name, weight: key === body ? Infinity : 0, styles: [] }
    const bold = Boolean(style.bold)
    const italic = Boolean(style.italic)
    family.weight += run.text.length
    family.styles[Number(bold) + 2 * Number(italic)] = { bold, italic }
    families.set(key, family)
  }

  const fonts: FontRequest[] = [...families.values()]
    .toSorted((left, right) => right.weight - left.weight)
    .flatMap((family) => family.styles.filter(Boolean).map((style) => ({ want: { family: family.name }, style })))
  const style = { bold: false, italic: false }
  if (!fonts.length) fonts.push({ want: { family: "Calibri" }, style })
  for (const [script, pattern] of scriptRanges) if (pattern.test(text)) fonts.push({ want: { script }, style })
  return { fonts, hidden }
}
