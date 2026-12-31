export * as Overlay from "./overlay.js"

import type { Protocol } from "./protocol.js"

export interface Marker {
  readonly id: string
  readonly number: number
  readonly name: string
  readonly rect: Protocol.Rect
  readonly isActive: boolean
}

export interface Frame {
  readonly cursor: "none" | "crosshair" | "text"
  readonly markers: ReadonlyArray<Marker>
  readonly outlines: ReadonlyArray<{ readonly rect: Protocol.Rect; readonly style: "solid" | "dashed" | "flash" }>
  readonly hover?: { readonly rect: Protocol.Rect; readonly label: string }
}

export interface Editing {
  readonly text: string
  readonly name: string
  readonly element: Element
  readonly rect: () => Protocol.Rect
  readonly onSave: (text: string) => void
  readonly onCancel: () => void
}

const outlineGap = 3
const pinSize = 20

const styles = `
.shield { position: fixed; inset: 0; pointer-events: auto; }
.outline { position: fixed; top: 0; left: 0; box-sizing: border-box; border: 2px solid #268bff; border-radius: 6px; }
.dashed { border-style: dashed; }
.tag {
  position: fixed; top: 0; left: 0; box-sizing: border-box; max-width: min(320px, 100vw); padding: 3px 8px; overflow: hidden;
  border-radius: 6px; background: #268bff; color: #071a33; font: 500 12px/16px system-ui, sans-serif;
  text-overflow: ellipsis; white-space: nowrap;
}
.pin {
  position: fixed; top: 0; left: 0; display: grid; place-items: center; box-sizing: border-box;
  min-width: ${pinSize}px; height: ${pinSize}px; margin: 0; padding: 0 5px; border: 0; border-radius: ${pinSize / 2}px;
  background: #268bff; color: #071a33; font: 600 11px/1 system-ui, sans-serif; cursor: pointer; pointer-events: auto;
}
.pin::after { position: absolute; inset: -2px; content: ""; }
.pin:focus-visible, .pin.active { outline: 2px solid #071a33; outline-offset: 1px; box-shadow: 0 0 0 5px #fff; }
.editor {
  position: fixed; top: 0; left: 0; box-sizing: content-box; margin: 0; padding: 0; overflow: hidden; border: 0;
  border-radius: 2px; outline: 2px solid #268bff; outline-offset: 3px; field-sizing: content; resize: none;
  pointer-events: auto;
}
.status { position: fixed; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (prefers-reduced-motion: no-preference) {
  .flash { animation: flash 400ms ease-in-out 3 alternate; }
  @keyframes flash { from { opacity: 0.25; } to { opacity: 1; } }
}
`

const hostStyle: Readonly<Record<string, string>> = {
  all: "initial",
  position: "fixed",
  inset: "0",
  display: "block",
  width: "auto",
  height: "auto",
  margin: "0",
  padding: "0",
  border: "0",
  overflow: "visible",
  background: "none",
  "pointer-events": "none",
  "z-index": "2147483647",
}

const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(value, maximum))

const place = (element: HTMLElement, x: number, y: number) => {
  const transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
  if (element.style.transform !== transform) element.style.transform = transform
}

const surround = (element: HTMLElement, rect: Protocol.Rect) => {
  place(element, rect.x - outlineGap, rect.y - outlineGap)
  const width = `${Math.round(rect.width + outlineGap * 2)}px`
  const height = `${Math.round(rect.height + outlineGap * 2)}px`
  if (element.style.width !== width) element.style.width = width
  if (element.style.height !== height) element.style.height = height
}

const write = (element: Element, text: string) => {
  if (element.textContent !== text) element.textContent = text
}

const backgroundBehind = (element: Element | null): string => {
  if (!element) return "Canvas"
  const color = getComputedStyle(element).backgroundColor
  return color === "transparent" || color === "rgba(0, 0, 0, 0)" ? backgroundBehind(element.parentElement) : color
}

