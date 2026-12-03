import { useSyncExternalStore } from "react"
import {
  readValues,
  type ControlMeta,
  type ControlValue,
  type Force,
  type Rect,
  type Size,
  type StageMessage,
  type StageParams,
  type StoryMeta,
  type Theme,
  type Values,
} from "../protocol.js"

export type Page = "" | "coverage" | "review" | "sweep"

export interface View {
  readonly story: string
  readonly page: Page
  readonly values: Values
  readonly theme: Theme
  readonly uiSize: number
  readonly force: Force
  readonly width?: Size
  readonly height?: Size
  readonly squeeze: boolean
  readonly panel: boolean
  readonly bare: boolean
}

function store<State>(initial: State) {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set: (next: State | ((current: State) => State)) => {
      const value = typeof next === "function" ? (next as (current: State) => State)(state) : next
      if (value === state) return
      state = value
      for (const listener of listeners) listener()
    },
    use: () =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        () => state,
      ),
  }
}

const prefsKey = "ren.wb.prefs.v2"
const saved = (): { theme?: Theme; uiSize?: number } => {
  try {
    return JSON.parse(localStorage.getItem(prefsKey) ?? "{}") as { theme?: Theme; uiSize?: number }
  } catch {
    return {}
  }
}

const sizeOf = (raw: string | null): Size | undefined =>
  raw === null || raw === "" ? undefined : raw === "hug" ? "hug" : Number(raw) || undefined

function read(): View {
  const query = new URLSearchParams(window.location.search)
  const prefs = saved()
  const theme = query.get("theme") ?? prefs.theme
  const force = query.get("force")
  const page = query.get("view")
  const width = sizeOf(query.get("w"))
  const height = sizeOf(query.get("h"))
  return {
    story: query.get("c") ?? "",
    page: page === "coverage" || page === "review" || page === "sweep" ? page : "",
    values: readValues(query.get("v")),
    theme: theme === "light" ? "light" : "dark",
    uiSize: Number(query.get("ui") ?? prefs.uiSize ?? 0) || 0,
    force: force === "hover" || force === "focus" || force === "active" ? force : "",
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    squeeze: query.get("squeeze") === "1",
    panel: query.get("panel") !== "0",
    bare: query.get("bare") === "1",
  }
}

const view = store(read())

function write(next: View, push: boolean) {
  const query = new URLSearchParams()
  if (next.page) query.set("view", next.page)
  if (next.story) query.set("c", next.story)
  if (Object.keys(next.values).length > 0) query.set("v", JSON.stringify(next.values))
  if (next.theme !== "dark") query.set("theme", next.theme)
  if (next.uiSize) query.set("ui", String(next.uiSize))
  if (next.force) query.set("force", next.force)
  if (next.width !== undefined) query.set("w", String(next.width))
  if (next.height !== undefined) query.set("h", String(next.height))
  if (next.squeeze) query.set("squeeze", "1")
  if (!next.panel) query.set("panel", "0")
  if (next.bare) query.set("bare", "1")
  const url = `${window.location.pathname}?${query.toString()}`
  if (push) window.history.pushState(null, "", url)
  else window.history.replaceState(null, "", url)
  localStorage.setItem(prefsKey, JSON.stringify({ theme: next.theme, uiSize: next.uiSize }))
}

export function setView(patch: Partial<View>, options: { push?: boolean } = {}) {
  const current = view.get()
  const next = { ...current, ...patch }
  if ("width" in patch && patch.width === undefined) delete (next as { width?: Size }).width
  if ("height" in patch && patch.height === undefined) delete (next as { height?: Size }).height
  write(next, options.push === true)
  view.set(next)
}

/** Opens a component with its own defaults: the controls, size and forced state of the last one do not carry over. */
export function openStory(story: string, values: Values = {}) {
  const current = view.get()
  const next: View = {
    story,
    page: "",
    values,
    theme: current.theme,
    uiSize: current.uiSize,
    force: "",
    squeeze: false,
    panel: current.panel,
    bare: current.bare,
  }
  write(next, true)
  run.set((current) => current + 1)
  view.set(next)
  selected.set(true)
}

