export * as TestApp from "./app.js"

import { PreviewClient } from "@ren/hand-api/preview-client"
import { PreviewFrames } from "@ren/hand-api/preview-frames"
import { Preview } from "@ren/schema/preview"
import { Effect, Schema, Stream } from "effect"
import { HttpClient } from "effect/http"

// oxlint-disable-next-line ren/no-comments -- Runs as a program of the hand: the text goes to `bun -e`.
export const source = `
const port = Number(process.env.APP_PORT ?? 0)
const server = Bun.serve({
  port, reusePort: Boolean(process.env.APP_IS_SHARED), hostname: process.env.APP_HOST ?? "127.0.0.1", idleTimeout: 0,
  async fetch(request, server) {
    const url = new URL(request.url)
    if (request.headers.get("upgrade")) return server.upgrade(request) ? undefined : new Response(null, { status: 400 })
    if (url.pathname === "/headers") return Response.json([...request.headers])
    if (url.pathname === "/redirect") return new Response(null, { status: 302, headers: { location: "http://localhost:" + server.port + "/next" } })
    if (url.pathname === "/cookies") { const headers = new Headers(); headers.append("set-cookie", "a=1"); headers.append("set-cookie", "b=2; Path=/"); return new Response("", { headers }) }
    if (url.pathname === "/worker.js") return new Response("self.isWorker = true", { headers: { "content-type": "text/javascript" } })
    if (url.pathname === "/echo") return new Response(request.body, { headers: { "x-length": request.headers.get("content-length") ?? "none" } })
    if (url.pathname === "/hold") return new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("first")) } }))
    if (url.pathname === "/large") return new Response(new Uint8Array(Number(url.searchParams.get("bytes"))))
    if (url.pathname === "/release") { setTimeout(() => server.stop(true), 20); setInterval(() => undefined, 60_000); return new Response("released") }
    if (url.pathname === "/slow") { await Bun.sleep(Number(url.searchParams.get("ms"))); return new Response("late") }
    return new Response("<!doctype html><html><head><title>Shop</title></head><body>" + (process.env.APP_NAME ?? "Shop") + "</body></html>", { headers: { "content-type": "text/html" } })
  },
  websocket: { open(socket) { socket.send("hello") }, message(socket, message) { if (message === "leave") return socket.close(4001, "left"); socket.send(message) } },
})
console.log("ready " + server.port)
`

type Hand = { readonly url: URL; readonly token: string }

type Http = Extract<PreviewFrames.Request, { readonly type: "http" }>

export const request = Effect.fnUntraced(function* (
  hand: Hand,
  input: Pick<Http, "runID" | "grantID" | "path"> & Partial<Pick<Http, "method" | "headers">>,
  body?: Uint8Array | Stream.Stream<Uint8Array>,
) {
  const frames = yield* PreviewClient.open(hand, { type: "http", method: "GET", headers: [], ...input }, body).pipe(
    Stream.runCollect,
  )
  const messages = frames.flatMap((frame) => (frame.type === "message" ? [frame.message] : []))
  const head = messages.at(0)
  const bytes = Buffer.concat(frames.flatMap((frame) => (frame.type === "bytes" ? [frame.bytes] : [])))
  return {
    status: head?.type === "response" ? head.status : 0,
    headers: head?.type === "response" ? head.headers : [],
    failure: messages.flatMap((message) => (message.type === "failed" ? [message.reason] : [])).at(0),
    isWhole: messages.at(-1)?.type === "end",
    bytes,
    text: bytes.toString(),
  }
})

export const grant = () => Preview.GrantID.create()

export const portIn = Schema.decodeUnknownEffect(
  Schema.TemplateLiteralParser(["ready ", Schema.NumberFromString, "\n"]),
)

export type Services = HttpClient.HttpClient
