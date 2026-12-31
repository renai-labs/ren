export * as Page from "./page.js"

import {
  disposeBaselineStyles,
  freeze,
  getElementAtPoint,
  getElementBounds,
  getElementContext,
  getElementSelector,
  isElementGrabbable,
  unfreeze,
} from "react-grab/primitives"
import { Description } from "./description.js"
import { HostMessage } from "./host-message.js"
import { Identity } from "./identity.js"
import { Overlay } from "./overlay.js"
import type { Protocol } from "./protocol.js"
import { Replacements } from "./replacements.js"
import { Resolve } from "./resolve.js"
import { Route } from "./route.js"
import type { Target } from "./target.js"

type PageMessage<Message = Protocol.PageMessage> = Message extends Protocol.PageMessage
  ? Omit<Message, "annotations">
  : never

interface Point {
  readonly x: number
  readonly y: number
}

interface Mark {
  readonly id: string
  readonly target: Target.Info
  pin?: Protocol.Pin | undefined
  edit?: Protocol.Edit | undefined
  element?: Element | undefined
  text?: Text | undefined
  result?: Resolve.Result
  reported?: string
}

interface Stop {
  readonly element: Element
  readonly pin: string | undefined
}

const settleIntervalMs = 150
const settleRestFactor = 9
const flashMs = 1600
const focusWaitMs = 5000
const pickLimit = 50
const maximumTextLength = 2000

const focusEvents = ["focus", "blur", "focusin", "focusout"]
const editorEvents = ["beforeinput", "input", "change", "paste", "cut", "copy", "beforetoggle", "toggle"]
const inspectedEvents = [
  "pointerdown",
  "pointerup",
  "pointermove",
  "pointerout",
  "mousedown",
  "mouseup",
  "mousemove",
  "click",
  "auxclick",
  "dblclick",
  "contextmenu",
  "touchstart",
  "touchmove",
  "touchend",
  "dragstart",
  "drop",
  "submit",
  "keydown",
  "keypress",
  "keyup",
  "beforeinput",
  "paste",
  "cut",
]
const steps: Readonly<Record<string, 1 | -1>> = {
  Tab: 1,
  "Shift+Tab": -1,
  ArrowDown: 1,
  ArrowRight: 1,
  ArrowUp: -1,
  ArrowLeft: -1,
}
const pressEvents = new Set(["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick"])
const observedAttributes = [
  "alt",
  "aria-hidden",
  "aria-label",
  "aria-labelledby",
  "class",
  "contenteditable",
  "data-cy",
  "data-test",
  "data-test-id",
  "data-testid",
  "hidden",
  "id",
  "open",
  "placeholder",
  "role",
  "style",
  "title",
]

const round = (value: number) => Math.round(value * 100) / 100

const boundsOf = (element: Element): Protocol.Rect => {
  const bounds = getElementBounds(element)
  return { x: round(bounds.x), y: round(bounds.y), width: round(bounds.width), height: round(bounds.height) }
}

const isSameRect = (left: Protocol.Rect, right: Protocol.Rect) =>
  left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height

