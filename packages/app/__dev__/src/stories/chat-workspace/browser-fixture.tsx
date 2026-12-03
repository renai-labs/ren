import { useLayoutEffect, useRef, useState } from "react"
import { Effect } from "effect"
import type { ChatAtoms, ChatSession } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import type { Session } from "@ren/schema/session"
import { BrowserTab } from "../../../../src/features/session/workspace-streams.js"
import type { Browser } from "../../../../src/lib/browser.js"
import type { Ctx } from "../../kit/story.js"
import type { Play } from "../../kit/play.js"

const ids = ["workbenchbrowser"]
const none: string[] = []
const fixturePath = "/__dev__/src/fixtures/browser-view.html"
const initialPage = "https://docs.example.com/releases"
const service = `${(import.meta.env.VITE_REN_INTEGRATIONS_URL ?? "https://mcp.useren.ai").replace(/\/+$/u, "")}/browser/`

function transport(ctx: Ctx, host: HTMLElement) {
  const original = window.fetch
  const encoder = new TextEncoder()
  const history = [
    "https://docs.example.com/",
    ctx.text("address") || initialPage,
    "https://docs.example.com/releases/next",
  ]
  let index = 1,
    interrupted = false,
    views = 0
  let connection: ReadableStreamDefaultController<Uint8Array> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const info = (): Browser.Info => ({
    id: ids[0]!,
    liveView: new URL(fixturePath, location.origin).href,
    closed: ctx.is("session", "closed"),
    url: history[index]!,
    title: "Release checklist",
    canGoBack: index > 0,
    canGoForward: index < history.length - 1,
  })
  const emit = () => connection?.enqueue(encoder.encode(`data: ${JSON.stringify(info())}\n\n`))
  const fetch: typeof window.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href)
      if (!url.href.startsWith(service)) {
        if (url.origin !== location.origin) throw new Error("Workbench browser: external requests are disabled")
        return original.call(window, input, init)
      }
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError")
      if (url.href === `${service}watch`) {
        if (ctx.is("session", "watch-failed") && interrupted) return new Response(null, { status: 503 })
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            connection = c
            emit()
            if (ctx.is("session", "watch-failed", "reconnected") && !interrupted)
              timer = setTimeout(() => {
                if (connection !== c) return
                interrupted = true
                connection = undefined
                c.error(new Error("Fixture stream interrupted"))
              }, 220)
            signal?.addEventListener(
              "abort",
              () => {
                if (connection === c) {
                  connection = undefined
                  c.close()
                }
              },
              { once: true },
            )
          },
        })
        return new Response(stream, { headers: { "content-type": "text/event-stream" } })
      }
      if (url.href === `${service}navigate`) {
        if (ctx.is("interaction", "navigation-failed")) return new Response(null, { status: 503 })
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as { to: Browser.Navigate }) : undefined
        if (body && "url" in body.to) {
          history.splice(++index, history.length, body.to.url)
        } else if (body && body.to.history === "back") index = Math.max(0, index - 1)
        else if (body && body.to.history === "forward") index = Math.min(history.length - 1, index + 1)
        emit()
        return new Response(null, { status: 204 })
      }
      throw new Error("Unknown fixture browser request")
    },
    { preconnect: original.preconnect },
  )
  const listen = (e: MessageEvent) => {
    const frame = host.querySelector("iframe")?.contentWindow
    if (!frame || e.origin !== location.origin || e.source !== frame || e.data?.type !== "wb-browser-loaded") return
    views++
    const state = ctx.get("session")
    let status: string | null = "KERNEL_PLAYING"
    if (state === "connecting") status = null
    if (state === "paused") status = "KERNEL_PAUSED"
    if (state === "kernel-failed" || (state === "retry" && views === 1)) status = "KERNEL_CONNECTION_FAILED"
    frame.postMessage(
      { type: "wb-browser-init", status, acknowledge: !ctx.is("interaction", "awaiting-control") },
      location.origin,
    )
  }
  window.fetch = fetch
  window.addEventListener("message", listen)
  return () => {
    clearTimeout(timer)
    window.removeEventListener("message", listen)
    if (window.fetch === fetch) window.fetch = original
    connection?.close()
    connection = undefined
  }
}

export function BrowserFixture({ ctx, root }: { ctx: Ctx; root: Session.ID }) {
  const host = useRef<HTMLDivElement>(null)
  const [installed, setInstalled] = useState(false)
  const base = ChatReact.useAtoms()
  const [atoms] = useState(() => {
    const methods = {
      stop: () =>
        ctx.is("interaction", "stop-failed")
          ? Effect.die(new Error("Ren could not stop the active turn."))
          : Effect.void,
    } satisfies Pick<ChatSession.ChatSession, "stop">
    const session = new Proxy(methods as ChatSession.ChatSession, {
      get(target, key) {
        if (key !== "stop") throw new Error(`Unexpected browser fixture action: ${String(key)}`)
        return target.stop
      },
    })
    const run: ChatAtoms.ChatAtoms["run"] = (_registry, _id, action) => action(session)
    return { ...base, run }
  })
  useLayoutEffect(() => {
    if (!host.current) return
    const restore = transport(ctx, host.current)
    setInstalled(true)
    return restore
  }, [ctx])
  return (
    <div ref={host} className="flex h-full min-h-0 flex-col">
      <ChatReact.Provider atoms={atoms}>
        {installed ? (
          <BrowserTab root={root} ids={ctx.is("session", "none") ? none : ids} running={ctx.on("running")} />
        ) : null}
      </ChatReact.Provider>
    </div>
  )
}
export async function browserState(ctx: Ctx, play: Play) {
  if (ctx.is("session", "retry")) {
    await play.click("text=Try again")
    await play.find("text=Take control")
    return
  }
  if (ctx.is("session", "reconnected")) {
    await play.find("text=Try again")
    await play.find("text=Take control")
    return
  }
  if (!ctx.is("session", "playing") || ctx.is("interaction", "view")) return
  await play.find("text=Take control")
  if (ctx.is("interaction", "editing-address", "navigated")) {
    const input = await play.find('input[aria-label="Address"]')
    await play.type("docs.example.com/rollout", input)
    if (ctx.is("interaction", "navigated")) input.closest("form")?.requestSubmit()
  } else if (ctx.is("interaction", "went-back", "went-forward", "navigation-failed")) {
    await play.click(
      ctx.is("interaction", "went-back")
        ? "text=Back"
        : ctx.is("interaction", "went-forward")
          ? "text=Forward"
          : "text=Reload",
    )
  } else {
    await play.click("text=Take control")
    if (ctx.is("interaction", "gave-back")) await play.click("text=Give control back")
  }
}
