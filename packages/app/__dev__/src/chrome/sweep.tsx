import { useEffect, useRef, useState } from "react"
import {
  stagePath,
  type ControlValue,
  type StageCommand,
  type StageMessage,
  type StoryMeta,
  type Theme,
  type Values,
} from "../protocol.js"
import { setView } from "./store.js"

interface Result {
  readonly story: string
  readonly label: string
  readonly values: Values
  readonly theme: Theme
  readonly crash?: string
  readonly timeout: boolean
  readonly errors: ReadonlyArray<string>
  readonly warnings: ReadonlyArray<string>
  readonly missing: ReadonlyArray<string>
  readonly scrolls: boolean
  readonly empty: boolean
  readonly ms: number
}

const noise = [
  /Download the React DevTools/u,
  /^\[vite\]/u,
  /error boundary you provided, CatchBoundary/u,
  /^Warning: Error in route match/u,
]
const stress = new Set(["Empty", "Sentences", "Unbreakable", "RTL"])

/** The defaults, then every control moved through each of its options on its own. */
function variationsOf(story: StoryMeta): ReadonlyArray<{ label: string; values: Values }> {
  const list: Array<{ label: string; values: Values }> = [{ label: "defaults", values: {} }]
  for (const [key, control] of Object.entries(story.controls)) {
    const options: ReadonlyArray<{ label: string; value: ControlValue }> =
      control.type === "select"
        ? (control.options ?? []).map((option) => ({ label: option.value, value: option.value }))
        : control.type === "boolean"
          ? [{ label: String(!control.value), value: !control.value }]
          : control.type === "text"
            ? (control.presets ?? []).filter((preset) => stress.has(preset.label))
            : (control.presets ?? [])
    const prerequisites = Object.fromEntries(
      Object.entries(control.when ?? {}).map(([name, allowed]) => {
        const current = story.controls[name]?.value
        return [name, current !== undefined && allowed.includes(current) ? current : allowed[0]!]
      }),
    )
    for (const option of options)
      if (option.value !== control.value)
        list.push({ label: `${key}=${option.label}`, values: { ...prerequisites, [key]: option.value } })
  }
  for (const preset of story.presets) list.push({ label: `preset ${preset.label}`, values: preset.values })
  return list
}

interface Lane {
  readonly ready: Promise<void>
  readonly check: (story: StoryMeta, variation: { label: string; values: Values }, theme: Theme) => Promise<Result>
  readonly dispose: () => void
}

/** One stage frame that stays loaded: each state is opened in it by message, so no frame is torn down while it loads. */
function createLane(index: number, host: HTMLElement): Lane {
  const id = `sweep-${index}`
  const frame = document.createElement("iframe")
  let run = 0
  let hello = () => undefined as void
  let listener: ((message: StageMessage) => void) | undefined
  let pending: StageCommand | undefined
  let asked = false
  const ready = new Promise<void>((resolve) => {
    hello = resolve
  })
  const received = (event: MessageEvent<StageMessage>) => {
    const message = event.data
    if (event.origin !== window.location.origin || message?.from !== "ren-stage" || message.frame !== id) return
    if (message.type === "hello") {
      hello()
      if (index === 0 && !asked)
        frame.contentWindow?.postMessage(
          { to: "ren-stage", type: "manifest" } satisfies StageCommand,
          window.location.origin,
        )
      asked = true
      if (pending) frame.contentWindow?.postMessage(pending, window.location.origin)
    } else if (message.run === run) listener?.(message)
  }
  window.addEventListener("message", received)
  frame.style.cssText = "width:1440px;height:900px;border:0"
  frame.src = `${stagePath}?frame=${id}`
  host.append(frame)
  return {
    ready,
    dispose: () => {
      window.removeEventListener("message", received)
      frame.remove()
    },
    check: (story, variation, theme) =>
      new Promise((resolve) => {
        run += 1
        const started = performance.now()
        const errors: string[] = []
        const warnings: string[] = []
        const missing: string[] = []
        let crash: string | undefined
        let scrolls = false
        let height = -1
        let settle: ReturnType<typeof setTimeout> | undefined
        const finish = (timeout: boolean) => {
          listener = undefined
          pending = undefined
          clearTimeout(limit)
          clearTimeout(settle)
          resolve({
            story: story.id,
            label: variation.label,
            values: variation.values,
            theme,
            ...(crash === undefined ? {} : { crash }),
            timeout,
            errors: [...new Set(errors)],
            warnings: [...new Set(warnings)],
            missing: [...new Set(missing)],
            scrolls: scrolls && story.kind !== "component",
            empty: !timeout && crash === undefined && story.kind === "component" && height >= 0 && height < 2,
            ms: Math.round(performance.now() - started),
          })
        }
        const limit = setTimeout(() => finish(true), 30000)
        listener = (message) => {
          if (message.type === "log" && !noise.some((pattern) => pattern.test(message.text)))
            (message.level === "error" ? errors : warnings).push(message.text)
          if (message.type === "request" && message.served === "missing")
            missing.push(`${message.method} ${message.path}`)
          if (message.type === "bounds") {
            scrolls = message.scrolls
            height = message.rect.height
          }
          if (message.type === "crash") crash = message.message
          if (message.type === "played" || message.type === "crash") {
            clearTimeout(settle)
            settle = setTimeout(() => finish(false), story.kind === "page" ? 2500 : 1200)
          }
        }
        const fill = story.kind !== "component"
        frame.style.width = `${fill && typeof story.width === "number" ? story.width : 1440}px`
        frame.style.height = `${fill && typeof story.height === "number" ? story.height : 900}px`
        const command: StageCommand = {
          to: "ren-stage",
          type: "update",
          params: {
            story: story.id,
            values: variation.values,
            theme,
            uiSize: 0,
            force: "",
            squeeze: false,
            frame: id,
            run,
          },
        }
        pending = command
        frame.contentWindow?.postMessage(command, window.location.origin)
      }),
  }
}

