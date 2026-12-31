export * as PreviewDoor from "./preview-door.js"

import { PreviewFrames } from "@ren/hand-api/preview-frames"
import { Preview } from "@ren/schema/preview"
import { PreviewDevice } from "@ren/schema/preview-device"
import { Cause, Deferred, Effect, Exit, Option, Queue, Schema, Scope, Sink, Stream } from "effect"
import type { PreviewAddress } from "./preview-address.js"
import { PreviewPage } from "./preview-page.js"
import { Previews } from "./previews.js"

const maxWaitingBytes = 8 * 1024 * 1024

export interface Browser {
  readonly send: (data: string | Uint8Array<ArrayBuffer>) => void
  readonly close: (code: number, reason: string) => void
}

export interface Handlers {
  readonly opened: (browser: Browser) => void
  readonly message: (data: string | Uint8Array) => void
  readonly closed: (code: number, reason: string) => void
}

// oxlint-disable-next-line ren/no-comments -- How this host takes the WebSocket of a browser. Bun answers the browser itself, so there is no response.
export type Accept = (request: Request, protocol: string, handlers: Handlers) => Response | undefined

const closed = (request: Request) =>
  PreviewPage.message(request, 401, "This preview is closed", "Open it again from its chat in Ren.")

const unavailable = (request: Request) =>
  PreviewPage.message(request, 503, "Ren can’t reach this app now", "Ren tries again. Reload the page in a moment.")

const foreign = (request: Request) =>
  PreviewPage.message(request, 403, "Not allowed", "Another page asked for this app.")

const goingAway = 1001

const canSend = (code: number) => code === 1000 || (code >= 3000 && code <= 4999)

const nullBody = new Set([101, 204, 205, 304])

const isPath = Schema.is(Preview.Path)

const messageOf = (frame: PreviewFrames.Frame | undefined) => (frame?.type === "message" ? frame.message : undefined)

const isPage = (request: Request) =>
  request.method === "GET" && ["document", "iframe", "frame"].includes(request.headers.get("sec-fetch-dest") ?? "")

const isWorker = (request: Request) => request.headers.get("service-worker") === "script"

// oxlint-disable-next-line ren/no-comments -- The cookie of a view also goes with requests that another page in Ren makes. Only the app itself and a visit may use it.
const isForeign = (request: Request, origin: string) => {
  const from = request.headers.get("origin")
  const site = request.headers.get("sec-fetch-site")
  // oxlint-disable-next-line ren/no-comments -- A form of the app itself sends "null" when the app hides its referrer. So does a form of any other page.
  if (from === "null" ? site !== "same-origin" : from && from !== origin) return true
  return (
    Boolean(site) &&
    !["same-origin", "none"].includes(site ?? "") &&
    request.headers.get("sec-fetch-mode") !== "navigate"
  )
}

const aborted = (signal: AbortSignal) =>
  Effect.callback<void>((resume) => {
    if (signal.aborted) return resume(Effect.void)
    signal.addEventListener("abort", () => resume(Effect.void), { once: true })
  })

const asked = Effect.fnUntraced(function* (
  view: Previews.View,
  request: Parameters<Previews.Interface["ask"]>[1],
  body?: Uint8Array | Stream.Stream<Uint8Array>,
) {
  const previews = yield* Previews.Service
  const ask = Effect.gen(function* () {
    const [first, frames] = yield* Stream.peel(
      yield* previews.ask(view, request, body),
      Sink.head<PreviewFrames.Frame>(),
    )
    return { answer: messageOf(Option.getOrUndefined(first)), frames }
  })
  const answered = yield* ask
  const isRefused = answered.answer?.type === "failed" && answered.answer.reason === "grantEnded"
  if (answered.answer?.type === "failed" && answered.answer.reason === "runGone") yield* previews.noteGone(view)
  return isRefused && !Stream.isStream(body) && (yield* previews.renewAccess(view)) ? yield* ask : answered
})

const bytesOf = (frames: Effect.Success<ReturnType<typeof asked>>["frames"]) =>
  frames.pipe(
    Stream.takeUntil((frame) => frame.type === "message"),
    Stream.flatMap((frame) => {
      if (frame.type === "bytes") return Stream.make(frame.bytes)
      return messageOf(frame)?.type === "end" ? Stream.empty : Stream.fail(new Error("The app stopped answering"))
    }),
  )

const uploadOf = (request: Request) => {
  const source = request.body
  return source
    ? Stream.fromReadableStream<Uint8Array, Error>({
        evaluate: () => source,
        onError: () => new Error("The upload stopped"),
      }).pipe(
        Stream.orDie,
        Stream.flatMap((bytes) => Stream.fromIterable(PreviewFrames.parts(bytes))),
      )
    : undefined
}

