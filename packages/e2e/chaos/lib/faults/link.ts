export * as Link from "./link.js"

import { connect, createServer, type Socket } from "node:net"
import { Wait } from "../wait.js"

export interface Shape {
  readonly latencyMs?: number
  readonly jitterMs?: number
  readonly bytesPerSecond?: number
  readonly silent?: boolean
}

type Met = "refused" | "held" | "delayed" | "unreached"

export interface Instance {
  readonly url: string
  readonly shape: (shape: Shape) => void
  readonly cut: () => void
  readonly watch: (what: Met) => (ms?: number) => Promise<true>
  readonly refuse: (refusing: boolean) => void
  readonly target: (url: string) => void
  readonly stop: () => Promise<void>
}

const sliceBytes = 4096

const pausedAboveBytes = 1024 * 1024

export const delays = (shape: Shape, seed = Wait.seed) => {
  const random = Wait.random("link", seed)
  return () => (shape.latencyMs ?? 0) + (shape.jitterMs ? random.integer(0, shape.jitterMs) : 0)
}

export const make = async (target: string): Promise<Instance> => {
  const state = {
    target: new URL(target),
    refusing: false,
    shape: {} as Shape,
    delay: delays({}),
    speaking: Promise.withResolvers<void>(),
    met: { refused: 0, held: 0, delayed: 0, unreached: 0 } satisfies Record<Met, number>,
  }
  state.speaking.resolve()
  const sockets = new Set<Socket>()

  const deliver = async (to: Socket, chunk: Uint8Array): Promise<void> => {
    if (state.shape.silent) state.met.held += 1
    await state.speaking.promise
    const slice = state.shape.bytesPerSecond ? chunk.subarray(0, sliceBytes) : chunk
    if (state.shape.bytesPerSecond) await Bun.sleep((slice.length / state.shape.bytesPerSecond) * 1000)
    if (!to.destroyed) to.write(slice)
    if (slice.length < chunk.length) return deliver(to, chunk.subarray(slice.length))
  }

  const carry = (from: Socket, to: Socket) => {
    const queue = { tail: Promise.resolve(), bytes: 0 }
    from.on("data", (chunk: Uint8Array) => {
      const due = performance.now() + state.delay()
      queue.bytes += chunk.length
      if (queue.bytes > pausedAboveBytes) from.pause()
      queue.tail = queue.tail.then(async () => {
        const wait = Math.ceil(due - performance.now())
        if (wait > 0) {
          await Bun.sleep(wait)
          state.met.delayed += 1
        }
        await deliver(to, chunk)
        queue.bytes -= chunk.length
        if (queue.bytes <= pausedAboveBytes) from.resume()
      })
    })
    from.on("end", () => void queue.tail.then(() => to.end()))
  }

  const server = createServer({ allowHalfOpen: true }, (client) => {
    if (state.refusing) {
      state.met.refused += 1
      return void client.destroy()
    }
    const upstream = connect({ host: state.target.hostname, port: Number(state.target.port), allowHalfOpen: true })
    const missed = () => (state.met.unreached += 1)
    upstream.once("error", missed)
    upstream.once("connect", () => upstream.off("error", missed))
    for (const socket of [client, upstream]) {
      sockets.add(socket)
      const close = () => {
        sockets.delete(socket)
        client.destroy()
        upstream.destroy()
      }
      socket.on("error", close)
      socket.on("close", close)
    }
    carry(client, upstream)
    carry(upstream, client)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  const url = new URL(target)
  url.port = String(typeof address === "object" && address ? address.port : 0)
  url.hostname = "127.0.0.1"
  const cut = () => {
    for (const socket of sockets) socket.destroy()
  }

  return {
    url: url.href.replace(/\/$/u, ""),
    shape: (shape) => {
      state.shape = shape
      state.delay = delays(shape)
      state.speaking.resolve()
      if (!shape.silent) return
      state.speaking = Promise.withResolvers<void>()
    },
    cut,
    refuse: (refusing) => {
      state.refusing = refusing
    },
    target: (next) => {
      state.target = new URL(next)
    },
    // oxlint-disable-next-line ren/no-comments -- Watch before the fault starts; the wait ends when the fault met a connection or a chunk.
    watch: (what) => {
      const before = state.met[what]
      return (ms = 60_000) =>
        Wait.until(`a call to be ${what} on the link`, ms, () => (state.met[what] > before ? true : undefined))
    },
    stop: async () => {
      state.speaking.resolve()
      cut()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
