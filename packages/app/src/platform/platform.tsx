export * as Platform from "./platform.js"

import type { ChatAtoms, ChatHost } from "@ren/chat"
import type { Uploads } from "@ren/client/react"
import { createContext, use } from "react"
import type { ReactNode } from "react"
import type { Analytics } from "./analytics.js"

export interface Storage extends ChatHost.Storage {
  readonly subscribe: (listener: (key: string | null) => void) => () => void
}

export type ChatCache = ChatHost.Cache

export interface QueryStore {
  readonly kept: object | undefined
  readonly sign: (userId: string | undefined) => void
  readonly watch: (read: () => unknown) => () => void
}

export interface NotifyOptions {
  readonly id: string
  readonly silent: boolean
  readonly active?: () => boolean
  readonly onClick: () => void
}

interface Base {
  readonly serverUrl: string
  readonly appUrl: string
  readonly storage: Storage
  readonly windowStorage?: ChatHost.Storage
  readonly drafts?: ChatHost.Storage
  readonly chatCache?: ChatCache
  readonly queryStore?: QueryStore
  readonly openExternal: (url: string) => void
  readonly redirect?: (url: string) => void
  readonly blankTab?: () => Window | null
  readonly blankPopup?: () => Window | null
  readonly notify: (title: string, body: string, options: NotifyOptions) => Promise<void>
  readonly notificationPermission?: () => NotificationPermission | "unsupported"
  readonly requestNotifications?: () => Promise<boolean>
  readonly fetch?: typeof globalThis.fetch
  readonly upload?: Uploads.Transfer<Blob>
  readonly writeClipboardText?: (text: string) => Promise<void>
  readonly copyImage?: (src: string) => Promise<void>
  readonly saveFile?: (url: string, name: string) => void
  readonly authorizationQuery?: string | undefined
  readonly onLifecycle?: (listener: (event: ChatAtoms.Lifecycle) => void) => () => void
  readonly onUpdate?: (listener: () => void) => () => void
  readonly markSignedIn?: (signedIn: boolean) => void
  readonly analytics?: Analytics.Interface
}

export type Info =
  | (Base & { readonly platform: "web" })
  | (Base & { readonly platform: "desktop"; readonly os: "macos" | "windows" | "linux" })
  | (Base & { readonly platform: "mobile"; readonly os: "ios" | "android" })

const Context = createContext<Info | null>(null)

export function Provider(props: { value: Info; children: ReactNode }) {
  return <Context value={props.value}>{props.children}</Context>
}

export function usePlatform() {
  const value = use(Context)
  if (value === null) throw new Error("usePlatform must be used inside Platform.Provider")
  return value
}
