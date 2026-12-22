export * as Notifications from "./notifications.js"

import { Option, Schema } from "effect"
import type { Platform } from "./platform.js"

const decodeClaims = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)))

const focusLock = "ren:notification-focus"
const claimsKey = "ren.notification-claims"
const maxClaims = 500

const focused = () => document.visibilityState === "visible" && document.hasFocus()

const claim = (id: string) => {
  const events = Option.getOrElse(decodeClaims(localStorage.getItem(claimsKey)), (): ReadonlyArray<string> => [])
  if (events.includes(id)) return false
  localStorage.setItem(claimsKey, JSON.stringify([...events, id].slice(-maxClaims)))
  return true
}

export function make() {
  const locks = navigator.locks as LockManager | undefined
  let release: (() => void) | undefined
  let pending = false

  const sync = () => {
    if (!locks) return
    if (!focused()) {
      release?.()
      release = undefined
      return
    }
    if (release || pending) return
    pending = true
    locks
      .request(focusLock, { mode: "shared" }, () => {
        pending = false
        return new Promise<void>((resolve) => {
          if (!focused()) return resolve()
          release = resolve
        })
      })
      .catch(() => {
        pending = false
      })
  }
  window.addEventListener("focus", sync)
  window.addEventListener("blur", sync)
  document.addEventListener("visibilitychange", sync)
  sync()

  const show = (title: string, body: string, options: Platform.NotifyOptions) => {
    if (options.active && !options.active()) return
    const notification = new Notification(title, { body, silent: options.silent, tag: options.id })
    notification.addEventListener("click", () => {
      window.focus()
      notification.close()
      options.onClick()
    })
  }

  return {
    permission: () => ("Notification" in window ? Notification.permission : ("unsupported" as const)),
    notify: async (title: string, body: string, options: Platform.NotifyOptions) => {
      if (!("Notification" in window) || Notification.permission !== "granted" || focused()) return
      if (!locks) {
        if (claim(options.id)) show(title, body, options)
        return
      }
      await locks.request(`ren:notification:${options.id}`, async () => {
        if (!claim(options.id)) return
        await locks.request(focusLock, { mode: "exclusive", ifAvailable: true }, (lock) => {
          if (lock) show(title, body, options)
        })
      })
    },
  }
}