const bad = (result: Result) => result.crash !== undefined || result.timeout || result.errors.length > 0 || result.empty
const soft = (result: Result) => result.missing.length > 0 || result.scrolls

/**
 * `/__dev__/?view=sweep&c=<story id or prefix>&theme=dark|light|both` loads every option of every control once and lists what broke:
 * crashes, console errors, requests with no fixture, sideways scroll and stories that rendered nothing.
 */
export function Sweep(props: { stories: ReadonlyArray<StoryMeta>; scanning: boolean }) {
  const query = new URLSearchParams(window.location.search)
  const prefix = query.get("c") ?? ""
  const themes: ReadonlyArray<Theme> =
    query.get("theme") === "both" ? ["dark", "light"] : query.get("theme") === "light" ? ["light"] : ["dark"]
  const host = useRef<HTMLDivElement>(null)
  const [results, setResults] = useState<ReadonlyArray<Result>>([])
  const [done, setDone] = useState(false)
  const wanted = props.stories.filter((story) => story.id === prefix || story.id.startsWith(prefix))
  const total = wanted.reduce((sum, story) => sum + variationsOf(story).length, 0) * themes.length
  const ready = !props.scanning && wanted.length > 0
  const lanes = useRef<ReadonlyArray<Lane>>([])
  useEffect(() => {
    const element = host.current
    if (!element) return
    const created = [createLane(0, element)]
    lanes.current = created
    return () => {
      lanes.current = []
      for (const lane of created) lane.dispose()
    }
  }, [])
  useEffect(() => {
    if (!ready) return
    let cancelled = false
    const jobs = wanted.flatMap((story) =>
      variationsOf(story).flatMap((variation) => themes.map((theme) => ({ story, variation, theme }))),
    )
    const worker = async (lane: Lane) => {
      await lane.ready
      for (;;) {
        const job = jobs.shift()
        if (!job || cancelled) return
        const result = await lane.check(job.story, job.variation, job.theme)
        if (cancelled) return
        setResults((current) => [...current, result])
      }
    }
    setResults([])
    setDone(false)
    void Promise.all(lanes.current.map(worker)).then(() => {
      if (!cancelled) setDone(true)
    })
    return () => {
      cancelled = true
    }
  }, [ready, prefix])
  useEffect(() => {
    document.title = `${done ? "Sweep done" : "Sweep"} ${results.length}/${total}`
  }, [done, results.length, total])
  const failed = results.filter(bad)
  const flagged = results.filter((result) => !bad(result) && soft(result))
  const sorted = [...results].toSorted(
    (left, right) => Number(bad(right)) - Number(bad(left)) || Number(soft(right)) - Number(soft(left)),
  )
  return (
    <main className="wb-page">
      <header>
        <h1>Sweep {prefix ? <code>{prefix}</code> : "everything"}</h1>
        <p>
          {props.scanning ? "Scanning stories… " : ""}
          {results.length} of {total} states checked ({wanted.length} components). {failed.length} broken,{" "}
          {flagged.length} with warnings.
          {done ? " Done." : ""}
        </p>
      </header>
      <pre id="wb-sweep" data-done={done || undefined} hidden>
        {JSON.stringify({
          done,
          total,
          checked: results.length,
          broken: failed.length,
          flagged: flagged.length,
          results: sorted.filter((result) => bad(result) || soft(result)),
        })}
      </pre>
      <table>
        <tbody>
          {sorted.map((result) => (
            <tr key={`${result.story}|${result.label}|${result.theme}`}>
              <td>
                <i className="wb-dot" data-tone={bad(result) ? "bad" : soft(result) ? "warn" : "good"} />
                <button
                  type="button"
                  className="wb-link"
                  onClick={() =>
                    setView(
                      { page: "", story: result.story, values: result.values, theme: result.theme },
                      { push: true },
                    )
                  }
                >
                  {result.story} › {result.label}
                </button>
              </td>
              <td>
                {result.theme} · {result.ms}ms
              </td>
              <td>
                {result.crash ? <p data-tone="bad">Crashed: {result.crash}</p> : null}
                {result.timeout ? <p data-tone="bad">Never became ready (30s)</p> : null}
                {result.empty ? <p data-tone="bad">Rendered nothing</p> : null}
                {result.errors.map((text) => (
                  <p key={text} data-tone="bad">
                    {text}
                  </p>
                ))}
                {result.missing.map((text) => (
                  <p key={text} data-tone="warn">
                    No fixture: {text}
                  </p>
                ))}
                {result.scrolls ? <p data-tone="warn">Scrolls sideways</p> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div ref={host} style={{ position: "fixed", left: -20000, top: 0, visibility: "hidden" }} />
    </main>
  )
}