const refused = (request: Request, answer: PreviewFrames.Message | undefined) => {
  if (answer?.type !== "failed") return unavailable(request)
  if (answer.reason === "noAnswer") return PreviewPage.message(request, 502, "The app did not answer", answer.message)
  return answer.reason === "grantEnded" ? closed(request) : unavailable(request)
}

const changeOf = (request: Request, view: Previews.View, answer: PreviewFrames.HeaderList) => {
  const valueOf = (wanted: string) => answer.find(([name]) => name === wanted)?.at(1)
  if ((valueOf("content-encoding") ?? "identity") !== "identity") return
  const type = valueOf("content-type") ?? ""
  if (isWorker(request)) return type.includes("javascript") ? PreviewPage.withWorkerGuard() : undefined
  return isPage(request) && view.hostOrigin && type.includes("text/html")
    ? PreviewPage.withScript(view.hostOrigin)
    : undefined
}

const page = Effect.fnUntraced(function* (request: Request, view: Previews.View, url: URL) {
  const scope = yield* Scope.make()
  const app = { origin: url.origin, port: view.port }
  const { answer, frames } = yield* asked(
    view,
    (approved) => ({
      type: "http",
      ...approved,
      method: request.method,
      path: `${url.pathname}${url.search}`,
      headers: PreviewPage.requestHeaders(request, { ...app, isChanged: isPage(request) || isWorker(request) }),
    }),
    uploadOf(request),
  ).pipe(
    Effect.raceFirst(aborted(request.signal).pipe(Effect.andThen(Effect.interrupt))),
    Scope.provide(scope),
    Effect.onError(() => Scope.close(scope, Exit.void)),
  )
  if (answer?.type !== "response") {
    yield* Scope.close(scope, Exit.void)
    return refused(request, answer)
  }
  const change = answer.status === 200 || isPage(request) ? changeOf(request, view, answer.headers) : undefined
  const headers = PreviewPage.answerHeaders(answer.headers, { ...app, isChanged: Boolean(change) })
  if (nullBody.has(answer.status) || request.method === "HEAD") {
    yield* Scope.close(scope, Exit.void)
    return new Response(null, { status: answer.status, headers })
  }
  const content = Stream.toReadableStream(
    bytesOf(frames).pipe(
      Stream.interruptWhen(Effect.raceFirst(aborted(request.signal), view.ended)),
      Stream.ensuring(Scope.close(scope, Exit.void)),
    ),
  )
  // oxlint-disable-next-line ren/no-comments -- The body is encoded already, as the headers of the app say. Without `encodeBody`, workerd would encode it again.
  const init: ResponseInit & { readonly encodeBody: "manual" } = {
    status: answer.status,
    headers,
    encodeBody: "manual",
  }
  return new Response(change ? content.pipeThrough(change) : content, init)
})

type Sent = Uint8Array<ArrayBuffer>

interface Destination {
  readonly path: string
  readonly headers: PreviewFrames.HeaderList
  readonly protocols: ReadonlyArray<string>
}

const live = Effect.fnUntraced(function* (
  request: Request,
  view: Previews.View,
  destination: Destination,
  accept: Accept,
) {
  const previews = yield* Previews.Service
  const scope = yield* Scope.make()
  const socketID = PreviewFrames.SocketID.create()
  const end = Scope.close(scope, Exit.void)
  const { answer, frames } = yield* asked(view, (approved) => ({
    type: "connect",
    ...approved,
    socketID,
    ...destination,
  })).pipe(
    Scope.provide(scope),
    Effect.onError(() => end),
  )
  if (answer?.type !== "opened") {
    yield* end
    return unavailable(request)
  }
  const opened = yield* Deferred.make<Browser>()
  const sent = yield* Queue.unbounded<Sent, Cause.Done>()
  const waiting = { bytes: 0 }
  const offer = (frame: Sent) => {
    waiting.bytes += frame.length
    if (waiting.bytes > maxWaitingBytes) Queue.endUnsafe(sent)
    else Queue.offerUnsafe(sent, frame)
  }
  const response = accept(request, answer.protocol, {
    opened: (browser) => void Deferred.doneUnsafe(opened, Effect.succeed(browser)),
    message: (data) => offer(typeof data === "string" ? PreviewFrames.text(data) : PreviewFrames.bytes(data)),
    closed: (code, reason) => {
      offer(PreviewFrames.message({ type: "close", code, reason }))
      Queue.endUnsafe(sent)
    },
  })
  // oxlint-disable-next-line ren/no-comments -- What the browser sent while the last part was on its way goes together, in its order. Nothing is sent twice.
  const toApp = Stream.fromQueue(sent).pipe(
    Stream.chunks,
    Stream.runForEach((batch) =>
      Effect.gen(function* () {
        const body = PreviewFrames.joined(batch)
        const { answer: accepted } = yield* asked(view, (approved) => ({ type: "send", ...approved, socketID }), body)
        waiting.bytes -= body.length
        if (accepted?.type !== "end") return yield* Effect.fail("gone" as const)
      }).pipe(Effect.scoped),
    ),
  )
  const toBrowser = Effect.gen(function* () {
    const browser = yield* Deferred.await(opened)
    yield* frames.pipe(
      Stream.runForEach((frame) =>
        Effect.sync(() => {
          if (frame.type === "text") browser.send(frame.text)
          if (frame.type === "bytes") browser.send(frame.bytes)
          const message = messageOf(frame)
          if (message?.type === "close") browser.close(canSend(message.code) ? message.code : goingAway, message.reason)
        }),
      ),
    )
  })
  yield* Effect.raceFirst(toBrowser, toApp).pipe(
    Effect.raceFirst(view.ended),
    Effect.ensuring(
      Effect.map(Deferred.poll(opened), (found) =>
        Option.map(found, (browser) => Effect.map(browser, (each) => each.close(1012, "The preview reconnects"))),
      ).pipe(Effect.flatMap(Option.getOrElse(() => Effect.void)), Effect.ignore),
    ),
    Effect.ensuring(end),
    Effect.provideService(Previews.Service, previews),
    Effect.ignore,
    Effect.withErrorReporting,
    Effect.forkDetach,
  )
  return response
})