const selectorOf = (element: Element) => {
  const selector = getElementSelector(element)
  return selector.length <= 500 && !/\[(?!data-test|data-cy|role|aria-label)/.test(selector) ? selector : undefined
}

const scrollerAt = (element: Element | null, by: Point): Element | undefined =>
  (element ? [element, ...Identity.ancestorsOf(element)] : []).find((each) => {
    const style = getComputedStyle(each)
    const canScroll = (overflow: string, position: number, limit: number, delta: number) =>
      /auto|scroll|overlay/.test(overflow) && (delta < 0 ? position > 0 : delta > 0 && position < limit - 1)
    return (
      canScroll(style.overflowY, each.scrollTop, each.scrollHeight - each.clientHeight, by.y) ||
      canScroll(style.overflowX, each.scrollLeft, each.scrollWidth - each.clientWidth, by.x)
    )
  })

export const start = (hostOrigin: string) => {
  const post = (message: PageMessage) => window.parent.postMessage({ annotations: 1, ...message }, hostOrigin)
  const safely = (run: () => void) => {
    try {
      run()
    } catch {
      return
    }
  }

  const navigation = "navigation" in window ? window.navigation : undefined
  const overlay = Overlay.make()
  const observer = new MutationObserver((records) => safely(() => absorb(records)))
  const replacements = Replacements.make(() => observer.takeRecords())
  const view: Identity.View = {
    get route() {
      return Route.from(location)
    },
    readText: replacements.readText,
    isVisible: (element) => element.checkVisibility({ visibilityProperty: true }),
  }

  const loadId = performance.timeOrigin + Math.random()
  const marks = new Map<string, Mark>()
  let picks: ReadonlyArray<{ readonly element: Element; readonly target: Target.Info }> = []
  let mode: Protocol.Mode = "cursor"
  let pointer: Point | undefined
  let touch: Point | undefined
  let hovered: { readonly element: Element; readonly label: string } | undefined
  let selection: { element: Element; readonly target: Target.Info; rect: Protocol.Rect } | undefined
  let flash: { readonly element: Element; readonly until: number } | undefined
  let wantedFocus: { readonly id: string; readonly until: number } | undefined
  let reportedLocation: Protocol.Location | undefined
  let isReady = false
  let isDrawing = false
  let isIgnoringClick = false
  let nextSettleAt = 0
  let settleTimer: ReturnType<typeof setTimeout> | undefined

  const isGrabbable = (element: Element) =>
    element.ownerDocument === document && element !== overlay.host && isElementGrabbable(element)

  const isSelectable = (element: Element) =>
    isGrabbable(element) && (mode === "comment" || Boolean(Identity.plainText(element)))

  const refine = (element: Element) => {
    const lineage = [element, ...Identity.ancestorsOf(element)]
    const drawing = lineage.findLast((each) => each.localName === "svg")
    const field = Identity.fieldOf(element)
    if (field ?? drawing) return field ?? drawing
    const control = Identity.controlOf(element)
    const label = Identity.own(element, view).label
    return control && label !== "" && Identity.own(control, view).label === label ? control : element
  }

  const pick = (point: Point) => {
    const element = getElementAtPoint(point.x, point.y, { filter: isSelectable })
    return element && mode === "comment" ? refine(element) : (element ?? undefined)
  }

  const parentFor = (element: Element) =>
    Identity.controlOf(element) ??
    Identity.ancestorsOf(element).find((ancestor) => {
      if (!isGrabbable(ancestor)) return false
      const own = Identity.own(ancestor, view)
      return own.role !== "group" || own.label !== ""
    })

  const labelOf = (element: Element) => {
    const parent = Identity.contextOf(element, view)
    return Description.describe({ ...Identity.own(element, view), ...(parent && { parent }) })
  }

  const hover = (element: Element | undefined) => {
    if (hovered?.element === element) return
    hovered = element && { element, label: labelOf(element) }
    post({ type: "hover", label: hovered?.label ?? null })
  }

  const capture = (element: Element): Target.Info => {
    const selector = selectorOf(element)
    const target = { ...Identity.capture(element, view), ...(selector && { selector }) }
    picks = [{ element, target }, ...picks.filter((each) => each.element.isConnected)].slice(0, pickLimit)
    return target
  }

  const findSource = async (element: Element, target: Target.Info) => {
    if (!Object.keys(element).some((key) => key.startsWith("__reactFiber$"))) return
    const context = await getElementContext(element).finally(disposeBaselineStyles)
    const file = context.filePath?.split(/[?#]/).at(0)?.slice(-500)
    const source = {
      ...(context.componentName && { component: context.componentName.slice(0, 120) }),
      ...(file && { file }),
      ...(file && context.lineNumber && { line: context.lineNumber }),
    }
    if (selection?.element === element && Object.keys(source).length > 0) {
      post({ type: "sourceFound", target: { ...target, source } })
    }
  }

  const select = (element: Element) => {
    const target = capture(element)
    const rect = boundsOf(element)
    selection = { element, target, rect }
    post({ type: "selected", selection: { target, rect, canSelectParent: Boolean(parentFor(element)) } })
    findSource(element, target).catch(() => undefined)
    draw()
  }

  const editText = (element: Element) => {
    const text = Identity.plainText(element)
    if (!text || text.data.length > maximumTextLength) return
    const mark = [...marks.values()].find((each) => each.edit && each.text === text)
    const before = mark?.edit?.before ?? Identity.clean(replacements.readText(text))
    const target = mark?.target ?? capture(element)
    const shown = Identity.clean(text.data)
    const range = document.createRange()
    range.selectNodeContents(text)
    hover(undefined)
    pointer = undefined
    overlay.edit({
      text: shown,
      name: `Edit text: ${shown}`,
      element,
      rect: () => range.getBoundingClientRect(),
      onCancel: () => undefined,
      onSave: (written) => {
        const after = Identity.clean(written)
        if (after === "" || after === shown) return
        if (Identity.clean(text.data) === shown) replacements.replace(text, after)
        post({ type: "textEdited", edit: { ...(mark && { id: mark.id }), target, before, after } })
      },
    })
    draw()
  }

  const choose = (element: Element | undefined) => {
    if (!element) return
    if (mode === "comment") select(element)
    if (mode === "text") editText(element)
  }

  const hold = () => {
    if (mode === "comment") safely(() => freeze())
  }

  const newerText = (mark: Mark): Resolve.Result | undefined =>
    mark.edit && mark.element?.isConnected && mark.text?.isConnected
      ? { status: "changed", element: mark.element, current: mark.text.data }
      : undefined

  const locate = (mark: Mark): Resolve.Result => {
    const held: Resolve.Result = mark.element?.isConnected
      ? Resolve.holds(document, mark.target, mark.element, view)
      : { status: "missing" }
    if (held.status === "found" || held.status === "moved") return held
    const resolved = Resolve.resolve(document, mark.target, view)
    if (resolved.status === "found" || resolved.status === "moved") return resolved
    if (held.status === "changed") return held
    const isGone = resolved.status === "missing" && !resolved.reason
    return (isGone && newerText(mark)) || resolved
  }

  const showEdit = (mark: Mark, result: Resolve.Result): Resolve.Result => {
    if (!mark.edit || document.readyState !== "complete" || !("element" in result)) return result
    const text = Identity.plainText(result.element)
    const current = Identity.clean(text ? replacements.readText(text) : "")
    if (!text || current !== mark.edit.before) {
      return { status: "changed", element: result.element, current: current.slice(0, maximumTextLength) }
    }
    mark.text = text
    replacements.replace(text, mark.edit.after)
    return result.status === "changed" ? { status: "found", element: result.element } : result
  }

  const report = (mark: Mark, result: Resolve.Result) => {
    const current = result.status === "changed" ? result.current : undefined
    const reason = result.status === "missing" ? result.reason : undefined
    const key = [result.status, reason, current].join("\n")
    if (mark.reported === key) return
    mark.reported = key
    post({
      type: "resolved",
      resolution: {
        id: mark.id,
        status: result.status,
        rect: "element" in result ? boundsOf(result.element) : null,
        ...(reason && { reason }),
        ...(result.status === "changed" && { current: result.current }),
      },
    })
  }

  const showFocus = () => {
    if (!wantedFocus) return
    const result = marks.get(wantedFocus.id)?.result
    if (wantedFocus.until < performance.now()) wantedFocus = undefined
    if (!wantedFocus || !result || !("element" in result)) return
    wantedFocus = undefined
    const rect = result.element.getBoundingClientRect()
    if (rect.top < 0 || rect.left < 0 || rect.bottom > innerHeight || rect.right > innerWidth) {
      const isReduced = matchMedia("(prefers-reduced-motion: reduce)").matches
      result.element.scrollIntoView({ block: "center", inline: "nearest", behavior: isReduced ? "instant" : "smooth" })
    }
    flash = { element: result.element, until: performance.now() + flashMs }
  }

  const settleSelection = () => {
    if (!selection || selection.element.isConnected) return
    const result = Resolve.resolve(document, selection.target, view)
    if ("element" in result) {
      selection.element = result.element
      return
    }
    selection = undefined
    post({ type: "selectionMoved", rect: null })
  }

  const currentLocation = (): Protocol.Location => ({
    path: Route.from(location),
    title: document.title.slice(0, 200),
    ...(navigation && { canGoBack: navigation.canGoBack, canGoForward: navigation.canGoForward }),
  })

  const reportLocation = () => {
    const next = currentLocation()
    const isSame =
      reportedLocation?.path === next.path &&
      reportedLocation.title === next.title &&
      reportedLocation.canGoBack === next.canGoBack &&
      reportedLocation.canGoForward === next.canGoForward
    if (isSame) return
    reportedLocation = next
    post({ type: "route", location: next })
  }

  const settle = () => {
    clearTimeout(settleTimer)
    settleTimer = undefined
    const startedAt = performance.now()
    if (!isReady) return
    reportLocation()
    for (const mark of marks.values()) {
      const result = showEdit(mark, locate(mark))
      mark.result = result
      if ("element" in result) mark.element = result.element
      else if (mark.text) replacements.restore(mark.text)
      report(mark, result)
    }
    settleSelection()
    showFocus()
    const endedAt = performance.now()
    nextSettleAt = endedAt + Math.max(settleIntervalMs, (endedAt - startedAt) * settleRestFactor)
    draw()
  }

  const settleSoon = () => {
    if (settleTimer) return
    const waitMs = nextSettleAt - performance.now()
    if (waitMs <= 0) settle()
    else settleTimer = setTimeout(() => safely(settle), waitMs)
  }

  const absorb = (records: ReadonlyArray<MutationRecord>) => {
    const rewritten = records.flatMap((record) =>
      record.type === "characterData" && record.target instanceof Text ? [record.target] : [],
    )
    const affected = rewritten.filter((text) => replacements.isReplaced(text))
    for (const text of affected) replacements.forget(text)
    if (affected.length > 0) settle()
    else settleSoon()
  }

  const outlineOf = (mark: Mark): ReadonlyArray<"solid" | "dashed"> => {
    if (mark.pin?.isActive) return ["solid"]
    return mode === "text" && mark.edit ? ["dashed"] : []
  }

  const cursors = { cursor: "none", comment: "crosshair", text: "text" } as const

  const frame = (): Overlay.Frame => {
    const located = [...marks.values()].flatMap((mark) => {
      if (!mark.result || !("element" in mark.result) || !mark.result.element.isConnected) return []
      const rect = boundsOf(mark.result.element)
      return rect.width > 0 || rect.height > 0 ? [{ mark, rect }] : []
    })
    return {
      cursor: cursors[mode],
      markers: located.flatMap(({ mark, rect }) =>
        mark.pin
          ? [
              {
                id: mark.id,
                number: mark.pin.number,
                name: `Comment ${mark.pin.number}, ${Description.describe(mark.target)}`,
                rect,
                isActive: mark.pin.isActive,
              },
            ]
          : [],
      ),
      outlines: [
        ...located.flatMap(({ mark, rect }) => outlineOf(mark).map((style) => ({ rect, style }))),
        ...(selection ? [{ rect: selection.rect, style: "solid" as const }] : []),
        ...(flash ? [{ rect: boundsOf(flash.element), style: "flash" as const }] : []),
      ],
      ...(!selection && hovered && { hover: { rect: boundsOf(hovered.element), label: hovered.label } }),
    }
  }

  const refresh = () => {
    if (flash && (flash.until < performance.now() || !flash.element.isConnected)) flash = undefined
    if (hovered && !hovered.element.isConnected) hover(undefined)
    if (pointer && !overlay.isEditing()) hover(overlay.pinAt(pointer.x, pointer.y) ? undefined : pick(pointer))
    if (selection?.element.isConnected) {
      const rect = boundsOf(selection.element)
      if (!isSameRect(rect, selection.rect)) {
        selection.rect = rect
        post({ type: "selectionMoved", rect })
      }
    }
  }

  const draw = () => {
    if (isDrawing) return
    const isIdle = mode === "cursor" && !selection && !flash && ![...marks.values()].some((mark) => mark.pin)
    if (isIdle) return overlay.detach()
    isDrawing = true
    requestAnimationFrame(() => {
      isDrawing = false
      safely(() => {
        refresh()
        overlay.draw(frame())
      })
      safely(draw)
    })
  }

  const setMode = (next: Protocol.Mode) => {
    if (overlay.isEditing()) overlay.save()
    if (next !== "comment") unfreeze()
    if (next !== mode) {
      hover(undefined)
      pointer = undefined
      selection = undefined
      isIgnoringClick = false
    }
    mode = next
    hold()
  }

  const setMarks = (change: {
    readonly pins?: ReadonlyArray<Protocol.Pin>
    readonly edits?: ReadonlyArray<Protocol.Edit>
  }) => {
    const previous = [...marks.values()]
    const pins = change.pins ?? previous.flatMap((mark) => mark.pin ?? [])
    const edits = change.edits ?? previous.flatMap((mark) => mark.edit ?? [])
    const kept = new Map(marks)
    marks.clear()
    const pinsById = new Map(pins.map((pin) => [pin.id, pin]))
    const editsById = new Map(edits.map((edit) => [edit.id, edit]))
    for (const each of new Map<string, Protocol.Pin | Protocol.Edit>([...pinsById, ...editsById]).values()) {
      const existing = kept.get(each.id)
      const isKept = existing && Identity.isSame(existing.target, each.target)
      const known = picks.find((candidate) => Identity.isSame(candidate.target, each.target))
      marks.set(each.id, {
        ...(isKept ? existing : { element: known?.element }),
        id: each.id,
        target: each.target,
        pin: pinsById.get(each.id),
        edit: editsById.get(each.id),
      })
    }
    settle()
    if (change.edits) {
      replacements.restoreExcept(new Set([...marks.values()].flatMap((mark) => (mark.edit && mark.text) ?? [])))
    }
  }

  const go = (direction: "back" | "forward" | "reload") => {
    unfreeze()
    if (direction === "reload") return location.reload()
    const canGo = direction === "back" ? navigation?.canGoBack : navigation?.canGoForward
    if (!navigation || !canGo) return
    const result = direction === "back" ? navigation.back() : navigation.forward()
    result.committed?.catch(() => undefined)
    result.finished?.catch(() => undefined)
  }

  const goTo = (path: string) => {
    const url = URL.parse(path, location.origin)
    if (url?.origin !== location.origin) return
    unfreeze()
    location.assign(url)
  }

  const announceReady = () => {
    isReady = true
    for (const mark of marks.values()) delete mark.reported
    reportedLocation = currentLocation()
    post({ type: "ready", loadId, location: reportedLocation })
    settle()
  }

  const selectParent = () => {
    const parent = selection && parentFor(selection.element)
    if (parent) select(parent)
  }

  const receive = (message: Protocol.HostMessage) => {
    switch (message.type) {
      case "hello":
        if (document.readyState !== "loading") announceReady()
        return
      case "mode":
        setMode(message.mode)
        break
      case "pins":
        setMarks({ pins: message.pins })
        break
      case "edits":
        setMarks({ edits: message.edits })
        break
      case "focus":
        wantedFocus = { id: message.id, until: performance.now() + focusWaitMs }
        showFocus()
        break
      case "selectParent":
        selectParent()
        break
      case "clearSelection":
        selection = undefined
        break
      case "navigate":
        go(message.direction)
        break
      case "goTo":
        goTo(message.path)
        break
    }
    draw()
  }

  const press = (id: string) => post({ type: "pinPressed", id })

  const step = (by: 1 | -1) => {
    const pinsByElement = Map.groupBy(
      [...marks.values()].filter((mark) => mark.pin && mark.result && "element" in mark.result),
      (mark) => (mark.result && "element" in mark.result ? mark.result.element : undefined),
    )
    const items = Identity.elementsIn(document).flatMap((element): Array<Stop> => {
      if (!isSelectable(element)) return []
      const own = Identity.own(element, view)
      const isStop = mode === "text" || (own.role !== "group" && own.label !== "" && refine(element) === element)
      const pinStops = (pinsByElement.get(element) ?? []).map((mark) => ({ element, pin: mark.id }))
      return [isStop ? [{ element, pin: undefined }] : [], pinStops].flat()
    })
    const focused = overlay.focusedPin()
    const index = items.findIndex((item) => (focused ? item.pin === focused : item.element === hovered?.element))
    const next = items.at(index === -1 && by === -1 ? -1 : (index + by) % Math.max(items.length, 1))
    if (!next) return
    pointer = undefined
    next.element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" })
    if (next.pin) {
      hover(undefined)
      overlay.focusPin(next.pin)
      return
    }
    overlay.blurPin()
    hover(next.element)
    overlay.announce(hovered?.label ?? "")
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const isChoice = [" ", "Enter"].includes(event.key)
    if (isChoice && overlay.focusedPin()) return
    if (/^(?:.|Enter|Tab|Escape|Arrow\w+)$/u.test(event.key)) event.preventDefault()
    if (event.key === "Escape") return post({ type: "escape" })
    hold()
    if (isChoice) return choose(hovered?.element)
    const by = steps[event.shiftKey ? `Shift+${event.key}` : event.key]
    if (by) step(by)
  }

  const onEditorEvent = (event: Event) => {
    if (event instanceof KeyboardEvent) {
      if (event.type !== "keydown" || event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return
      event.preventDefault()
      if (event.key === "Enter") overlay.save()
      else overlay.cancel()
      return
    }
    if (!(event instanceof MouseEvent) || overlay.isEditorAt(event.clientX, event.clientY)) return
    if (event.cancelable) event.preventDefault()
    if (event.type !== "pointerdown") return
    overlay.save()
    isIgnoringClick = true
  }

  const onClick = (event: MouseEvent) => {
    const pin = event.detail === 0 ? overlay.focusedPin() : overlay.pinAt(event.clientX, event.clientY)
    if (pin) return press(pin)
    if (mode === "cursor" || event.detail === 0) return
    if (isIgnoringClick) {
      isIgnoringClick = false
      return
    }
    hold()
    choose(pick({ x: event.clientX, y: event.clientY }))
    if (event instanceof PointerEvent && event.pointerType === "touch") {
      pointer = undefined
      hover(undefined)
    }
  }

  const scrollBy = (event: Event, point: Point, by: Point) => {
    const scroller = scrollerAt(getElementAtPoint(point.x, point.y, { filter: isGrabbable }), by)
    if (scroller) scroller.scrollBy({ left: by.x, top: by.y, behavior: "instant" })
    event.stopImmediatePropagation()
  }

  const onTouch = (event: TouchEvent) => {
    const finger = event.touches.item(0)
    if (event.type === "touchmove" && touch && finger) {
      scrollBy(event, touch, { x: touch.x - finger.clientX, y: touch.y - finger.clientY })
    }
    touch = finger ? { x: finger.clientX, y: finger.clientY } : undefined
  }

  const onPointer = (event: PointerEvent) => {
    if (event.type === "pointerout" && !event.relatedTarget) {
      pointer = undefined
      hover(undefined)
    }
    if (event.type !== "pointermove" && event.type !== "pointerdown") return
    hold()
    if (event.type === "pointerdown") isIgnoringClick = false
    pointer = { x: event.clientX, y: event.clientY }
  }

  const inspect = (event: Event) => {
    if (event instanceof KeyboardEvent) {
      if (event.type === "keydown") onKeyDown(event)
      return
    }
    if ("TouchEvent" in window && event instanceof TouchEvent) return onTouch(event)
    if (event.cancelable) event.preventDefault()
    if (event.type === "click" && event instanceof MouseEvent) return onClick(event)
    if (event instanceof PointerEvent) onPointer(event)
  }

  const intercept = (event: Event) => {
    if (!event.isTrusted) return
    const isOurs = event.target === overlay.host
    const isOnPin =
      event instanceof MouseEvent && pressEvents.has(event.type) && Boolean(overlay.pinAt(event.clientX, event.clientY))
    if (mode === "cursor" && !isOurs && !isOnPin) return
    event.stopImmediatePropagation()
    if (overlay.isEditing()) return onEditorEvent(event)
    if (mode !== "cursor") return inspect(event)
    if (!isOurs) event.preventDefault()
    if (event.type === "click" && event instanceof MouseEvent) onClick(event)
  }

  const shieldFocus = (event: Event) => {
    const isOurs = event.target === overlay.host
    if (!isOurs && !(event instanceof FocusEvent && event.relatedTarget === overlay.host)) return
    event.stopImmediatePropagation()
    if (isOurs && event.type === "blur" && overlay.isEditing()) overlay.save()
  }

  const shieldEditor = (event: Event) => {
    if (event.target === overlay.host) event.stopImmediatePropagation()
  }

  const listen = (types: ReadonlyArray<string>, listener: (event: Event) => void) => {
    for (const type of types) {
      window.addEventListener(type, (event) => safely(() => listener(event)), {
        capture: true,
        passive: type.startsWith("touch") || type === "wheel",
      })
    }
  }

  listen(inspectedEvents, intercept)
  listen(focusEvents, shieldFocus)
  listen(editorEvents, shieldEditor)
  listen(["wheel"], (event) => {
    if (mode === "cursor" || !(event instanceof WheelEvent) || event.ctrlKey) return
    const unit = [1, 16, innerHeight][event.deltaMode] ?? 1
    scrollBy(event, { x: event.clientX, y: event.clientY }, { x: event.deltaX * unit, y: event.deltaY * unit })
  })
  listen(["toggle"], (event) => {
    if (event.target !== overlay.host && overlay.host.isConnected) overlay.raise()
  })
  listen(["popstate", "hashchange"], settleSoon)
  listen(["pagehide"], () => {
    if (overlay.isEditing()) overlay.save()
    unfreeze()
  })
  listen(["load"], (event) => {
    if (event.target === document) settle()
  })
  navigation?.addEventListener("currententrychange", () => safely(settleSoon))
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.origin !== hostOrigin || !HostMessage.is(event.data)) return
    const message = event.data
    safely(() => receive(message))
  })
  observer.observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: observedAttributes,
  })
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => safely(announceReady), { once: true })
  } else announceReady()
}
