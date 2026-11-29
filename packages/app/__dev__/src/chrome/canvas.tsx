import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react"
import { stagePath, type StageCommand, type StoryMeta } from "../protocol.js"
import {
  getView,
  mainFrame,
  onStageWheel,
  paramsOf,
  resetFrame,
  setHot,
  setSelected,
  setView,
  useEdits,
  useGeometry,
  useHealth,
  useHello,
  useHot,
  useManifest,
  useRun,
  useSelected,
  useView,
} from "./store.js"

const stageSrc = `${stagePath}?frame=${mainFrame}`

export interface CanvasHandle {
  readonly fit: () => void
  readonly actual: () => void
  readonly zoomBy: (factor: number) => void
  readonly hold: (panning: boolean) => void
}

interface Transform {
  readonly x: number
  readonly y: number
  readonly k: number
}

const clamp = (k: number) => Math.min(8, Math.max(0.05, k))
const desktop = { width: 1440, height: 900 }
const handles = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const

const idle: StoryMeta = {
  id: "",
  file: "",
  title: "",
  section: "",
  source: [],
  kind: "component",
  width: "hug",
  height: "hug",
  controls: {},
  presets: [],
}

export function Canvas(props: {
  ref: Ref<CanvasHandle>
  story: StoryMeta | undefined
  hidden: boolean
  insets: { readonly left: number; readonly right: number }
}) {
  const story = props.story ?? idle
  const run = useRun()
  const hello = useHello()
  const scanning = useManifest().scanning
  const view = useView()
  const geometry = useGeometry()
  const health = useHealth()
  const selected = useSelected()
  const hot = useHot()
  const viewport = useRef<HTMLDivElement>(null)
  const iframe = useRef<HTMLIFrameElement>(null)
  const [transform, setTransform] = useState<Transform>({ x: 0, y: 0, k: 1 })
  const live = useRef(transform)
  live.current = transform
  const [held, setHeld] = useState(false)
  const [dragging, setDragging] = useState(false)
  const component = story.kind === "component"
  const rect = geometry.rect

  const frame = component
    ? {
        width: Math.max(desktop.width, (rect?.width ?? 0) + 160),
        height: Math.max(desktop.height, (rect?.height ?? 0) + 160),
      }
    : {
        width:
          typeof view.width === "number" ? view.width : typeof story.width === "number" ? story.width : desktop.width,
        height:
          typeof view.height === "number"
            ? view.height
            : typeof story.height === "number"
              ? story.height
              : desktop.height,
      }
  const box =
    component && rect
      ? { x: rect.x - frame.width / 2, y: rect.y - frame.height / 2, width: rect.width, height: rect.height }
      : component
        ? undefined
        : { x: -frame.width / 2, y: -frame.height / 2, width: frame.width, height: frame.height }
  const boxRef = useRef(box)
  boxRef.current = box

  const mount = `${story.id}#${run}`
  useLayoutEffect(() => resetFrame(), [mount])

  const send = (command: StageCommand) => iframe.current?.contentWindow?.postMessage(command, window.location.origin)
  const wire = JSON.stringify(paramsOf(story, view, mainFrame, run))
  useEffect(() => {
    if (hello === 0 || story.id === "") return
    send({
      to: "ren-stage",
      type: "update",
      params: JSON.parse(wire) as Extract<StageCommand, { type: "update" }>["params"],
    })
  }, [wire, hello])
  const edits = useEdits()
  useEffect(() => {
    if (hello === 0) return
    const soon = setTimeout(() => send({ to: "ren-stage", type: "manifest" }), edits === 0 ? 0 : 600)
    return () => clearTimeout(soon)
  }, [hello, edits])

  const insets = useRef(props.insets)
  insets.current = props.insets
  const free = () => {
    const element = viewport.current
    const width = element?.clientWidth ?? 0
    const height = element?.clientHeight ?? 0
    const left = insets.current.left
    const right = insets.current.right
    return {
      width: Math.max(200, width - left - right),
      height,
      x: left + Math.max(200, width - left - right) / 2,
      y: height / 2,
    }
  }

  const centre = useCallback((k: number) => {
    const area = free()
    setTransform({ k, x: area.x, y: area.y })
  }, [])

  const fit = useCallback(() => {
    const target = boxRef.current
    if (!target) return centre(1)
    const area = free()
    const k = clamp(Math.min((area.width - 96) / target.width, (area.height - 140) / target.height, component ? 2 : 1))
    setTransform({ k, x: area.x - (target.x + target.width / 2) * k, y: area.y - (target.y + target.height / 2) * k })
  }, [centre, component])

  useLayoutEffect(() => {
    if (component) centre(1)
    else fit()
  }, [mount, component, centre, fit])

  const zoomAt = useCallback((clientX: number, clientY: number, factor: number) => {
    const element = viewport.current
    if (!element) return
    const bounds = element.getBoundingClientRect()
    const px = clientX - bounds.left
    const py = clientY - bounds.top
    setTransform((current) => {
      const k = clamp(current.k * factor)
      const ratio = k / current.k
      return { k, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio }
    })
  }, [])

  const zoomBy = useCallback(
    (factor: number) => {
      const element = viewport.current
      if (!element) return
      const bounds = element.getBoundingClientRect()
      const area = free()
      zoomAt(bounds.left + area.x, bounds.top + area.y, factor)
    },
    [zoomAt],
  )

  useImperativeHandle(props.ref, () => ({ fit, actual: () => zoomBy(1 / live.current.k), zoomBy, hold: setHeld }), [
    fit,
    zoomBy,
  ])

  const scroll = useCallback(
    (event: { clientX: number; clientY: number; deltaX: number; deltaY: number; zoom: boolean }) => {
      if (event.zoom) return zoomAt(event.clientX, event.clientY, Math.exp(-event.deltaY * 0.0022))
      setTransform((current) => ({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY }))
    },
    [zoomAt],
  )

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      scroll({
        clientX: event.clientX,
        clientY: event.clientY,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        zoom: event.ctrlKey || event.metaKey,
      })
    }
    element.addEventListener("wheel", wheel, { passive: false })
    const stop = onStageWheel((message) => {
      const bounds = iframe.current?.getBoundingClientRect()
      if (!bounds) return
      const k = live.current.k
      scroll({
        clientX: bounds.left + message.x * k,
        clientY: bounds.top + message.y * k,
        deltaX: message.deltaX,
        deltaY: message.deltaY,
        zoom: message.zoom,
      })
    })
    return () => {
      element.removeEventListener("wheel", wheel)
      stop()
    }
  }, [scroll])

  const pan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== 1) return
    event.preventDefault()
    const start = { x: event.clientX, y: event.clientY, at: live.current }
    const target = event.currentTarget
    target.setPointerCapture(event.pointerId)
    let moved = false
    const move = (now: PointerEvent) => {
      if (!moved && Math.hypot(now.clientX - start.x, now.clientY - start.y) < 3) return
      moved = true
      setDragging(true)
      setTransform({ k: start.at.k, x: start.at.x + now.clientX - start.x, y: start.at.y + now.clientY - start.y })
    }
    const up = () => {
      target.removeEventListener("pointermove", move)
      target.removeEventListener("pointerup", up)
      target.removeEventListener("pointercancel", up)
      setDragging(false)
      if (!moved) setSelected(false)
    }
    target.addEventListener("pointermove", move)
    target.addEventListener("pointerup", up)
    target.addEventListener("pointercancel", up)
  }

  const probe = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!rect || event.buttons !== 0) return
    const bounds = event.currentTarget.getBoundingClientRect()
    const k = live.current.k
    const x = (event.clientX - bounds.left) / k
    const y = (event.clientY - bounds.top) / k
    if (x >= rect.x - 4 && x <= rect.x + rect.width + 4 && y >= rect.y - 4 && y <= rect.y + rect.height + 4)
      setHot(true)
  }

  const resize = (event: React.PointerEvent<HTMLDivElement>, direction: (typeof handles)[number]) => {
    event.preventDefault()
    event.stopPropagation()
    const element = viewport.current
    if (!element) return
    const target = event.currentTarget
    target.setPointerCapture(event.pointerId)
    setDragging(true)
    const horizontal = direction.includes("e") || direction.includes("w")
    const vertical = direction.includes("n") || direction.includes("s")
    const move = (now: PointerEvent) => {
      const bounds = element.getBoundingClientRect()
      const current = live.current
      const wx = Math.abs((now.clientX - bounds.left - current.x) / current.k)
      const wy = Math.abs((now.clientY - bounds.top - current.y) / current.k)
      const corner = horizontal && vertical
      setView({
        ...(horizontal ? { width: Math.max(component ? 24 : 280, Math.round(wx * 2)) } : {}),
        ...(vertical && (!corner || !component || getView().height !== undefined || story.height !== "hug")
          ? { height: Math.max(component ? 16 : 200, Math.round(wy * 2)) }
          : {}),
      })
    }
    const up = () => {
      target.removeEventListener("pointermove", move)
      target.removeEventListener("pointerup", up)
      target.removeEventListener("pointercancel", up)
      setDragging(false)
    }
    target.addEventListener("pointermove", move)
    target.addEventListener("pointerup", up)
    target.addEventListener("pointercancel", up)
  }

  useEffect(() => {
    if (props.hidden) return
    document.title = story.id === "" ? "Ren workbench" : `${health.ready ? "" : "… "}${story.title} · Ren workbench`
  }, [props.hidden, story.id, story.title, health.ready])

  const k = transform.k
  const screen = box
    ? { left: transform.x + box.x * k, top: transform.y + box.y * k, width: box.width * k, height: box.height * k }
    : undefined
  const glass = component && !hot && !geometry.floating
  const grid = 24 * k
  const fixedWidth = component ? (view.width ?? story.width) !== "hug" : true
  const fixedHeight = component ? (view.height ?? story.height) !== "hug" : true
  return (
    <div
      ref={viewport}
      className="wb-canvas"
      data-kind={story.kind}
      data-theme={view.theme}
      data-held={held || undefined}
      data-dragging={dragging || undefined}
      hidden={props.hidden}
      style={{
        ...(component && geometry.surface ? { backgroundColor: geometry.surface } : {}),
        backgroundSize: `${grid}px ${grid}px`,
        backgroundPosition: `${transform.x}px ${transform.y}px`,
        ...(grid < 9 ? { backgroundImage: "none" } : {}),
      }}
      onPointerDown={pan}
    >
      <div className="wb-world" style={{ transform: `translate(${transform.x}px, ${transform.y}px) scale(${k})` }}>
        <div
          className="wb-frame"
          data-kind={story.kind}
          style={{ left: -frame.width / 2, top: -frame.height / 2, width: frame.width, height: frame.height }}
        >
          <iframe
            ref={iframe}
            src={stageSrc}
            title={story.title || "Stage"}
            style={{ width: frame.width, height: frame.height, colorScheme: view.theme }}
          />
          {glass ? <div className="wb-glass" onPointerMove={probe} /> : null}
        </div>
      </div>
      {screen ? (
        <>
          <button
            type="button"
            className="wb-name"
            data-selected={selected || undefined}
            style={{ left: screen.left, top: screen.top }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => setSelected(true)}
          >
            {component ? <i aria-hidden="true">◆</i> : null}
            {story.title}
          </button>
          {selected ? (
            <div className="wb-selection" style={screen}>
              {handles.map((direction) => (
                <div
                  key={direction}
                  className="wb-handle"
                  data-direction={direction}
                  title="Drag to resize. Double-click to go back to the component's own size."
                  onPointerDown={(event) => resize(event, direction)}
                  onDoubleClick={() => setView({ width: undefined, height: undefined })}
                />
              ))}
              <span className="wb-size" hidden={component && geometry.floating}>
                {fixedWidth ? Math.round(box?.width ?? 0) : `Hug ${Math.round(box?.width ?? 0)}`} ×{" "}
                {fixedHeight ? Math.round(box?.height ?? 0) : `Hug ${Math.round(box?.height ?? 0)}`}
              </span>
            </div>
          ) : null}
        </>
      ) : null}
      {health.ready ? null : (
        <div className="wb-loading">
          {story.id === "" ? (scanning ? "Loading components…" : "No components yet") : `Loading ${story.title}…`}
        </div>
      )}
      <div className="wb-zoom" onPointerDown={(event) => event.stopPropagation()}>
        <button type="button" onClick={() => zoomBy(1 / 1.25)} aria-label="Zoom out" title="Zoom out (−)">
          −
        </button>
        <button type="button" onClick={() => zoomBy(1 / live.current.k)} title="Zoom to 100% (0)">
          {Math.round(k * 100)}%
        </button>
        <button type="button" onClick={() => zoomBy(1.25)} aria-label="Zoom in" title="Zoom in (+)">
          +
        </button>
        <button type="button" onClick={fit} title="Zoom to fit (Shift+1)">
          Fit
        </button>
      </div>
    </div>
  )
}
