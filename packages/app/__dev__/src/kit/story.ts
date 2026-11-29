import type { ReactNode } from "react"
import type { Platform } from "../../../src/platform/platform.js"
import type { ControlMeta, ControlValue, OptionMeta, PresetMeta, Size, StoryMeta, Theme, Values } from "../protocol.js"
import type { Handlers } from "./mock/fetch.js"
import type { Play } from "./play.js"
import { samples } from "./samples.js"

type Option = string | OptionMeta
type Extra = { readonly group?: string; readonly help?: string; readonly when?: ControlMeta["when"] }

const title = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll("-", " ")
const optionsOf = (options: ReadonlyArray<Option>): ReadonlyArray<OptionMeta> =>
  options.map((option) => (typeof option === "string" ? { value: option, label: title(option) } : option))

function choice(
  label: string,
  group: string,
  options: ReadonlyArray<Option>,
  value: string | undefined,
  extra: Extra = {},
): ControlMeta {
  const list = optionsOf(options)
  return {
    type: "select",
    label,
    group: extra.group ?? group,
    value: value ?? list[0]?.value ?? "",
    options: list,
    ...extra,
  }
}

/**
 * The controls a story puts in the panel. Each one is an axis the reviewer can change on the selected component.
 *
 * Props of the component:   `select`, `boolean`, `text`, `number`
 * State-machine kinds:      `data` (loading, empty, error…), `account` (who is looking), `feature` (flags, plan, connection)
 * UI state:                 `state` (closed/open, idle/saving/failed, selected…)
 * Break axes:               `text` (the panel adds the length and shape presets), `quantity` (how many items)
 *
 * An option is a string, or `{ value, label, note }`; put a break you saw in `note`.
 */
export const control = {
  select: (label: string, options: ReadonlyArray<Option>, value?: string, extra?: Extra) =>
    choice(label, "Props", options, value, extra),
  boolean: (label: string, value = false, extra: Extra = {}): ControlMeta => ({
    type: "boolean",
    label,
    group: extra.group ?? "Props",
    value,
    ...extra,
  }),
  text: (label: string, value = "", extra: Extra & { readonly multiline?: boolean } = {}): ControlMeta => ({
    type: "text",
    label,
    group: extra.group ?? "Content",
    value,
    presets: samples,
    ...extra,
  }),
  number: (
    label: string,
    value: number,
    extra: Extra & {
      readonly min?: number
      readonly max?: number
      readonly step?: number
      readonly presets?: ReadonlyArray<number>
    } = {},
  ): ControlMeta => {
    const { presets, ...rest } = extra
    return {
      type: "number",
      label,
      group: extra.group ?? "Props",
      value,
      ...rest,
      ...(presets ? { presets: presets.map((preset) => ({ label: String(preset), value: preset })) } : {}),
    }
  },
  state: (options: ReadonlyArray<Option>, value?: string, extra: Extra & { readonly label?: string } = {}) =>
    choice(extra.label ?? "State", "State", options, value, extra),
  data: (options: ReadonlyArray<Option>, value?: string, extra: Extra & { readonly label?: string } = {}) =>
    choice(extra.label ?? "Data", "Data", options, value, extra),
  account: (options: ReadonlyArray<Option>, value?: string, extra: Extra & { readonly label?: string } = {}) =>
    choice(extra.label ?? "Account", "Account", options, value, extra),
  feature: (label: string, options: ReadonlyArray<Option>, value?: string, extra?: Extra) =>
    choice(label, "Feature", options, value, extra),
  quantity: (
    label: string,
    value: number,
    presets: ReadonlyArray<number> = [0, 1, 3, 12, 60, 500],
    extra: Extra = {},
  ): ControlMeta => ({
    type: "number",
    label,
    group: extra.group ?? "Quantity",
    value,
    min: 0,
    step: 1,
    presets: presets.map((preset) => ({ label: String(preset), value: preset })),
    ...extra,
  }),
}

export interface Ctx {
  /** Every control's current value, by key. */
  readonly values: Values
  /** A select's value: `ctx.get("variant")`. */
  readonly get: <Value extends string = string>(key: string) => Value
  /** True when the control has one of these values: `ctx.is("data", "loading", "failed")`. */
  readonly is: (key: string, ...values: ReadonlyArray<ControlValue>) => boolean
  readonly text: (key: string) => string
  readonly number: (key: string) => number
  readonly on: (key: string) => boolean
  readonly theme: Theme
}