export function setValue(key: string, value: ControlValue, meta: ControlMeta) {
  const current = view.get()
  const values: Record<string, ControlValue> = { ...current.values, [key]: value }
  if (value === meta.value) delete values[key]
  setView({ values })
}

window.addEventListener("popstate", () => {
  const next = read()
  if (next.story !== view.get().story) run.set((current) => current + 1)
  view.set(next)
})

export const useView = view.use
export const getView = view.get

/** Counts mounts from scratch: opening a component or pressing Reload. The stage ignores nothing; we ignore its stale messages. */
const run = store(1)
export const useRun = run.use
export const reload = () => run.set((current) => current + 1)

export const valuesOf = (story: StoryMeta, given: Values): Values =>
  Object.fromEntries(
    Object.entries(story.controls).map(([key, meta]) => {
      const value = given[key]
      return [key, value !== undefined && typeof value === typeof meta.value ? value : meta.value] as const
    }),
  )

export const paramsOf = (story: StoryMeta, current: View, frame: string, mount = run.get()): StageParams => ({
  run: mount,
  story: story.id,
  values: current.values,
  theme: current.theme,
  uiSize: current.uiSize,
  force: current.force,
  ...(current.width === undefined ? {} : { width: current.width }),
  ...(current.height === undefined ? {} : { height: current.height }),
  squeeze: current.squeeze,
  frame,
})

/** How many distinct things the panel can show for a story: every option of every control. */
export const stateCount = (story: StoryMeta) =>
  Object.values(story.controls).reduce(
    (sum, control) =>
      sum +
      (control.type === "select"
        ? (control.options?.length ?? 1)
        : control.type === "boolean"
          ? 2
          : Math.max(1, control.presets?.length ?? 1)),
    0,
  ) || 1

export interface Health {
  readonly ready: boolean
  readonly crash?: string
  readonly errors: ReadonlyArray<string>
  readonly warnings: ReadonlyArray<string>
  readonly requests: ReadonlyArray<{ readonly method: string; readonly path: string; readonly served: string }>
}

export interface Geometry {
  readonly rect?: Rect
  readonly floating: boolean
  readonly scrolls: boolean
  readonly surface?: string
}

const emptyHealth: Health = { ready: false, errors: [], warnings: [], requests: [] }
const health = store<Health>(emptyHealth)
const geometry = store<Geometry>({ floating: false, scrolls: false })
const selected = store(true)
const hot = store(false)
const keys = new Set<(message: Extract<StageMessage, { type: "key" }>) => void>()
const wheels = new Set<(message: Extract<StageMessage, { type: "wheel" }>) => void>()

export const useHealth = health.use
export const useGeometry = geometry.use
export const useSelected = selected.use
export const setSelected = selected.set
export const useHot = hot.use
export const setHot = hot.set
export const mainFrame = "main"

const hello = store(0)
export const useHello = hello.use

const manifestKey = "ren.wb.manifest.v4"
export interface Manifest {
  readonly stories: ReadonlyArray<StoryMeta>
  readonly failed: ReadonlyArray<{ readonly file: string; readonly message: string }>
  readonly scanning: boolean
}
const manifest = store<Manifest>(
  (() => {
    try {
      const cached = JSON.parse(localStorage.getItem(manifestKey) ?? "null") as Pick<
        Manifest,
        "stories" | "failed"
      > | null
      return { stories: cached?.stories ?? [], failed: cached?.failed ?? [], scanning: true }
    } catch {
      return { stories: [], failed: [], scanning: true }
    }
  })(),
)
export const useManifest = manifest.use

/** Counts story files changing on disk, so the list of components and the coverage page refresh themselves. */
const edits = store(0)
export const useEdits = edits.use
import.meta.hot?.on("ren:story", () => edits.set((current) => current + 1))

export function resetFrame() {
  health.set(emptyHealth)
  geometry.set((current) => ({
    floating: false,
    scrolls: false,
    ...(current.surface ? { surface: current.surface } : {}),
  }))
  hot.set(false)
}

