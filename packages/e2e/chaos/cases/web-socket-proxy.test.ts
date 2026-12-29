import { afterAll, afterEach, expect, test } from "bun:test"
import { WebSocketProxy } from "../lib/faults/web-socket-proxy.js"
import { Wait } from "../lib/wait.js"

const upgrades: Array<string | null> = []

const upstream = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request, server) => {
    upgrades.push(request.headers.get("authorization"))
    return server.upgrade(request, { data: undefined }) ? undefined : new Response("not a socket", { status: 400 })
  },
  websocket: {
    message: (socket, message) => void socket.send(message),
  },
})

const proxy = await WebSocketProxy.make(`ws://127.0.0.1:${upstream.port}`)

const lines = new Set<WebSocket>()

afterEach(() => {
  proxy.heal()
  for (const line of lines) line.terminate()
  lines.clear()
})

afterAll(async () => {
  await proxy.stop()
  await upstream.stop(true)
})

const connect = async () => {
  const socket = new WebSocket(proxy.url, { headers: { authorization: "Bearer one" } })
  lines.add(socket)
  const received: Array<string> = []
  const closed = Promise.withResolvers<number>()
  const opened = Promise.withResolvers<void>()
  socket.addEventListener("message", (event) => received.push(String(event.data)))
  socket.addEventListener("close", (event) => {
    closed.resolve(event.code)
    opened.reject(new Error(`closed with ${event.code} before it opened`))
  })
  socket.addEventListener("open", () => opened.resolve())
  await opened.promise
  return {
    socket,
    received,
    closed: closed.promise,
    receives: (count: number) =>
      Wait.until(`${count} messages`, 5_000, () => (received.length >= count ? received : undefined)),
  }
}

test("a healthy line echoes in order and passes the login on", async () => {
  const line = await connect()
  for (const text of ["1", "2", "3"]) line.socket.send(text)
  expect(await line.receives(3)).toEqual(["1", "2", "3"])
  expect(upgrades.at(-1)).toBe("Bearer one")
})

test("a held line looks open, carries nothing, and delivers in order when it heals", async () => {
  const line = await connect()
  proxy.hold("to-client")
  line.socket.send("1")
  line.socket.send("2")
  await proxy.held(2)
  expect(line.received).toEqual([])
  expect(line.socket.readyState).toBe(WebSocket.OPEN)
  proxy.heal()
  expect(await line.receives(2)).toEqual(["1", "2"])
})

test("a dropped message and a duplicated message change only that message", async () => {
  const line = await connect()
  proxy.drop("to-server", 1)
  for (const text of ["lost", "kept"]) line.socket.send(text)
  expect(await line.receives(1)).toEqual(["kept"])
  proxy.duplicate("to-client", 1)
  for (const text of ["twice", "once"]) line.socket.send(text)
  expect(await line.receives(4)).toEqual(["kept", "twice", "twice", "once"])
})

test("a close carries its code, and a cut gives none", async () => {
  const closed = await connect()
  proxy.close(1012, "restart")
  expect(await closed.closed).toBe(1012)
  const cut = await connect()
  proxy.cut()
  expect(await cut.closed).toBe(1006)
})

test("a refusing proxy opens no line, and two lines can be open at one time", async () => {
  proxy.refuse(true)
  expect(await connect().catch(() => "refused")).toBe("refused")
  proxy.refuse(false)
  const first = await connect()
  const second = await connect()
  expect(proxy.open()).toBe(2)
  first.socket.send("first")
  second.socket.send("second")
  expect([await first.receives(1), await second.receives(1)]).toEqual([["first"], ["second"]])
})