export interface StoryDef {
  readonly title: string
  /** The sidebar group. Use one of the sections in `kit/sections.ts`. */
  readonly section: string
  /** One sentence: what it is, where it renders in production, where its data comes from. */
  readonly description?: string
  /** Repo-relative paths of the files this story is the review surface for. Coverage is computed from these. */
  readonly source: ReadonlyArray<string>
  /** Which state kinds and break axes were left out, and why, in one line. */
  readonly dropped?: string
  /**
   * The component's box on the canvas. `"hug"` (the default) wraps the content, like a button or a badge.
   * A number is the container's width in px, for parts that fill their parent (a table, a form, a card).
   * Overlay and page stories give the viewport they need (pages default to 1440×900).
   */
  readonly width?: Size
  readonly height?: Size
  /**
   * `overlay`: the story fills the frame because what it shows is placed against the viewport (a dialog, a sheet,
   * the command palette, a toast). Give `width` and `height`.
   */
  readonly overlay?: boolean
  readonly controls?: Readonly<Record<string, ControlMeta>>
  /**
   * Named combinations worth a click, and the place to record a break that needs more than one control:
   * `{ label: "Long label, narrow", values: { label: text.sentences }, width: 320, note: "Overflows instead of truncating." }`.
   */
  readonly presets?: ReadonlyArray<PresetMeta>
  /**
   * Component stories: where the router sits while the component renders (default "/"). Set it when the component
   * reads a route (`getRouteApi(...)`, `useParams`, `useSearch`) so that route's match exists.
   */
  readonly at?: string | ((ctx: Ctx) => string)
  /** Page stories: the whole app renders at this path, with the mock API. Give `route` or `render`, not both. */
  readonly route?: (ctx: Ctx) => string
  /** Request overrides, on top of the recorded fixtures. Keys: "GET /tasks", "GET /tasks/:id", "POST /tasks". */
  readonly api?: (ctx: Ctx) => Handlers
  /** Preference overrides: key without the "ren." prefix, value as JSON (e.g. `{ "sidebar.open.v1": false }`). */
  readonly storage?: (ctx: Ctx) => Readonly<Record<string, unknown>>
  /** Host differences, e.g. `{ notificationPermission: () => "denied" }`. */
  readonly platform?: (ctx: Ctx) => Partial<Platform.Info>
  readonly render?: (ctx: Ctx) => ReactNode
  /** Runs after each mount: open a menu, hover a row, focus a field. Keep it short; it is not a test. */
  readonly play?: (ctx: Ctx, tools: Play) => Promise<void> | void
}

export interface Story extends StoryDef {
  readonly __story: true
}

export function story(definition: StoryDef): Story {
  return { ...definition, __story: true }
}

export function isStory(value: unknown): value is Story {
  return typeof value === "object" && value !== null && "__story" in value
}

export function ctxOf(definition: StoryDef, given: Values, theme: Theme): Ctx {
  const values: Record<string, ControlValue> = {}
  for (const [key, meta] of Object.entries(definition.controls ?? {})) {
    const value = given[key]
    values[key] = value !== undefined && typeof value === typeof meta.value ? value : meta.value
  }
  return {
    values,
    theme,
    get: <Value extends string = string>(key: string) => String(values[key] ?? "") as Value,
    is: (key, ...wanted) => wanted.includes(values[key] as ControlValue),
    text: (key) => String(values[key] ?? ""),
    number: (key) => Number(values[key] ?? 0),
    on: (key) => values[key] === true,
  }
}

/** True when a select sits on an option marked `throws`: the story expects the route's error screen. */
export const expectsThrow = (definition: StoryDef, ctx: Ctx) =>
  Object.entries(definition.controls ?? {}).some(([key, meta]) =>
    meta.options?.some((option) => option.throws === true && option.value === ctx.values[key]),
  )

/** A story is pure when nothing but `render` reads its controls, so a change re-renders instead of remounting the app. */
export const isPure = (definition: StoryDef) =>
  !definition.api &&
  !definition.storage &&
  !definition.platform &&
  !definition.play &&
  !definition.route &&
  typeof definition.at !== "function"

export function metaOf(id: string, file: string, definition: Story): StoryMeta {
  const page = definition.route !== undefined
  const fill = page || definition.overlay === true
  return {
    id,
    file,
    title: definition.title,
    section: definition.section,
    ...(definition.description === undefined ? {} : { description: definition.description }),
    ...(definition.dropped === undefined ? {} : { dropped: definition.dropped }),
    source: definition.source,
    kind: page ? "page" : fill ? "overlay" : "component",
    width: definition.width ?? (page ? 1440 : fill ? 960 : "hug"),
    height: definition.height ?? (page ? 900 : fill ? 640 : "hug"),
    controls: definition.controls ?? {},
    presets: definition.presets ?? [],
  }
}
