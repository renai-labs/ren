import { useEffect, useMemo, useRef } from "react"
import type { StageMessage } from "../protocol.js"
import { Canvas, type CanvasHandle } from "./canvas.js"
import { Coverage } from "./coverage.js"
import { Panel } from "./panel.js"
import { ReviewPage } from "./review-page.js"
import { entriesOf, orderedSections, Sidebar } from "./sidebar.js"
import {
  getView,
  onStageKey,
  onStageMessage,
  openStory,
  reload,
  setSelected,
  setView,
  useManifest,
  useView,
} from "./store.js"
import { Sweep } from "./sweep.js"

const editable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))

export function Workbench() {
  const manifest = useManifest()
  const view = useView()
  const canvas = useRef<CanvasHandle>(null)
  const visited = useRef(false)
  if (view.page !== "sweep") visited.current = true
  const stories = manifest.stories
  const ordered = useMemo(
    () => orderedSections(stories).flatMap((section) => section.stories.flatMap(entriesOf)),
    [stories],
  )
  const story =
    stories.find((candidate) => candidate.id === view.story) ?? (view.page === "" ? ordered[0]?.story : undefined)

  useEffect(() => {
    const received = (event: MessageEvent<StageMessage>) => {
      if (event.origin !== window.location.origin || event.data?.from !== "ren-stage") return
      onStageMessage(event.data)
    }
    window.addEventListener("message", received)
    return () => window.removeEventListener("message", received)
  }, [])

  useEffect(() => {
    if (story && view.page === "" && view.story !== story.id) setView({ story: story.id })
  }, [story, view.page, view.story])

  useEffect(() => {
    const press = (key: { phase: "down" | "up"; key: string; code: string; shift: boolean; mod: boolean }) => {
      if (key.code === "Space") return canvas.current?.hold(key.phase === "down")
      if (key.phase === "up" || key.mod) return
      const current = getView()
      if (key.key === "\\") return setView({ bare: !current.bare })
      if (current.page !== "") return
      if (key.code === "Digit1" && key.shift) return canvas.current?.fit()
      if (key.code === "Digit0") return canvas.current?.actual()
      if (key.key === "+" || key.key === "=") return canvas.current?.zoomBy(1.25)
      if (key.key === "-") return canvas.current?.zoomBy(0.8)
      if (key.key === "Escape") return setSelected(false)
      if (key.key === "[" || key.key === "]") {
        const at = ordered.findIndex(
          ({ story, part }) =>
            story.id === current.story &&
            (part === undefined || part === (current.values.part ?? story.controls.part?.value)),
        )
        const next = ordered[(at + (key.key === "]" ? 1 : -1) + ordered.length) % ordered.length]
        if (next) openStory(next.story.id, next.part === undefined ? {} : { part: next.part })
      }
    }
    const handler = (phase: "down" | "up") => (event: KeyboardEvent) => {
      if (event.defaultPrevented || editable(event.target)) return
      if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) event.preventDefault()
      else if (event.code === "Space") return
      press({ phase, key: event.key, code: event.code, shift: event.shiftKey, mod: event.metaKey || event.ctrlKey })
    }
    const down = handler("down")
    const up = handler("up")
    window.addEventListener("keydown", down)
    window.addEventListener("keyup", up)
    const stop = onStageKey(press)
    return () => {
      window.removeEventListener("keydown", down)
      window.removeEventListener("keyup", up)
      stop()
    }
  }, [ordered])

  const page =
    view.page === "coverage" ? (
      <Coverage stories={stories} />
    ) : view.page === "review" ? (
      <ReviewPage stories={stories} />
    ) : view.page === "sweep" ? (
      <Sweep stories={stories} scanning={manifest.scanning} />
    ) : null

  const showPanel = view.page === "" && story !== undefined && view.panel && !view.bare
  return (
    <div className="wb" data-bare={view.bare || undefined} data-panel={showPanel || undefined}>
      {view.bare ? null : <Sidebar manifest={manifest} />}
      <div className="wb-main">
        {view.page === "sweep" && !visited.current ? null : (
          <Canvas
            ref={canvas}
            story={story}
            hidden={page !== null}
            insets={{ left: view.bare ? 0 : 276, right: view.panel && !view.bare ? 324 : 0 }}
          />
        )}
        {page}
      </div>
      {showPanel && story ? <Panel story={story} onReload={reload} /> : null}
      {view.page === "" && story && !view.panel && !view.bare ? (
        <button type="button" className="wb-expand" onClick={() => setView({ panel: true })}>
          Controls
        </button>
      ) : null}
    </div>
  )
}