export const onStageKey = (listener: (message: Extract<StageMessage, { type: "key" }>) => void) => {
  keys.add(listener)
  return () => void keys.delete(listener)
}
export const onStageWheel = (listener: (message: Extract<StageMessage, { type: "wheel" }>) => void) => {
  wheels.add(listener)
  return () => void wheels.delete(listener)
}

const noise = [/Download the React DevTools/u, /^\[vite\]/u]

export function onStageMessage(message: StageMessage) {
  if (message.type === "manifest") {
    localStorage.setItem(manifestKey, JSON.stringify({ stories: message.stories, failed: message.failed }))
    return manifest.set({ stories: message.stories, failed: message.failed, scanning: false })
  }
  if (message.frame !== mainFrame) return
  if (message.type === "hello") return hello.set((current) => current + 1)
  if (message.type === "key") {
    for (const listener of keys) listener(message)
    return
  }
  if (message.type === "wheel") {
    for (const listener of wheels) listener(message)
    return
  }
  if (message.run !== run.get()) return
  if (message.type === "ready") return health.set((current) => ({ ...current, ready: true }))
  if (message.type === "crash") return health.set((current) => ({ ...current, crash: message.message, ready: true }))
  if (message.type === "log") {
    if (noise.some((pattern) => pattern.test(message.text))) return
    return health.set((current) =>
      message.level === "error"
        ? { ...current, errors: [...current.errors, message.text].slice(-40) }
        : { ...current, warnings: [...current.warnings, message.text].slice(-40) },
    )
  }
  if (message.type === "request")
    return health.set((current) => ({
      ...current,
      requests: [...current.requests, { method: message.method, path: message.path, served: message.served }].slice(
        -300,
      ),
    }))
  if (message.type === "bounds")
    return geometry.set((current) => ({
      ...current,
      rect: message.rect,
      floating: message.floating,
      scrolls: message.scrolls,
    }))
  if (message.type === "surface")
    return geometry.set((current) =>
      current.surface === message.color ? current : { ...current, surface: message.color },
    )
  if (message.type === "pointer") {
    if (message.kind === "down") selected.set(true)
    else hot.set(false)
  }
}

export type Verdict = "ok" | "issue"
export interface Review {
  readonly verdict: Verdict
  readonly note: string
  readonly at: string
  readonly link?: string
}

const reviewKey = "ren.wb.review.v2"
const reviews = store<Readonly<Record<string, Review>>>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(reviewKey) ?? "{}") as Record<string, Review>
    } catch {
      return {}
    }
  })(),
)

export function setReview(story: string, review: Review | undefined) {
  const next = { ...reviews.get() }
  if (review) next[story] = review
  else delete next[story]
  localStorage.setItem(reviewKey, JSON.stringify(next))
  reviews.set(next)
}

export function replaceReviews(next: Record<string, Review>) {
  localStorage.setItem(reviewKey, JSON.stringify(next))
  reviews.set(next)
}

export const useReviews = reviews.use
export const getReviews = reviews.get

export function reviewMarkdown(stories: ReadonlyArray<StoryMeta>, all: Readonly<Record<string, Review>>) {
  const lines = [
    "# Ren workbench review",
    "",
    `Exported ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
    "",
  ]
  const marked = stories.filter((story) => all[story.id])
  const issues = marked.filter((story) => all[story.id]?.verdict === "issue")
  lines.push(
    `${marked.length} of ${stories.length} components reviewed: ${marked.length - issues.length} look good, ${issues.length} need work.`,
    "",
  )
  if (issues.length > 0) lines.push("## Needs work", "")
  for (const story of issues) {
    const review = all[story.id]
    lines.push(
      `- **${story.section} › ${story.title}**: ${review?.note || "(no note)"}${review?.link ? ` ([open](${review.link}))` : ""}`,
    )
  }
  const rest = stories.filter((story) => !all[story.id])
  if (rest.length > 0)
    lines.push("", "## Not reviewed yet", "", ...rest.map((story) => `- ${story.section} › ${story.title}`))
  return lines.join("\n")
}
