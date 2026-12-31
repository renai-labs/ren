import { Host } from "../../src/host.js"
import type { Protocol } from "../../src/protocol.js"

interface Recorded {
  readonly name: string
  readonly value: unknown
}

const recorded: Array<Recorded> = []
const wire: Array<unknown> = []
const record = (name: string) => (value?: unknown) => {
  recorded.push({ name, value })
}

const open = (url: string, options: { readonly readyTimeoutMs?: number } = {}) => {
  const frame = document.createElement("iframe")
  frame.title = "App"
  frame.width = "900"
  frame.height = "700"
  frame.style.border = "0"
  frame.src = url
  window.addEventListener("message", (event) => wire.push(event.data))
  document.body.append(frame)
  return Host.make({
    frame,
    origin: new URL(url).origin,
    ...options,
    onReady: record("ready"),
    onRoute: record("route"),
    onHover: record("hover"),
    onSelected: record("selected"),
    onSourceFound: record("sourceFound"),
    onSelectionMoved: record("selectionMoved"),
    onTextEdited: record("textEdited"),
    onPinPressed: record("pinPressed"),
    onResolved: record("resolved"),
    onEscape: record("escape"),
    onUnavailable: record("unavailable"),
  })
}

interface HostPage {
  readonly recorded: ReadonlyArray<Recorded>
  readonly wire: ReadonlyArray<unknown>
  readonly open: typeof open
  host?: ReturnType<typeof open>
  readonly pin: (id: string, target: Protocol.Pin["target"]) => Protocol.Pin
}

declare global {
  interface Window {
    hostPage: HostPage
    shop: {
      readonly activations: Array<string>
      readonly rename: (heading: string) => void
      readonly setNames: (names: ReadonlyArray<string>) => void
      readonly replace: () => void
    }
  }
}

window.hostPage = {
  recorded,
  wire,
  open,
  pin: (id, target) => ({ id, number: 1, target, state: "draft", isActive: false }),
}
