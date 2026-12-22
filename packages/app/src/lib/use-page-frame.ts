import { Option, Schema } from "effect"
import { Platform } from "../platform/platform.js"
import { PageHeights } from "./page-heights.js"

export function listenToFrame(frame: HTMLIFrameElement, origin: string, receive: (data: unknown) => void) {
  const source = frame.contentWindow
  if (!source) return () => undefined
  const listener = (event: MessageEvent<unknown>) => {
    if (event.source === source && frame.contentWindow === source && event.origin === origin) receive(event.data)
  }
  window.addEventListener("message", listener)
  return () => window.removeEventListener("message", listener)
}

export const isDark = () => document.documentElement.classList.contains("dark")

export function subscribeTheme(notify: () => void) {
  const observer = new MutationObserver(notify)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => observer.disconnect()
}

const themeVariables = [
  "--background",
  "--foreground",
  ...["muted", "card", "popover", "secondary", "accent", "primary"].flatMap((role) => [
    `--${role}`,
    `--${role}-foreground`,
  ]),
  "--destructive",
  "--border",
  "--input",
  "--ring",
  ...Array.from({ length: 6 }, (_, index) => `--chart-${index + 1}`),
  "--radius",
  "--font-sans",
  "--font-mono",
] as const

const FrameMessage = Schema.Union([
  Schema.Struct({ type: Schema.Literal("ready") }),
  Schema.Struct({ type: Schema.Literal("size"), height: Schema.Number }),
  Schema.Struct({ type: Schema.Literal("open-link"), href: Schema.String }),
  Schema.Struct({ type: Schema.Literal("open-image"), src: Schema.String, alt: Schema.String }),
])
const decodeFrameMessage = Schema.decodeUnknownOption(FrameMessage)

export type FrameImage = { readonly src: string; readonly alt: string }

export type Frame = {
  readonly id: string
  readonly title: string
  readonly srcdoc: string
  readonly onImage: (image: FrameImage) => void
}

export function usePageFrame({ id, zoom, onImage }: Frame & { zoom: number }) {
  const platform = Platform.usePlatform()
  const ref = (frame: HTMLIFrameElement | null) => {
    if (!frame) return
    const post = (message: unknown) => frame.contentWindow?.postMessage(message, "*")
    const postZoom = () => post({ type: "zoom", level: zoom / 100 })
    const postTheme = () => {
      const style = getComputedStyle(document.documentElement)
      post({
        type: "theme",
        scheme: isDark() ? "dark" : "light",
        vars: Object.fromEntries(themeVariables.map((name) => [name, style.getPropertyValue(name).trim()])),
      })
    }
    const disconnect = listenToFrame(frame, "null", (data) => {
      const decoded = decodeFrameMessage(data)
      if (Option.isNone(decoded)) return
      const message = decoded.value
      if (message.type === "ready") {
        postTheme()
        postZoom()
      }
      if (message.type === "size") {
        frame.style.height = `${message.height}px`
        PageHeights.set(platform.storage, id, message.height)
        frame.toggleAttribute("data-ready", true)
      }
      if (
        message.type === "open-link" &&
        navigator.userActivation.isActive &&
        URL.canParse(message.href) &&
        new URL(message.href).protocol === "https:"
      )
        platform.openExternal(message.href)
      if (message.type === "open-image" && message.src.startsWith("data:image/"))
        onImage({ src: message.src, alt: message.alt })
    })
    const unsubscribe = subscribeTheme(postTheme)
    postZoom()
    return () => {
      unsubscribe()
      disconnect()
    }
  }
  return { ref, height: PageHeights.get(platform.storage, id) }
}
