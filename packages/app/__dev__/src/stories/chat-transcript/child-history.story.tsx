import { useState } from "react"
import { useAtomValue } from "@effect/atom-react"
import { ChatAtoms, ChatState } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import { Session } from "@ren/schema/session"
import { SessionCapabilities } from "@ren/schema/session/capabilities"
import { SessionEvent } from "@ren/schema/session/event"
import { SessionInfo } from "@ren/schema/session/info"
import { SessionMessage } from "@ren/schema/session/message"
import { SessionModel } from "@ren/schema/session/model"
import { DateTime, Effect, Layer, Schema } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { AsyncResult, Atom } from "effect/reactivity"
import { SubagentThread } from "../../../../src/features/session/subagent-thread.js"
import { fail } from "../../kit/mock/fetch.js"
import { control, story } from "../../kit/story.js"
import { assistant, at, chats, model, recordedAt, text, user } from "./chat.js"

type Data = "loaded" | "pending" | "empty" | "failed" | "retry"

const root = Session.ID.make(chats.slugify.id)
const child = Session.ID.make("ses_01M8BEHZ00000000000REVIEW01")
const chatUrl = "http://chat.mock"
const token = "story-token"
const expiresAt = "2030-01-01T00:00:00.000Z"

const tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

const rootInfo: SessionInfo.Info = {
  id: root,
  title: "Slugify the release notes",
  agent: "ren",
  model,
  cost: 0,
  tokens,
  time: { created: at(recordedAt - 600_000), updated: at(recordedAt - 20_000) },
  capabilities: SessionCapabilities.of("opencode"),
}

const childInfo: SessionInfo.Info = {
  id: child,
  parentID: root,
  title: "Release review",
  agent: "general",
  model,
  cost: 0,
  tokens,
  time: { created: at(recordedAt - 90_000), updated: at(recordedAt - 20_000) },
  capabilities: SessionCapabilities.of("opencode"),
}

const modelInfo: SessionModel.Info = {
  id: model.id,
  providerID: model.providerID,
  name: "Claude Sonnet 5.5",
  variants: [{ id: "default" }],
  input: ["text", "image"],
  limit: { context: 200_000, output: 64_000 },
}

const page = (items: ReadonlyArray<SessionMessage.Info>): SessionMessage.Page => ({ items, cursor: {} })

const emptyPage = page([])

const childPage = page([
  assistant("msg_01M8BEHZ00000000000CHILD02", [text("Child release review is ready.")], recordedAt - 30_000),
  user("msg_01M8BEHZ00000000000CHILD01", "Review the release notes for the next release.", recordedAt - 60_000),
])

const rootInfoBody = Schema.encodeSync(SessionInfo.Info)(rootInfo)
const childInfoBody = Schema.encodeSync(SessionInfo.Info)(childInfo)
const emptyPageBody = Schema.encodeSync(SessionMessage.Page)(emptyPage)
const childPageBody = Schema.encodeSync(SessionMessage.Page)(childPage)
const modelsBody = Schema.encodeSync(Schema.Array(SessionModel.Info))([modelInfo])

const connectedFrame: SessionEvent.Frame = {
  id: "evt_01M8BEHZ00000000000CONNECT",
  created: recordedAt,
  type: "server.connected",
  data: {},
}

const createdFrame: SessionEvent.Frame = {
  id: "evt_01M8BEHZ00000000000CREATED",
  created: recordedAt + 1,
  type: "session.created",
  data: { sessionID: child, parentID: root },
}

const heartbeatFrame: SessionEvent.Frame = {
  id: "evt_01M8BEHZ00000000000BEAT",
  created: recordedAt + 15_000,
  type: "server.heartbeat",
  data: {},
}

const opening = [
  Schema.encodeSync(SessionEvent.Frame)(connectedFrame),
  Schema.encodeSync(SessionEvent.Frame)(createdFrame),
]
const beat = Schema.encodeSync(SessionEvent.Frame)(heartbeatFrame)

const urlOf = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : String(input))
const methodOf = (input: RequestInfo | URL, init?: RequestInit) =>
  (input instanceof Request ? input.method : (init?.method ?? "GET")).toUpperCase()
const signalOf = (input: RequestInfo | URL, init?: RequestInit) =>
  input instanceof Request ? input.signal : init?.signal

const notFound = (path: string) =>
  new Response(JSON.stringify({ _tag: "NotFoundError", message: `The story has no answer for ${path}.` }), {
    status: 404,
    headers: { "content-type": "application/json" },
  })