const isUpgrade = (request: Request) => request.headers.get("upgrade")?.toLowerCase() === "websocket"

const watch = Effect.fnUntraced(function* (request: Request, id: Preview.ID, url: URL, accept: Accept) {
  if (!isUpgrade(request) || url.pathname !== PreviewDevice.path) return new Response(null, { status: 404 })
  const previews = yield* Previews.Service
  const redeemed = yield* previews.redeem(id, url.searchParams.get("code") ?? "")
  if (Option.isNone(redeemed)) return closed(request)
  const view = yield* previews.viewOf(id, [redeemed.value.token])
  if (Option.isNone(view)) return closed(request)
  if (request.headers.get("origin") !== view.value.hostOrigin) return foreign(request)
  return yield* live(request, view.value, { path: PreviewDevice.path, headers: [], protocols: [] }, accept)
})

const enter = Effect.fnUntraced(function* (request: Request, id: Preview.ID, url: URL) {
  const previews = yield* Previews.Service
  const redeemed = yield* previews.redeem(id, url.searchParams.get("code") ?? "")
  if (Option.isNone(redeemed)) return closed(request)
  const path = redeemed.value.path
  return new Response(null, {
    status: 303,
    headers: {
      location: isPath(path) ? path : "/",
      "set-cookie": PreviewPage.cookieWith(PreviewPage.tokensOf(request.headers), redeemed.value.token),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  })
})

// oxlint-disable-next-line ren/no-comments -- Every request and every upgrade at the address of an app comes here, and shows its access again. No path of the app reaches the brain itself.
export const fetch = Effect.fn("PreviewDoor.fetch")(function* (
  request: Request,
  target: PreviewAddress.Found,
  options: { readonly accept: Accept; readonly script: string },
) {
  const url = new URL(request.url.slice(new URL(request.url).origin.length), target.origin)
  const previews = yield* Previews.Service
  if (previews.isDevice(target.preview))
    return yield* watch(request, target.preview, url, options.accept).pipe(
      Effect.catchTags({
        "HandConnections.Unavailable": () => Effect.succeed(unavailable(request)),
        "PreviewClient.Unreached": () => Effect.succeed(unavailable(request)),
      }),
    )
  if (url.pathname === PreviewPage.openPath) return yield* enter(request, target.preview, url)
  const view = yield* previews.viewOf(target.preview, PreviewPage.tokensOf(request.headers))
  if (Option.isNone(view)) return closed(request)
  if (isForeign(request, url.origin)) return foreign(request)
  if (url.pathname === PreviewPage.scriptPath)
    return new Response(options.script, {
      headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" },
    })
  if (url.pathname.startsWith(PreviewPage.reserved) || !isPath(url.pathname)) return new Response(null, { status: 404 })
  const destination = {
    path: `${url.pathname}${url.search}`,
    headers: PreviewPage.requestHeaders(request, { origin: url.origin, port: view.value.port, isChanged: false }),
    protocols: (request.headers.get("sec-websocket-protocol") ?? "")
      .split(",")
      .map((each) => each.trim())
      .filter(Boolean),
  }
  return yield* (
    isUpgrade(request) ? live(request, view.value, destination, options.accept) : page(request, view.value, url)
  ).pipe(
    Effect.catchTags({
      "HandConnections.Unavailable": () => Effect.succeed(unavailable(request)),
      "PreviewClient.Unreached": () => Effect.succeed(unavailable(request)),
    }),
  )
})
