import { BunServices, BunSocket } from "@effect/platform-bun"
import { testEffect } from "@ren/executor/testing"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import { Brain } from "@ren/schema/brain"
import { expect } from "bun:test"
import { Deferred, Effect, Layer, Queue } from "effect"
import { FetchHttpClient } from "effect/http"
import { Laptop } from "./lib/laptop.js"
import { TestRen } from "./lib/ren.js"

const it = testEffect(Layer.mergeAll(FetchHttpClient.layer, BunServices.layer, BunSocket.layerWebSocketConstructor))

const request = (call: number, token: string) =>
  JSON.stringify({
    type: "request",
    call,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/x-ndjson" },
  } satisfies RelayFrames.FromRelay)

const relayThatSends = Effect.fnUntraced(function* (...frames: ReadonlyArray<string>) {
  const opened = yield* Deferred.make<Bun.ServerWebSocket>()
  const closed = yield* Deferred.make<number>()
  const hellos = yield* Queue.unbounded<string>()
  const received: Array<string> = []
  const answered = yield* Queue.unbounded<void>()
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: (request, bun) => (bun.upgrade(request) ? undefined : new Response(null, { status: 400 })),
        websocket: {
          message: (socket, message) => {
            received.push(String(message))
            Queue.offerUnsafe(hellos, String(message))
            // oxlint-disable-next-line ren/no-comments -- As the host of a relay does whose code is gone. The WebSocket answers the second ping by itself, after the program got the pong.
            if (message === RelayFrames.ping) {
              socket.send(RelayFrames.pong)
              socket.ping()
            }
            if (Deferred.doneUnsafe(opened, Effect.succeed(socket))) for (const frame of frames) socket.send(frame)
          },
          pong: () => void Queue.offerUnsafe(answered, undefined),
          close: (_, code) => {
            Deferred.doneUnsafe(closed, Effect.succeed(code))
          },
        },
      }),
    ),
    (running) => Effect.promise(() => running.stop(true)),
  )
  return {
    url: `http://127.0.0.1:${server.port}`,
    closed: Deferred.await(closed),
    hellos,
    received,
    answered: Queue.take(answered),
    send: (...later: ReadonlyArray<string | Uint8Array<ArrayBuffer>>) =>
      Effect.map(Deferred.await(opened), (socket) => {
        for (const frame of later) socket.send(frame)
      }),
  }
})

it.live("tries again after longer and longer random waits, up to 30 seconds", () =>
  Effect.gen(function* () {
    const computer = yield* TestRen.computer(yield* TestRen.serve, "http://127.0.0.1:1")
    const laptop = yield* Laptop.start(computer)
    yield* Effect.forEach(
      [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000],
      Effect.fnUntraced(function* (longest) {
        expect(yield* Queue.take(laptop.statuses)).toEqual({ type: "offline", reason: "The relay can't be reached" })
        yield* computer.answering.close
        const tries = computer.connects
        yield* laptop.advance(longest / 2 - 1)
        expect(computer.connects).toBe(tries)
        yield* laptop.advance(longest / 2 + 1)
        yield* computer.answering.open
      }),
      { discard: true },
    )
  }),
)

it.live("tells Ren at each connection which browsers are connected now, without the name of the computer", () =>
  Effect.gen(function* () {
    const connected = ["Chrome on Ada’s MacBook"]
    const computer = yield* TestRen.computer(yield* TestRen.serve, "http://127.0.0.1:1")
    const laptop = yield* Laptop.start(computer, { browsers: () => connected })
    yield* Queue.take(laptop.statuses)
    expect(computer.browsers).toEqual(["Chrome"])
    connected.push("Firefox")
    yield* laptop.advance(1000)
    yield* Queue.take(laptop.statuses)
    expect(computer.browsers).toEqual(["Chrome", "Firefox"])
  }),
)

it.live("stops when the device was removed or its program is too old", () =>
  Effect.gen(function* () {
    const renUrl = yield* TestRen.serve
    const removed = yield* TestRen.computer(renUrl, "")
    removed.answers = "removed"
    expect(yield* (yield* Laptop.start(removed)).ended).toMatchObject({ type: "removed" })
    const old = yield* TestRen.computer(renUrl, "")
    old.answers = "tooOld"
    expect(yield* (yield* Laptop.start(old)).ended).toMatchObject({ type: "tooOld", minimum: "9.0.0" })
  }),
)