const held = (signal: AbortSignal | undefined) =>
  new Promise<Response>((_resolve, reject) => {
    const stop = () => reject(new DOMException("The request was aborted.", "AbortError"))
    if (signal?.aborted) return stop()
    signal?.addEventListener("abort", stop, { once: true })
  })

const eventStream = (signal: AbortSignal | undefined) => {
  const encoder = new TextEncoder()
  let timer: ReturnType<typeof setInterval> | undefined
  let closed = false
  const stop = () => {
    closed = true
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of opening) controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`))
      timer = setInterval(() => {
        if (!closed) controller.enqueue(encoder.encode(`data: ${JSON.stringify(beat)}\n\n`))
      }, 15_000)
      if (signal?.aborted) stop()
      else signal?.addEventListener("abort", stop, { once: true })
    },
    cancel() {
      stop()
    },
  })
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
}

const chatFetch = (data: Data) => {
  let failedOnce = false
  return Object.assign(
    (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = urlOf(input)
      const path = url.pathname
      if (path === "/chat/event") return Promise.resolve(eventStream(signalOf(input, init)))
      if (path === "/chat/status") return Promise.resolve(Response.json({}))
      if (path === "/chat/model") return Promise.resolve(Response.json(modelsBody))
      if (path === `/chat/session/${root}`) return Promise.resolve(Response.json(rootInfoBody))
      if (path === `/chat/session/${child}`) return Promise.resolve(Response.json(childInfoBody))
      if (path === `/chat/session/${root}/message`) return Promise.resolve(Response.json(emptyPageBody))
      if (path === `/chat/session/${child}/message`) {
        if (data === "pending") return held(signalOf(input, init))
        if (data === "failed" || (data === "retry" && !failedOnce)) {
          failedOnce = true
          return Promise.resolve(fail(500, "The subagent’s transcript could not be read."))
        }
        if (data === "empty") return Promise.resolve(Response.json(emptyPageBody))
        return Promise.resolve(Response.json(childPageBody))
      }
      if (path === `/chat/session/${root}/children`) return Promise.resolve(Response.json([]))
      if (path.endsWith("/inbox") || path.endsWith("/permission") || path.endsWith("/form") || path.endsWith("/shell"))
        return Promise.resolve(Response.json([]))
      return Promise.resolve(notFound(path))
    },
    { preconnect: () => undefined },
  )
}

const atomsFor = (data: Data) => {
  const answer = chatFetch(data)
  const http = HttpClient.make((request, url, signal) =>
    Effect.promise(() => answer(url, { method: request.method, signal })).pipe(
      Effect.map((response) => HttpClientResponse.fromWeb(request, response)),
    ),
  )
  const made = ChatAtoms.make({
    runtime: Atom.runtime(Layer.succeed(HttpClient.HttpClient, http)),
    access: () =>
      Effect.succeed({ status: "ready" as const, url: chatUrl, token, expiresAt: DateTime.makeUnsafe(expiresAt) }),
    connection: { flushInterval: 0 },
  })
  return made
}

function Gate() {
  const atoms = ChatReact.useAtoms()
  const state = useAtomValue(atoms.state(root))
  const spawned = AsyncResult.getOrElse(state, () => ChatState.empty).info[child] !== undefined
  if (!spawned)
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground">
        Opening the subagent…
      </div>
    )
  return <SubagentThread root={root} child={child} onOpenChild={() => undefined} />
}

function Thread(props: { data: Data }) {
  const [atoms] = useState(() => atomsFor(props.data))
  return (
    <ChatReact.Provider atoms={atoms}>
      <Gate />
    </ChatReact.Provider>
  )
}

export default story({
  title: "Subagent first read",
  section: "Chat",
  description:
    "Open a real child transcript after the parent receives its session.created event. Only the brain transport is mocked.",
  source: ["packages/app/src/features/session/subagent-thread.tsx"],
  width: 520,
  height: 640,
  controls: {
    data: control.data(
      [
        { value: "loaded", label: "Read answered" },
        { value: "retry", label: "Failed read, then successful retry" },
        { value: "pending", label: "Read pending" },
        { value: "empty", label: "Read empty" },
        { value: "failed", label: "Read failed" },
      ],
      "loaded",
    ),
  },
  play: async (ctx, play) => {
    if (ctx.is("data", "retry")) await play.click("text=Try again")
  },
  render: (ctx) => (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <Thread data={ctx.get<Data>("data")} />
    </div>
  ),
})
