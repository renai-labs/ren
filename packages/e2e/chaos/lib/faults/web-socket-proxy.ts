export * as WebSocketProxy from "./web-socket-proxy.js"

import type { ServerWebSocket } from "bun"
import { Wait } from "../wait.js"

type Direction = "to-client" | "to-server"

type Message = string | Uint8Array<ArrayBuffer>

export interface Instance {
  readonly url: string
  readonly open: () => number
  readonly hold: (direction: Direction) => void
  readonly held: (count: number) => Promise<true>
  readonly drop: (direction: Direction, count: number) => void
  readonly duplicate: (direction: Direction, count: number) => void
  readonly refuse: (refusing: boolean) => void
  readonly close: (code: number, reason: string) => void
  readonly cut: () => void
  readonly heal: () => void
  readonly stop: () => Promise<void>
}

interface Line {
  readonly upstream: WebSocket
  readonly early: Array<Message>
  client: ServerWebSocket<Line> | undefined
}

export const make = async (target: string): Promise<Instance> => {
  const lines = new Set<Line>()
  const fresh = () => ({
    refusing: false,
    holding: new Set<Direction>(),
    drops: { "to-client": 0, "to-server": 0 },
    duplicates: { "to-client": 0, "to-server": 0 },
  })
  const state = { faults: fresh(), held: new Array<() => void>() }

  const carry = (direction: Direction, message: Message, send: (message: Message) => unknown) => {
    const faults = state.faults
    if (faults.holding.has(direction)) return void state.held.push(() => send(message))
    if (faults.drops[direction] > 0) return void (faults.drops[direction] -= 1)
    send(message)
    if (faults.duplicates[direction] === 0) return
    faults.duplicates[direction] -= 1
    send(message)
  }

  const toClient = (line: Line, message: Message) => {
    if (line.client) line.client.send(message)
    else line.early.push(message)
  }

  const dial = async (request: Request) => {
    const url = new URL(request.url)
    const authorization = request.headers.get("authorization")
    const upstream = new WebSocket(`${target}${url.pathname}${url.search}`, {
      headers: { ...(authorization && { authorization }) },
    })
    upstream.binaryType = "arraybuffer"
    const line: Line = { upstream, early: [], client: undefined }
    const opened = Promise.withResolvers<boolean>()
    upstream.addEventListener("open", () => opened.resolve(true))
    upstream.addEventListener("message", (event: MessageEvent<string | ArrayBuffer>) =>
      carry("to-client", typeof event.data === "string" ? event.data : new Uint8Array(event.data), (message) =>
        toClient(line, message),
      ),
    )
    upstream.addEventListener("close", (event) => {
      opened.resolve(false)
      lines.delete(line)
      if (event.code === 1006) line.client?.terminate()
      else line.client?.close(event.code, event.reason)
    })
    const ready = await Wait.deadline("WebSocket upgrade", 10_000, opened.promise).catch(() => false)
    if (ready) return line
    upstream.terminate()
    return
  }

  const server = Bun.serve<Line>({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request, listening) => {
      if (state.faults.refusing) return new Response("refused", { status: 503 })
      const line = await dial(request)
      if (!line) return new Response("the upstream refused the line", { status: 502 })
      if (listening.upgrade(request, { data: line })) return
      line.upstream.close()
      return new Response("not a socket", { status: 400 })
    },
    websocket: {
      open: (socket) => {
        const line = socket.data
        line.client = socket
        lines.add(line)
        for (const message of line.early) socket.send(message)
      },
      message: (socket, message) =>
        carry("to-server", typeof message === "string" ? message : new Uint8Array(message), (next) =>
          socket.data.upstream.send(next),
        ),
      close: (socket) => {
        lines.delete(socket.data)
        socket.data.upstream.close()
      },
    },
  })

  const cut = () => {
    for (const line of lines) {
      line.client?.terminate()
      line.upstream.terminate()
    }
  }

  return {
    url: `ws://127.0.0.1:${server.port}`,
    open: () => lines.size,
    hold: (direction) => void state.faults.holding.add(direction),
    held: (count) =>
      Wait.until(`${count} held messages`, 10_000, () => (state.held.length >= count ? true : undefined)),
    drop: (direction, count) => {
      state.faults.drops[direction] = count
    },
    duplicate: (direction, count) => {
      state.faults.duplicates[direction] = count
    },
    refuse: (refusing) => {
      state.faults.refusing = refusing
    },
    close: (code, reason) => {
      for (const line of lines) line.client?.close(code, reason)
    },
    cut,
    heal: () => {
      state.faults = fresh()
      for (const send of state.held.splice(0)) send()
    },
    stop: async () => {
      cut()
      await server.stop(true)
    },
  }
}
