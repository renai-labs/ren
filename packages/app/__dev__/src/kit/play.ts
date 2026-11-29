/** What a story's `play` gets: enough to open a menu, hover a row or focus a field after the first paint. */
export interface Play {
  /** Waits for an element: a CSS selector, or `text=Exact label` (a button, link, tab, menu item or option). */
  readonly find: (target: string, timeout?: number) => Promise<HTMLElement>
  readonly click: (target: string | HTMLElement) => Promise<void>
  readonly hover: (target: string | HTMLElement) => Promise<void>
  readonly focus: (target: string | HTMLElement) => Promise<void>
  /** Presses a key on the focused element: "Enter", "Escape", "ArrowDown", "Control+k", "Meta+k". */
  readonly press: (key: string) => Promise<void>
  /** Types into the focused (or given) input, textarea or contenteditable. */
  readonly type: (text: string, target?: string | HTMLElement) => Promise<void>
  readonly wait: (ms: number) => Promise<void>
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const roles =
  "button, a, [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=switch], [role=checkbox], [role=radio], label, summary"

function query(target: string) {
  if (!target.startsWith("text=")) return document.querySelector<HTMLElement>(target)
  const wanted = target.slice(5).trim()
  const exact = [...document.querySelectorAll<HTMLElement>(roles)].find(
    (element) => (element.textContent ?? "").trim() === wanted || element.getAttribute("aria-label") === wanted,
  )
  return exact ?? null
}

async function find(target: string, timeout = 4000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const element = query(target)
    if (element) return element
    await wait(50)
  }
  throw new Error(`play: nothing matches ${target}`)
}

const resolve = (target: string | HTMLElement) => (typeof target === "string" ? find(target) : Promise.resolve(target))

const centre = (element: HTMLElement) => {
  const box = element.getBoundingClientRect()
  return { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }
}

const pointer = (element: HTMLElement, type: string, extra: PointerEventInit = {}) =>
  element.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      button: 0,
      view: window,
      ...centre(element),
      ...extra,
    }),
  )

const mouse = (element: HTMLElement, type: string) =>
  element.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      button: 0,
      view: window,
      ...centre(element),
    }),
  )

export const play: Play = {
  find,
  wait,
  click: async (target) => {
    const element = await resolve(target)
    element.scrollIntoView({ block: "nearest" })
    pointer(element, "pointerover")
    pointer(element, "pointerenter", { bubbles: false })
    pointer(element, "pointermove")
    pointer(element, "pointerdown", { buttons: 1 })
    mouse(element, "mousedown")
    element.focus({ preventScroll: true })
    pointer(element, "pointerup")
    mouse(element, "mouseup")
    element.click()
    await wait(120)
  },
  hover: async (target) => {
    const element = await resolve(target)
    element.scrollIntoView({ block: "nearest" })
    pointer(element, "pointerover")
    pointer(element, "pointerenter", { bubbles: false })
    mouse(element, "mouseover")
    mouse(element, "mouseenter")
    pointer(element, "pointermove")
    mouse(element, "mousemove")
    await wait(120)
  },
  focus: async (target) => {
    const element = await resolve(target)
    element.focus()
    await wait(60)
  },
  press: async (combo) => {
    const parts = combo.split("+")
    const key = parts.at(-1) ?? ""
    const init: KeyboardEventInit = {
      key,
      code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
      bubbles: true,
      cancelable: true,
      composed: true,
      ctrlKey: parts.includes("Control"),
      metaKey: parts.includes("Meta"),
      shiftKey: parts.includes("Shift"),
      altKey: parts.includes("Alt"),
    }
    const element = (document.activeElement as HTMLElement | null) ?? document.body
    element.dispatchEvent(new KeyboardEvent("keydown", init))
    element.dispatchEvent(new KeyboardEvent("keyup", init))
    await wait(120)
  },
  type: async (text, target) => {
    const element = target ? await resolve(target) : (document.activeElement as HTMLElement | null)
    if (!element) throw new Error("play: nothing is focused to type into")
    element.focus()
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      const proto = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
      Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(element, text)
      element.dispatchEvent(new Event("input", { bubbles: true }))
      element.dispatchEvent(new Event("change", { bubbles: true }))
    } else {
      document.execCommand("insertText", false, text)
    }
    await wait(80)
  },
}
