import type { StageMessage } from "../protocol.js"

type Body<Message> = Message extends unknown ? Omit<Message, "from" | "frame"> : never

export type Post = (message: Body<StageMessage>) => void

export function createPost(frame: string, run: () => number): Post {
  return (message) => {
    if (window.parent === window) return
    window.parent.postMessage({ from: "ren-stage", frame, run: run(), ...message }, window.location.origin)
  }
}

const text = (values: ReadonlyArray<unknown>) =>
  values
    .map((value) => {
      if (value instanceof Error) return `${value.name}: ${value.message}`
      if (typeof value === "string") return value
      try {
        return JSON.stringify(value)
      } catch {
        return String(value)
      }
    })
    .join(" ")
    .slice(0, 600)

export function watchConsole(post: Post, expected: () => boolean) {
  for (const level of ["error", "warn"] as const) {
    const original = console[level].bind(console)
    console[level] = (...values: unknown[]) => {
      original(...values)
      const message = text(values)
      if (expected() && message.includes("error boundary you provided")) return
      post({ type: "log", level, text: message })
    }
  }
  window.addEventListener("error", (event) => post({ type: "log", level: "error", text: `Uncaught: ${event.message}` }))
  window.addEventListener("unhandledrejection", (event) =>
    post({ type: "log", level: "error", text: `Unhandled rejection: ${text([event.reason])}` }),
  )
}

const floating = "[data-sonner-toast], [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=tooltip]"

/** Something is drawn outside the component's own box: a menu, a popover, a dialog, a tooltip, a toast. */
function hasFloating() {
  for (const child of document.body.children) {
    if (child.id === "root" || child.tagName === "SCRIPT" || child.tagName === "STYLE" || child.tagName === "LINK")
      continue
    if (child.childElementCount > 0 || child.shadowRoot) return true
  }
  return document.querySelector(floating) !== null
}

/**
 * Tells the workbench where the component is, so it can draw the selection box around it, and whether anything
 * floats outside that box, in which case the whole frame takes pointer events.
 */
export function watchGeometry(post: Post, fill: () => boolean) {
  let last = ""
  let rect = { x: 0, y: 0, width: 0, height: 0 }
  let open = false
  const measure = () => {
    requestAnimationFrame(measure)
    const whole = fill()
    const root = whole ? null : document.querySelector<HTMLElement>("[data-stage-root]")
    const box = root?.getBoundingClientRect()
    if (!whole && !box) return
    rect = box
      ? { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }
      : { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }
    open = box ? hasFloating() : true
    const element = document.documentElement
    const scrolls = element.scrollWidth > element.clientWidth + 1
    const key = `${rect.x},${rect.y},${rect.width},${rect.height},${open},${scrolls}`
    if (key === last) return
    last = key
    post({ type: "bounds", rect, floating: open, scrolls })
  }
  requestAnimationFrame(measure)
  const again = () => {
    last = ""
  }

  const inside = (x: number, y: number) =>
    x >= rect.x - 6 && x <= rect.x + rect.width + 6 && y >= rect.y - 6 && y <= rect.y + rect.height + 6
  window.addEventListener("pointerdown", () => post({ type: "pointer", kind: "down" }), true)
  window.addEventListener(
    "pointermove",
    (event) => {
      if (!open && event.buttons === 0 && !inside(event.clientX, event.clientY))
        post({ type: "pointer", kind: "leave" })
    },
    true,
  )
  document.documentElement.addEventListener("mouseleave", (event) => {
    if (event.buttons === 0) post({ type: "pointer", kind: "leave" })
  })
  return again
}

function consumes(event: WheelEvent) {
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
  const delta = horizontal ? event.deltaX : event.deltaY
  for (let node = event.target instanceof Element ? event.target : null; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    const overflow = horizontal ? style.overflowX : style.overflowY
    const scrolls = overflow === "auto" || overflow === "scroll" || node === document.documentElement
    if (!scrolls) continue
    const position = horizontal ? node.scrollLeft : node.scrollTop
    const limit = horizontal ? node.scrollWidth - node.clientWidth : node.scrollHeight - node.clientHeight
    if (limit <= 1) continue
    if ((delta < 0 && position > 0) || (delta > 0 && position < limit - 1)) return true
  }
  return false
}

const editable = (element: Element | null) =>
  element instanceof HTMLElement &&
  (element.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(element.tagName) ||
    element.tabIndex >= 0)

/** Scrolling and shortcuts the component does not use go to the canvas: scroll pans, ctrl/cmd+scroll zooms, space pans. */
export function forwardInput(post: Post) {
  window.addEventListener(
    "wheel",
    (event) => {
      const zoom = event.ctrlKey || event.metaKey
      if (!zoom && consumes(event)) return
      event.preventDefault()
      post({ type: "wheel", x: event.clientX, y: event.clientY, deltaX: event.deltaX, deltaY: event.deltaY, zoom })
    },
    { passive: false, capture: true },
  )
  for (const phase of ["down", "up"] as const)
    window.addEventListener(`key${phase}`, (event) => {
      const active = document.activeElement
      if (event.defaultPrevented || (active && active !== document.body && editable(active))) return
      if (event.code === "Space") event.preventDefault()
      post({
        type: "key",
        phase,
        key: event.key,
        code: event.code,
        shift: event.shiftKey,
        mod: event.metaKey || event.ctrlKey,
      })
    })
}