it.live("says hello with what it can do, and ignores a frame of a newer relay", () =>
  Effect.gen(function* () {
    const relay = yield* relayThatSends(
      JSON.stringify({ type: "later", call: 1 }),
      JSON.stringify({ type: "welcome", connection: "one", features: ["later"] }),
    )
    const computer = yield* TestRen.computer(yield* TestRen.serve, relay.url)
    const laptop = yield* Laptop.start(computer)
    yield* laptop.online
    expect(JSON.parse(yield* Queue.take(relay.hellos))).toMatchObject({
      type: "hello",
      machineId: computer.machine,
      abilities: [
        "shell",
        "files",
        "sessionFiles",
        "preview",
        "device.preview",
        "preview.platforms",
        "drive.copy",
        "awake",
      ],
      executorVersion: expect.any(String),
    })
  }),
)

it.live("closes a line whose frames it cannot read, and tries again", () =>
  Effect.gen(function* () {
    const relay = yield* relayThatSends("{")
    const laptop = yield* Laptop.start(yield* TestRen.computer(yield* TestRen.serve, relay.url))
    expect(yield* Queue.take(laptop.statuses)).toMatchObject({ type: "offline" })
    expect(yield* relay.closed).toBe(RelayFrames.closeCodes.badFrame)
  }),
)

it.live("does not wait for ever for a relay that confirms nothing", () =>
  Effect.gen(function* () {
    const relay = yield* relayThatSends(RelayFrames.pong)
    const laptop = yield* Laptop.start(yield* TestRen.computer(yield* TestRen.serve, relay.url))
    yield* Queue.take(relay.hellos)
    yield* laptop.advance(30_000)
    expect(yield* Queue.take(laptop.statuses)).toEqual({
      type: "offline",
      reason: "Ren did not confirm the connection",
    })
  }),
)

const laptopWithCalls = Effect.gen(function* () {
  const relay = yield* relayThatSends()
  const computer = yield* TestRen.computer(yield* TestRen.serve, relay.url)
  const token = yield* TestRen.handToken(computer, Brain.ID.create())
  return { relay, token, start: Laptop.start(computer) }
})

it.live("a cancelled call ends without a word, and the next one is answered", () =>
  Effect.gen(function* () {
    const { relay, token, start } = yield* laptopWithCalls
    const laptop = yield* start
    yield* relay.send(request(1, token), RelayFrames.encodeBody(1, new Uint8Array(1)))
    yield* Queue.take(relay.hellos).pipe(Effect.repeat({ until: (text) => text.includes('"credit"') }))
    yield* relay.send(JSON.stringify({ type: "cancel", call: 1 }), request(2, "refused"))
    yield* Queue.take(relay.hellos).pipe(Effect.repeat({ until: (text) => text.includes('"end"') }))
    expect(laptop.recorder.lines.count("has no answer")).toBe(0)
    expect(relay.received.filter((text) => text.includes('"call":1,') && !text.includes('"credit"'))).toEqual([])
  }),
)

it.live("closes a line that gives back credit that nobody used, or a number that is still in use", () =>
  Effect.gen(function* () {
    const unowed = yield* laptopWithCalls
    yield* unowed.start
    yield* unowed.relay.send(request(1, unowed.token), JSON.stringify({ type: "credit", call: 1, bytes: 65_536 }))
    expect(yield* unowed.relay.closed).toBe(RelayFrames.closeCodes.badFrame)
    const twice = yield* laptopWithCalls
    yield* twice.start
    yield* twice.relay.send(request(1, twice.token), request(1, twice.token))
    expect(yield* twice.relay.closed).toBe(RelayFrames.closeCodes.badFrame)
  }),
)

it.live("a line is lost after 5 minutes when only pings are answered, unless the relay is too old to say more", () =>
  Effect.gen(function* () {
    const renUrl = yield* TestRen.serve
    const lineTo = Effect.fnUntraced(function* (features: ReadonlyArray<string>) {
      const relay = yield* relayThatSends(JSON.stringify({ type: "welcome", connection: "one", features }))
      const laptop = yield* Laptop.start(yield* TestRen.computer(renUrl, relay.url))
      yield* laptop.online
      yield* Effect.forEach(
        Array.from({ length: 9 }),
        () => Effect.andThen(laptop.advance(RelayFrames.limits.pingEveryMs), relay.answered),
        { discard: true },
      )
      expect(laptop.reasons).toEqual([])
      yield* laptop.advance(RelayFrames.limits.pingEveryMs)
      return { relay, laptop }
    })
    const newer = yield* lineTo(["alive"])
    expect(yield* Queue.take(newer.laptop.statuses)).toEqual({ type: "offline", reason: "The relay did not answer" })
    const older = yield* lineTo([])
    yield* older.relay.answered
    expect(older.laptop.reasons).toEqual([])
  }),
)
