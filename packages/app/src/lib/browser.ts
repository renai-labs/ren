export * as Browser from "./browser.js"

import { useEffect, useEffectEvent, useReducer, useState } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import type { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import { Effect, Function, Option, Schedule, Schema } from "effect"
import { Sse } from "effect/encoding"

export const Info = Schema.Struct({
  id: Schema.String,
  liveView: Schema.String,
  closed: Schema.Boolean,
  url: Schema.String,
  title: Schema.String,
  canGoBack: Schema.Boolean,
  canGoForward: Schema.Boolean,
})
export type Info = typeof Info.Type

export type Navigate = { readonly url: string } | { readonly history: "back" | "forward" | "reload" }

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.NullOr(Info)))

const service = `${(import.meta.env.VITE_REN_INTEGRATIONS_URL ?? "https://mcp.useren.ai").replace(/\/+$/u, "")}/browser`

const sessionId = /"session_id"\s*:\s*"([a-z0-9]{8,64})"/gu

const toolIds = Function.memoize((state: SessionMessage.ToolState) => {
  const texts = [
    typeof state.input === "string" ? state.input : JSON.stringify(state.input),
    "metadata" in state ? JSON.stringify(state.metadata ?? {}) : "",
    ...("content" in state
      ? (state.content ?? []).flatMap((content) => (content.type === "text" ? [content.text] : []))
      : []),
  ]
  return texts.flatMap((text) => [...text.matchAll(sessionId)].map((match) => match[1] ?? ""))
})

export const idsOf = Function.memoize((messages: ReadonlyArray<SessionMessage.Info>) => {
  const ids = messages.flatMap((message) =>
    message.type === "assistant"
      ? message.content.flatMap((part) => (part.type === "tool" ? toolIds(part.state) : []))
      : [],
  )
  return [...new Set(ids)]
})

const post = async (path: "/" | "/watch" | "/navigate", body: object, signal?: AbortSignal) => {
  const response = await globalThis.fetch(`${service}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "omit",
    ...(signal && { signal }),
  })
  if (response.ok) return response
  void response.body?.cancel().catch(() => undefined)
  throw new Error(path === "/navigate" ? "The browser couldn’t open that page." : "Ren couldn’t read the browser.")
}

export function useAutoOpen(
  root: Session.ID,
  input: { ids: ReadonlyArray<string>; running: boolean; onOpen: () => void },
) {
  const opened = useQuery({
    // ast-grep-ignore: no-query-key-literal -- the browser integration is separate from the generated Ren API
    queryKey: ["browser", root, input.ids, input.running],
    enabled: input.ids.length > 0,
    staleTime: Number.POSITIVE_INFINITY,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const response = await post("/", { ids: input.ids }, signal)
      return Option.getOrNull(decode(await response.text()))
    },
    select: (info) => (info?.closed === false ? info.id : undefined),
  }).data
  const open = useEffectEvent(input.onOpen)
  useEffect(() => {
    if (opened) open()
  }, [opened])
}

export function useWatch(root: Session.ID, ids: ReadonlyArray<string>) {
  const [state, setState] = useState<{ root: Session.ID; info: Info | null; failed: boolean }>()
  const [attempt, retry] = useReducer((value: number) => value + 1, 0)
  const joined = ids.join()
  useEffect(() => {
    if (!joined) return
    const watched = joined.split(",")
    const watch = Effect.tryPromise(async (signal) => {
      const response = await post("/watch", { ids: watched }, signal)
      if (!response.body) throw new Error("Ren couldn’t read the browser.")
      const parser = Sse.makeParser((event) => {
        if (signal.aborted || event._tag !== "Event") return
        const info = decode(event.data)
        if (Option.isSome(info)) setState({ root, info: info.value, failed: false })
      })
      const events = new WritableStream<string>({
        write(chunk) {
          const error = parser.feed(chunk)
          if (error) throw error
        },
      })
      await response.body.pipeThrough(new TextDecoderStream()).pipeTo(events, { signal })
    })
    const failed = Effect.sync(() =>
      setState((current) => (current?.root === root ? { ...current, failed: true } : current)),
    )
    return Effect.runCallback(
      Effect.repeat(
        Effect.catch(watch, () => failed),
        Schedule.spaced("1 second"),
      ),
    )
  }, [root, joined, attempt])
  const current = state?.root === root ? state : undefined
  return {
    info: current?.info,
    failed: current?.failed === true,
    attempt,
    retry,
    navigate: (to: Navigate) => post("/navigate", { ids, to }),
  }
}
