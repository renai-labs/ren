export type Theme = "dark" | "light"
export type Force = "" | "hover" | "focus" | "active"
export type ControlValue = string | number | boolean
export type Values = Readonly<Record<string, ControlValue>>
export type Size = number | "hug"

export interface StageParams {
  readonly story: string
  readonly values: Values
  readonly theme: Theme
  readonly uiSize: number
  readonly force: Force
  readonly width?: Size
  readonly height?: Size
  readonly squeeze: boolean
  readonly frame: string
  /** Bumped by the workbench to mount from scratch: another story, or the same one reloaded. */
  readonly run: number
  readonly live?: boolean
  readonly route?: string
}

export interface OptionMeta {
  readonly value: string
  readonly label: string
  /** A break or a gap you saw in this state, in one line. The panel flags the option and shows the note. */
  readonly note?: string
  /** In this state the component throws to its route, and the app shows the route's error screen instead. */
  readonly throws?: boolean
}

export interface PresetMeta {
  readonly label: string
  readonly values: Values
  /** The container this combination needs, e.g. a narrow width that makes it break. */
  readonly width?: Size
  readonly height?: Size
  /** What breaks in this combination, in one line. */
  readonly note?: string
}

export interface ControlMeta {
  readonly type: "select" | "boolean" | "text" | "number"
  readonly label: string
  readonly group: string
  readonly value: ControlValue
  readonly options?: ReadonlyArray<OptionMeta>
  readonly multiline?: boolean
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly presets?: ReadonlyArray<{ readonly label: string; readonly value: ControlValue }>
  readonly help?: string
  readonly when?: Readonly<Record<string, ReadonlyArray<ControlValue>>>
}

export interface StoryMeta {
  readonly id: string
  readonly file: string
  readonly title: string
  readonly section: string
  readonly description?: string
  readonly dropped?: string
  readonly source: ReadonlyArray<string>
  readonly kind: "component" | "overlay" | "page"
  readonly width: Size
  readonly height: Size
  readonly controls: Readonly<Record<string, ControlMeta>>
  readonly presets: ReadonlyArray<PresetMeta>
}

export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

type FromStage =
  | { readonly type: "hello" }
  | { readonly type: "ready" }
  | { readonly type: "played" }
  | { readonly type: "bounds"; readonly rect: Rect; readonly floating: boolean; readonly scrolls: boolean }
  | { readonly type: "surface"; readonly color: string }
  | { readonly type: "crash"; readonly message: string }
  | { readonly type: "log"; readonly level: "error" | "warn"; readonly text: string }
  | {
      readonly type: "request"
      readonly method: string
      readonly path: string
      readonly served: "story" | "recorded" | "approximate" | "missing"
    }
  | { readonly type: "pointer"; readonly kind: "down" | "leave" }
  | {
      readonly type: "wheel"
      readonly x: number
      readonly y: number
      readonly deltaX: number
      readonly deltaY: number
      readonly zoom: boolean
    }
  | {
      readonly type: "key"
      readonly phase: "down" | "up"
      readonly key: string
      readonly code: string
      readonly shift: boolean
      readonly mod: boolean
    }
  | {
      readonly type: "manifest"
      readonly stories: ReadonlyArray<StoryMeta>
      readonly failed: ReadonlyArray<{ readonly file: string; readonly message: string }>
    }

export type StageMessage = FromStage & { readonly from: "ren-stage"; readonly frame: string; readonly run: number }

/**
 * The stage document is loaded once and then driven by messages: opening another story or changing a control never
 * reloads the frame. Tearing a frame down while it loads leaves the browser's cache entries locked, and the next
 * frame then waits on them for a long time.
 */
export type StageCommand =
  | { readonly to: "ren-stage"; readonly type: "update"; readonly params: StageParams }
  | { readonly to: "ren-stage"; readonly type: "manifest" }

export const stagePath = "/__dev__/stage/"

const sizeOf = (value: string | null): Size | undefined =>
  value === null || value === "" ? undefined : value === "hug" ? "hug" : Number(value) || undefined

export function stageUrl(params: StageParams) {
  const search = new URLSearchParams({ story: params.story, theme: params.theme, frame: params.frame })
  if (Object.keys(params.values).length > 0) search.set("v", JSON.stringify(params.values))
  if (params.uiSize) search.set("ui", String(params.uiSize))
  if (params.force) search.set("force", params.force)
  if (params.width !== undefined) search.set("w", String(params.width))
  if (params.height !== undefined) search.set("h", String(params.height))
  if (params.squeeze) search.set("squeeze", "1")
  if (params.live) search.set("live", "1")
  return `${stagePath}?${search.toString()}`
}

export function readValues(raw: string | null): Values {
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === "object" ? (parsed as Values) : {}
  } catch {
    return {}
  }
}

export function readStageParams(search: string): StageParams {
  const query = new URLSearchParams(search)
  const force = query.get("force")
  const width = sizeOf(query.get("w"))
  const height = sizeOf(query.get("h"))
  const route = query.get("route")
  return {
    story: query.get("story") ?? "",
    values: readValues(query.get("v")),
    theme: query.get("theme") === "light" ? "light" : "dark",
    uiSize: Number(query.get("ui") ?? 0) || 0,
    force: force === "hover" || force === "focus" || force === "active" ? force : "",
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    squeeze: query.get("squeeze") === "1",
    frame: query.get("frame") ?? "",
    run: 0,
    live: query.get("live") === "1",
    ...(route ? { route } : {}),
  }
}
