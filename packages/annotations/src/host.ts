export * as Host from "./host.js"

import { Option, Schema } from "effect"
import { Protocol } from "./protocol.js"
import type { Target } from "./target.js"

export interface Callbacks {
  readonly onReady?: (location: Protocol.Location) => void
  readonly onRoute?: (location: Protocol.Location) => void
  readonly onHover?: (label: string | null) => void
  readonly onSelected?: (selection: Protocol.Selection) => void
  readonly onSourceFound?: (target: Target.Info) => void
  readonly onSelectionMoved?: (rect: Protocol.Rect | null) => void
  readonly onTextEdited?: (edit: Protocol.TextEdit) => void
  readonly onPinPressed?: (id: string) => void
  readonly onResolved?: (resolution: Protocol.Resolution) => void
  readonly onEscape?: () => void
  readonly onUnavailable?: (reason: "blocked" | "failed") => void
}

export interface Options extends Callbacks {
  readonly frame: HTMLIFrameElement
  readonly origin: string
  readonly readyTimeoutMs?: number
}

export interface Interface {
  readonly isReady: () => boolean
  readonly setMode: (mode: Protocol.Mode) => void
  readonly setPins: (pins: ReadonlyArray<Protocol.Pin>) => void
  readonly setEdits: (edits: ReadonlyArray<Protocol.Edit>) => void
  readonly focus: (id: string) => void
  readonly selectParent: () => void
  readonly clearSelection: () => void
  readonly back: () => void
  readonly forward: () => void
  readonly reload: () => void
  readonly goTo: (path: string) => void
  readonly dispose: () => void
}

const ignore = () => undefined
const ignored: Required<Callbacks> = {
  onReady: ignore,
  onRoute: ignore,
  onHover: ignore,
  onSelected: ignore,
  onSourceFound: ignore,
  onSelectionMoved: ignore,
  onTextEdited: ignore,
  onPinPressed: ignore,
  onResolved: ignore,
  onEscape: ignore,
  onUnavailable: ignore,
}

const defaultReadyTimeoutMs = 5000

const decode = Schema.decodeUnknownOption(Protocol.PageMessage)

export const make = (options: Options): Interface => {
  const callbacks = { ...ignored, ...options }
  let mode: Protocol.Mode = "cursor"
  let pins: ReadonlyArray<Protocol.Pin> = []
  let edits: ReadonlyArray<Protocol.Edit> = []
  let wantedFocus: string | undefined
  let isReady = false
  let readyLoadId: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const post = (message: Protocol.HostMessage) =>
    options.frame.contentWindow?.postMessage({ annotations: 1, ...message }, options.origin)

  const send = (message: Protocol.HostMessage) => {
    if (isReady) post(message)
  }

  const greet = () => {
    if (options.frame.contentDocument) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      isReady = false
      callbacks.onUnavailable("blocked")
    }, options.readyTimeoutMs ?? defaultReadyTimeoutMs)
    post({ type: "hello" })
  }

  const onReady = (loadId: number, location: Protocol.Location) => {
    clearTimeout(timer)
    if (isReady && loadId === readyLoadId) return
    readyLoadId = loadId
    isReady = true
    callbacks.onReady(location)
    post({ type: "pins", pins })
    post({ type: "edits", edits })
    post({ type: "mode", mode })
    if (wantedFocus) post({ type: "focus", id: wantedFocus })
    wantedFocus = undefined
  }

  const receive = (message: Protocol.PageMessage) => {
    switch (message.type) {
      case "ready":
        return onReady(message.loadId, message.location)
      case "route":
        return callbacks.onRoute(message.location)
      case "hover":
        return callbacks.onHover(message.label)
      case "selected":
        return callbacks.onSelected(message.selection)
      case "sourceFound":
        return callbacks.onSourceFound(message.target)
      case "selectionMoved":
        return callbacks.onSelectionMoved(message.rect)
      case "textEdited":
        return callbacks.onTextEdited(message.edit)
      case "pinPressed":
        return callbacks.onPinPressed(message.id)
      case "resolved":
        return callbacks.onResolved(message.resolution)
      case "escape":
        return callbacks.onEscape()
      case "unavailable":
        return callbacks.onUnavailable(message.reason)
    }
  }

  const onMessage = (event: MessageEvent) => {
    if (event.source !== options.frame.contentWindow || event.origin !== options.origin) return
    const message = decode(event.data)
    if (Option.isSome(message)) receive(message.value)
  }

  window.addEventListener("message", onMessage)
  options.frame.addEventListener("load", greet)
  greet()

  return {
    isReady: () => isReady,
    setMode: (next) => {
      mode = next
      send({ type: "mode", mode })
    },
    setPins: (next) => {
      pins = next
      send({ type: "pins", pins })
    },
    setEdits: (next) => {
      edits = next
      send({ type: "edits", edits })
    },
    focus: (id) => {
      if (isReady) post({ type: "focus", id })
      else wantedFocus = id
    },
    selectParent: () => send({ type: "selectParent" }),
    clearSelection: () => send({ type: "clearSelection" }),
    back: () => send({ type: "navigate", direction: "back" }),
    forward: () => send({ type: "navigate", direction: "forward" }),
    reload: () => send({ type: "navigate", direction: "reload" }),
    goTo: (path) => send({ type: "goTo", path }),
    dispose: () => {
      send({ type: "mode", mode: "cursor" })
      send({ type: "pins", pins: [] })
      send({ type: "edits", edits: [] })
      isReady = false
      clearTimeout(timer)
      window.removeEventListener("message", onMessage)
      options.frame.removeEventListener("load", greet)
    },
  }
}

export const toFrameRect = (
  rect: Protocol.Rect,
  view: { readonly scale: number; readonly offset: { readonly x: number; readonly y: number } },
): Protocol.Rect => ({
  x: view.offset.x + rect.x * view.scale,
  y: view.offset.y + rect.y * view.scale,
  width: rect.width * view.scale,
  height: rect.height * view.scale,
})
