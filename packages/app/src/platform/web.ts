import { Schema, Option } from "effect"
import type { ChatHost } from "@ren/chat"
import { Analytics } from "./analytics.js"
import { DraftStore } from "./draft-store.js"
import { Listeners } from "./listeners.js"
import { Notifications } from "./notifications.js"
import type { Platform } from "./platform.js"

const decodeVersion = Schema.decodeUnknownOption(Schema.Struct({ version: Schema.String }))
const prefix = "ren."
const externalProtocols = new Set(["http:", "https:", "mailto:"])

const readMethods = new Set(["GET", "HEAD"])

function storage(area: "localStorage" | "sessionStorage", notify?: (key: string) => void): ChatHost.Storage {
  return {
    get: (key) => window[area].getItem(prefix + key) ?? undefined,
    set: (key, value) => {
      window[area].setItem(prefix + key, value)
      notify?.(key)
    },
    remove: (key) => {
      window[area].removeItem(prefix + key)
      notify?.(key)
    },
  }
}

function blank(name: string, features?: string) {
  const tab = window.open("", name, features)
  if (tab) tab.opener = null
  return tab
}

// oxlint-disable-next-line ren/no-comments -- The server tags its logs with the request's session replay. A custom header costs reads a CORS preflight (a full extra round trip), so only writes carry it: they send JSON and are preflighted anyway.
function replayHeaders(
  input: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1],
  analytics: Analytics.Interface | undefined,
) {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()
  const replay = readMethods.has(method) ? undefined : analytics?.replaySession()
  if (!replay) return {}
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  headers.set("x-posthog-session-id", replay)
  return { headers }
}

export function createWebPlatform(stores: {
  readonly large?: DraftStore.Large | undefined
  readonly chatCache?: Platform.ChatCache | undefined
  readonly queryStore?: Platform.QueryStore | undefined
}): Platform.Info {
  const notifications = Notifications.make()
  const channel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("ren-drafts")
  const posthogKey = import.meta.env.VITE_POSTHOG_KEY
  const posthogUiHost = import.meta.env.VITE_POSTHOG_UI_HOST
  const changes = Listeners.make<[string | null]>()
  window.addEventListener("storage", (event) => {
    if (event.storageArea !== localStorage) return
    if (event.key === null) changes.emit(null)
    else if (event.key.startsWith(prefix)) changes.emit(event.key.slice(prefix.length))
  })
  const version = import.meta.env.VITE_REN_VERSION
  const serverUrl = import.meta.env.VITE_REN_API_URL ?? window.location.origin
  const analytics = posthogKey
    ? Analytics.make({
        key: posthogKey,
        apiHost: import.meta.env.VITE_POSTHOG_HOST || "https://us.i.posthog.com",
        ...(posthogUiHost && { uiHost: posthogUiHost }),
      })
    : undefined
  return {
    ...(analytics && { analytics }),
    platform: "web",
    serverUrl,
    appUrl: window.location.origin,
    authorizationQuery: new URLSearchParams(window.location.search).has("sig")
      ? window.location.search.slice(1)
      : undefined,
    fetch: Object.assign(
      (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
        globalThis.fetch(input, { ...init, ...replayHeaders(input, init, analytics), credentials: "include" }),
      globalThis.fetch,
    ),
    upload: async (form, file, options) => {
      const body = new FormData()
      for (const [name, value] of Object.entries(form.fields)) body.append(name, value)
      body.append("file", file)
      const response = await globalThis.fetch(form.uploadUrl, { method: "POST", body, signal: options.signal })
      if (!response.ok) throw new Error(`The upload failed (${response.status}).`)
    },
    windowStorage: storage("sessionStorage"),
    storage: { ...storage("localStorage", changes.emit), subscribe: changes.subscribe },
    ...(stores.chatCache && { chatCache: stores.chatCache }),
    ...(stores.queryStore && { queryStore: stores.queryStore }),
    drafts: DraftStore.make(stores.large, channel),
    openExternal: (url) => {
      if (!externalProtocols.has(new URL(url).protocol)) return
      window.open(url, "_blank", "noopener,noreferrer")
    },
    redirect: (url) => {
      if (!externalProtocols.has(new URL(url).protocol)) return
      window.location.assign(url)
    },
    blankTab: () => blank("_blank"),
    blankPopup: () => {
      const width = Math.min(560, window.screen.availWidth)
      const height = Math.min(720, window.screen.availHeight)
      const left = Math.round(window.screenX + (window.outerWidth - width) / 2)
      const top = Math.round(window.screenY + (window.outerHeight - height) / 2)
      return blank("ren-sign-in", `popup,width=${width},height=${height},left=${left},top=${top}`)
    },
    notify: notifications.notify,
    notificationPermission: notifications.permission,
    requestNotifications: async () => {
      if (!("Notification" in window)) return false
      if (Notification.permission !== "default") return Notification.permission === "granted"
      return (await Notification.requestPermission().catch(() => "denied")) === "granted"
    },
    ...("clipboard" in navigator &&
      typeof navigator.clipboard.writeText === "function" && {
        writeClipboardText: (text: string) => navigator.clipboard.writeText(text),
      }),
    copyImage: (src) =>
      navigator.clipboard.write([
        new ClipboardItem({
          "image/png": new Promise<Blob>((resolve, reject) => {
            const image = new Image()
            image.crossOrigin = "anonymous"
            image.onerror = () => reject(new Error("The image failed to load"))
            image.onload = () => {
              const canvas = document.createElement("canvas")
              canvas.width = image.naturalWidth
              canvas.height = image.naturalHeight
              canvas.getContext("2d")?.drawImage(image, 0, 0)
              canvas.toBlob(
                (png) => (png ? resolve(png) : reject(new Error("The image failed to encode"))),
                "image/png",
              )
            }
            image.src = src
          }),
        }),
      ]),
    saveFile: (url, name) => {
      const link = document.createElement("a")
      link.href = url
      link.download = name
      link.click()
    },
    onLifecycle: (listener) => {
      const controller = new AbortController()
      const visibility = () => {
        if (document.visibilityState === "visible") listener("foreground")
      }
      document.addEventListener("visibilitychange", visibility, controller)
      window.addEventListener("online", () => listener("online"), controller)
      return () => controller.abort()
    },
    onUpdate: (listener) => {
      if (!version) return () => undefined
      const check = () => {
        void globalThis
          .fetch(`${import.meta.env.BASE_URL}version.json`, { cache: "no-cache" })
          .then((response) => response.json())
          .then((body) => {
            if (Option.exists(decodeVersion(body), (latest) => latest.version !== version)) listener()
          })
          .catch(() => undefined)
      }
      const restored = (event: PageTransitionEvent) => {
        if (event.persisted) check()
      }
      const timer = setInterval(check, 10 * 60_000)
      window.addEventListener("focus", check)
      window.addEventListener("pageshow", restored)
      return () => {
        clearInterval(timer)
        window.removeEventListener("focus", check)
        window.removeEventListener("pageshow", restored)
      }
    },
    markSignedIn: (signedIn) => {
      const secure = window.location.protocol === "https:" ? "; Secure" : ""
      document.cookie = `ren_signed_in=1; Path=/; Max-Age=${signedIn ? 7_776_000 : 0}; SameSite=Lax${secure}`
    },
  }
}