export const make = () => {
  const host = document.createElement("div")
  const root = host.attachShadow({ mode: "closed" })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(styles)
  root.adoptedStyleSheets = [sheet]
  for (const [name, value] of Object.entries(hostStyle)) host.style.setProperty(name, value, "important")
  host.setAttribute("data-annotations", "")
  host.popover = "manual"

  const append = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className: string) => {
    const element = document.createElement(tag)
    element.className = className
    root.append(element)
    return element
  }
  const shield = append("div", "shield")
  const status = append("div", "status")
  status.setAttribute("role", "status")
  const tag = append("div", "tag")
  tag.setAttribute("aria-hidden", "true")
  const outlines: Array<HTMLElement> = []
  const pins = new Map<string, HTMLButtonElement>()
  let editor: { readonly input: HTMLTextAreaElement; readonly editing: Editing } | undefined

  const raise = () => {
    if (editor) return
    if (host.matches(":popover-open")) host.hidePopover()
    host.showPopover()
  }

  const attach = () => {
    if (host.isConnected) return
    document.documentElement.append(host)
    raise()
  }

  const pinFor = (id: string) => {
    const existing = pins.get(id)
    if (existing) return existing
    const pin = append("button", "pin")
    pin.type = "button"
    pins.set(id, pin)
    return pin
  }

  const drawPins = (markers: ReadonlyArray<Marker>) => {
    const shown = new Set(markers.map((marker) => marker.id))
    for (const [id, pin] of pins) {
      if (shown.has(id)) continue
      pin.remove()
      pins.delete(id)
    }
    for (const marker of markers) {
      const pin = pinFor(marker.id)
      write(pin, String(marker.number))
      if (pin.ariaLabel !== marker.name) pin.ariaLabel = marker.name
      pin.classList.toggle("active", marker.isActive)
      const isOnScreen = marker.rect.x < innerWidth && marker.rect.x + marker.rect.width > 0
      const x = marker.rect.x + marker.rect.width - pinSize / 2
      place(
        pin,
        isOnScreen ? clamp(x, 0, document.documentElement.clientWidth - pinSize) : x,
        marker.rect.y - pinSize / 2 - (marker.isActive ? outlineGap : 0),
      )
    }
  }

  const drawOutlines = (frame: Frame) => {
    const wanted = [...frame.outlines, ...(frame.hover ? [{ rect: frame.hover.rect, style: "solid" as const }] : [])]
    for (const outline of outlines.splice(wanted.length)) outline.remove()
    for (const [index, outline] of wanted.entries()) {
      const element = outlines[index] ?? append("div", "outline")
      outlines[index] = element
      const className = `outline ${outline.style}`
      if (element.className !== className) element.className = className
      surround(element, outline.rect)
    }
  }

  const drawTag = (hover: Frame["hover"]) => {
    tag.hidden = !hover
    if (!hover) return
    write(tag, hover.label)
    const below = hover.rect.y + hover.rect.height + outlineGap * 2
    const y = below + tag.offsetHeight > innerHeight ? hover.rect.y - outlineGap * 2 - tag.offsetHeight : below
    const x = hover.rect.x + hover.rect.width + outlineGap - tag.offsetWidth
    place(
      tag,
      clamp(x, 0, Math.max(0, document.documentElement.clientWidth - tag.offsetWidth)),
      clamp(y, 0, Math.max(0, innerHeight - tag.offsetHeight)),
    )
  }

  const close = () => {
    const closing = editor
    editor = undefined
    closing?.input.remove()
    return closing?.editing
  }

  const save = () => {
    const text = editor?.input.value ?? ""
    close()?.onSave(text)
  }

  const edit = (editing: Editing) => {
    attach()
    const input = append("textarea", "editor")
    const style = getComputedStyle(editing.element)
    const rect = editing.rect()
    const background = backgroundBehind(editing.element)
    input.value = editing.text
    input.rows = 1
    input.maxLength = 2000
    input.ariaLabel = editing.name
    for (const name of ["font", "letter-spacing", "text-align", "text-transform", "line-height", "color"]) {
      input.style.setProperty(name, style.getPropertyValue(name))
    }
    input.style.background = `linear-gradient(${background}, ${background}), Canvas`
    input.style.minWidth = `${Math.ceil(rect.width)}px`
    input.style.minHeight = `${Math.ceil(rect.height)}px`
    input.style.maxWidth = `${Math.max(rect.width, innerWidth - rect.x - outlineGap * 2)}px`
    place(input, rect.x, rect.y)
    editor = { input, editing }
    input.focus({ preventScroll: true })
    if (root.activeElement !== input) return close()?.onCancel()
    return input.select()
  }

  return {
    host,
    attach,
    raise,
    edit,
    save,
    cancel: () => close()?.onCancel(),
    isEditing: () => Boolean(editor),
    isEditorAt: (x: number, y: number) => root.elementFromPoint(x, y) === editor?.input,
    announce: (text: string) => write(status, text),
    pinAt: (x: number, y: number) =>
      [...pins.keys()].findLast((id) => {
        const rect = pins.get(id)?.getBoundingClientRect()
        return rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
      }),
    focusedPin: () => [...pins.keys()].find((id) => pins.get(id) === root.activeElement),
    focusPin: (id: string) => pins.get(id)?.focus(),
    blurPin: () => {
      if (root.activeElement instanceof HTMLButtonElement) root.activeElement.blur()
    },
    draw: (frame: Frame) => {
      attach()
      shield.hidden = frame.cursor === "none"
      shield.style.cursor = frame.cursor === "none" ? "" : frame.cursor
      drawPins(frame.markers)
      drawOutlines(frame)
      drawTag(frame.hover)
      if (editor) {
        const rect = editor.editing.rect()
        place(editor.input, rect.x, rect.y)
      }
    },
    detach: () => {
      close()
      host.remove()
    },
  }
}
