import type { Platform } from "../../../../src/platform/platform.js"

const prefix = "ren."

export function createMockPlatform(options: {
  readonly fetch: typeof globalThis.fetch
  readonly storage: Readonly<Record<string, unknown>>
}): Platform.Info {
  const values = new Map<string, string>(
    Object.entries(options.storage).map(([key, value]) => [key, JSON.stringify(value)] as const),
  )
  const listeners = new Set<(key: string | null) => void>()
  const windowValues = new Map<string, string>()
  const drafts = new Map<string, string>()
  const note = (what: string) => console.info(`[workbench] ${what}`)
  return {
    platform: "web",
    serverUrl: "http://mock.ren",
    appUrl: window.location.origin,
    authorizationQuery: undefined,
    fetch: options.fetch,
    upload: () => new Promise<void>((resolve) => setTimeout(resolve, 1200)),
    storage: {
      get: (key) => values.get(key),
      set: (key, value) => {
        values.set(key, value)
        for (const listener of listeners) listener(key)
      },
      remove: (key) => {
        values.delete(key)
        for (const listener of listeners) listener(key)
      },
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    windowStorage: {
      get: (key) => windowValues.get(prefix + key),
      set: (key, value) => void windowValues.set(prefix + key, value),
      remove: (key) => void windowValues.delete(prefix + key),
    },
    drafts: {
      get: (key) => drafts.get(key),
      set: (key, value) => void drafts.set(key, value),
      remove: (key) => void drafts.delete(key),
    },
    openExternal: (url) => note(`open ${url}`),
    redirect: (url) => note(`redirect to ${url}`),
    blankTab: () => null,
    blankPopup: () => null,
    notify: async (title) => note(`notification: ${title}`),
    notificationPermission: () => "default",
    requestNotifications: async () => false,
    writeClipboardText: async (text) => note(`copied ${text.slice(0, 60)}`),
    copyImage: async () => note("copied an image"),
    saveFile: (_url, name) => note(`save ${name}`),
    onLifecycle: () => () => undefined,
  }
}
