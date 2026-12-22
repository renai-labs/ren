export * as Notify from "./notify.js"

import { useEffect, useEffectEvent, useRef } from "react"
import { useNavigate } from "@tanstack/react-router"
import { Platform } from "../platform/platform.js"
import { ChatPreferences } from "./chat-preferences.js"
import { chatLink } from "./navigation.js"

const titles = {
  finished: "Ren finished",
  permissions: "Ren needs a permission",
  questions: "Ren has a question",
  errors: "Ren couldn’t finish",
} as const satisfies Record<ChatPreferences.NotificationKind, string>

export interface Request {
  readonly kind: "permissions" | "questions"
  readonly id: string
  readonly sessionID: string
}

type Notice = Request | { readonly kind: "errors" | "finished"; readonly id: string }

export function useChatNotifications(input: {
  readonly root: string
  readonly title: string
  readonly running: boolean
  readonly delegated: boolean
  readonly outcome: { readonly id: string; readonly failed: boolean } | undefined
  readonly requests: ReadonlyArray<Request>
}) {
  const platform = Platform.usePlatform()
  const navigate = useNavigate()
  const open = useRef(input.requests)
  const seen = useRef(new Set<string>())
  const wasRunning = useRef(input.running)
  const deliver = useEffectEvent((notice: Notice) => {
    const { kind, id } = notice
    const settings = ChatPreferences.notifications.read(platform.storage)
    if (!settings[kind]) return
    const root = input.root
    const child = "sessionID" in notice && notice.sessionID !== root ? notice.sessionID : undefined
    const active = () => open.current.some((current) => current.id === id)
    void platform.notify(titles[kind], input.title, {
      id: `${root}:${kind}:${id}`,
      silent: !settings.sound,
      ...("sessionID" in notice && { active }),
      onClick: () => void navigate({ ...chatLink(root), search: child === undefined ? {} : { child } }),
    })
  })

  useEffect(() => {
    open.current = input.requests
    for (const request of input.requests.filter((item) => !seen.current.has(item.id))) {
      seen.current.add(request.id)
      deliver(request)
    }
    const before = wasRunning.current
    wasRunning.current = input.running
    if (!before || input.running || input.delegated || !input.outcome) return
    deliver({ kind: input.outcome.failed ? "errors" : "finished", id: input.outcome.id })
  }, [input.requests, input.running, input.delegated, input.outcome, input.root])
}
