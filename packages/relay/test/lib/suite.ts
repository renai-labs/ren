export * as RelaySuite from "./suite.js"

import { BunServices, BunSocket } from "@effect/platform-bun"
import { Processes, Relay, TestApp } from "@ren/executor/testing"
import type { HandApi } from "@ren/hand-api/hand-api"
import { HandClient } from "@ren/hand-api/hand-client"
import type { HandToken } from "@ren/hand-api/hand-token"
import { PreviewClient } from "@ren/hand-api/preview-client"
import { PreviewFrames } from "@ren/hand-api/preview-frames"
import { RelayApi } from "@ren/hand-api/relay-api"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import { Brain } from "@ren/schema/brain"
import { Preview } from "@ren/schema/preview"
import { Session } from "@ren/schema/session"
import { afterAll, expect, test } from "bun:test"
import { Context, Deferred, Effect, Fiber, Layer, ManagedRuntime, Queue, Schema, type Scope, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { join } from "node:path"
import { Agent } from "./agent.js"
import { RelayHost } from "./host.js"
import { Laptop } from "./laptop.js"
import { RawDevice } from "./raw-device.js"
import { TestRen } from "./ren.js"

class Setup extends Context.Service<Setup, { readonly renUrl: string; readonly host: RelayHost.Host }>()(
  "@ren/relay/test/Setup",
) {}

const chunk = RelayFrames.limits.chunkBytes

const newComputer = Effect.gen(function* () {
  const found = yield* Setup
  const computer = yield* TestRen.computer(found.renUrl, found.host.url)
  computer.advancedMs = found.host.aheadMs()
  const advance = (ms: number) => {
    computer.advancedMs += ms
    return found.host.advance(computer.device, ms)
  }
  return { host: found.host, computer, advance }
})

const laptopOnline = Effect.fnUntraced(function* (
  computer: TestRen.Computer,
  options: Parameters<typeof Laptop.start>[1] = {},
) {
  const laptop = yield* Laptop.start(computer, options)
  yield* laptop.online
  expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: true, isAccepted: true })
  return laptop
})

const behindProxy = Effect.fnUntraced(function* (host: RelayHost.Host, computer: TestRen.Computer) {
  const url = new URL(host.url)
  const proxy = yield* Relay.make(Number(url.port))
  computer.relayUrl = `${proxy.url}${url.pathname.replace(/\/$/u, "")}`
  return proxy
})

const callUrl = (host: RelayHost.Host, computer: TestRen.Computer) => `${host.url}/devices/${computer.device}`

const brainOn = Effect.fnUntraced(function* (
  host: RelayHost.Host,
  computer: TestRen.Computer,
  claims: Partial<HandToken.Claims> = {},
) {
  const brain = claims.brain ?? Brain.ID.create()
  const client = yield* HandClient.make({
    url: new URL(callUrl(host, computer)),
    token: Effect.suspend(() => TestRen.handToken(computer, brain, claims)),
  })
  return { brain, client }
})

const post = (
  url: string,
  token: string,
  body: RequestInit["body"] = `${JSON.stringify({ _tag: "Request", id: "1", tag: "executor.hello", payload: null, headers: [] })}\n`,
) =>
  Effect.promise(() =>
    fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/x-ndjson" },
      body: body ?? null,
    }),
  )

const call = Effect.fnUntraced(function* (
  host: RelayHost.Host,
  computer: TestRen.Computer,
  claims: Partial<HandToken.Claims> = {},
  body?: RequestInit["body"],
) {
  const token = yield* TestRen.handToken(computer, claims.brain ?? Brain.ID.create(), claims)
  const response = yield* post(`${host.url}${RelayApi.paths.call(computer.device)}`, token, body)
  const text = yield* Effect.promise(() => response.text())
  return { status: response.status, text }
})

const refusalOf = (answer: { readonly status: number; readonly text: string }) => ({
  status: answer.status,
  ...Schema.decodeUnknownSync(Schema.fromJsonString(RelayFrames.Refusal))(answer.text),
})

const outputOf = (events: ReadonlyArray<HandApi.ProcessEvent>) =>
  Buffer.concat(events.flatMap((event) => ("bytes" in event ? [event.bytes] : []))).toString()

const until = (word: string) => {
  const seen = { text: "", bytes: 0 }
  return {
    seen,
    has: (event: HandApi.ProcessEvent) => {
      if ("bytes" in event) {
        seen.text += Buffer.from(event.bytes).toString()
        seen.bytes = event.offset + event.bytes.length
      }
      return seen.text.includes(word)
    },
  }
}

const follow = Effect.fnUntraced(function* (client: HandClient.Client, id: HandApi.ProcessID, word: string) {
  const watched = until(word)
  const found = yield* Deferred.make<void>()
  const fiber = yield* client["process.output"]({ id }).pipe(
    Stream.runForEach((event) => (watched.has(event) ? Deferred.succeed(found, undefined) : Effect.void)),
    Effect.exit,
    Effect.forkScoped,
  )
  yield* Deferred.await(found)
  return { ended: Fiber.join(fiber), stop: Fiber.interrupt(fiber), seen: watched.seen }
})

const previewOf = Effect.fnUntraced(function* (host: RelayHost.Host, computer: TestRen.Computer) {
  const { brain, client } = yield* brainOn(host, computer)
  const sessionID = Session.ID.create()
  const spawned = yield* client["process.spawn"]({
    command: "sh",
    arguments: ["-c", `exec '${process.execPath}' -e "$APP_SOURCE"`],
    variables: { APP_SOURCE: TestApp.source },
    sessionID,
  })
  yield* Effect.addFinalizer(() => client["process.kill"]({ id: spawned.id, signal: "SIGKILL" }).pipe(Effect.ignore))
  const ready = yield* client["process.output"]({ id: spawned.id }).pipe(
    Stream.filter((event) => event.type === "stdout"),
    Stream.map((event) => new TextDecoder().decode(event.bytes)),
    Stream.runHead,
  )
  const [, port] = yield* TestApp.portIn(ready._tag === "Some" ? ready.value : "")
  const { runID } = yield* client["preview.attach"]({ sessionID, port, directory: "/", path: "/", waitMs: 0 })
  const grantID = Preview.GrantID.create()
  yield* client["preview.lease"]({ runID, grants: [{ id: grantID, forMs: 60_000 }] })
  const hand = { url: new URL(callUrl(host, computer)), token: yield* TestRen.handToken(computer, brain) }
  const to = { runID, grantID }
  return {
    client,
    hand,
    to,
    connect: Effect.gen(function* () {
      const socketID = PreviewFrames.SocketID.create()
      const frames = yield* Queue.unbounded<PreviewFrames.Frame | { readonly type: "lost"; readonly reason: string }>()
      yield* PreviewClient.open(hand, {
        type: "connect",
        ...to,
        socketID,
        path: "/live",
        headers: [],
        protocols: [],
      }).pipe(
        Stream.runForEach((frame) => Queue.offer(frames, frame)),
        Effect.catch((error) => Queue.offer(frames, { type: "lost", reason: error.refusal?.reason ?? error.message })),
        Effect.forkScoped,
      )
      return {
        next: Queue.take(frames),
        send: (text: string) =>
          PreviewClient.open(hand, { type: "send", ...to, socketID }, PreviewFrames.text(text)).pipe(Stream.runCollect),
      }
    }),
  }
})

const waitsForFile = {
  command: "sh",
  arguments: ["-c", "echo first; until [ -e go ]; do sleep 0.02; done; echo second"],
}

export const run = (name: string, makeHost: (renUrl: string) => Effect.Effect<RelayHost.Host, never, Scope.Scope>) => {
  const runtime = ManagedRuntime.make(
    Layer.effect(
      Setup,
      Effect.gen(function* () {
        const renUrl = yield* TestRen.serve
        return { renUrl, host: yield* makeHost(renUrl) }
      }),
    ).pipe(
      Layer.provideMerge([FetchHttpClient.layer, BunServices.layer, BunSocket.layerWebSocketConstructor]),
      Layer.orDie,
    ),
  )
  afterAll(() => runtime.dispose(), 30_000)
  // oxlint-disable-next-line ren/no-comments -- The limit is below the one of the test runner, which would also end the relay that every test uses.
  const it = <A, E>(
    title: string,
    body: Effect.Effect<A, E, Scope.Scope | ManagedRuntime.ManagedRuntime.Services<typeof runtime>>,
  ) =>
    test(`${name}: ${title}`, () => runtime.runPromise(body.pipe(Effect.scoped, Effect.timeout("25 seconds"))), 30_000)

  test(`${name}: starts`, () => runtime.runPromise(Effect.asVoid(Setup)), 120_000)

  it(
    "runs a command and moves files on a device",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      yield* laptopOnline(computer)
      const { client } = yield* brainOn(host, computer)
      expect(yield* client["executor.hello"]()).toMatchObject({ protocol: 2 })
      const spawned = yield* client["process.spawn"]({ command: "sh", arguments: ["-c", "echo out; exit 3"] })
      const events = yield* client["process.output"]({ id: spawned.id }).pipe(Stream.runCollect)
      expect(events.at(-1)).toEqual({ type: "exit", exitCode: 3, signal: null })
      expect(outputOf(events)).toBe("out\n")
      const large = new TextEncoder().encode("0123456789abcdef".repeat(chunk * 4))
      yield* client["files.write"]({ path: "large.bin", bytes: large })
      expect(Buffer.compare((yield* client["files.read"]({ path: "large.bin" })).bytes, large)).toBe(0)
    }),
  )

  it(
    "shows an app of a laptop: pages, an upload larger than a call, and a WebSocket",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      yield* laptopOnline(computer)
      const view = yield* previewOf(host, computer)
      expect(yield* TestApp.request(view.hand, { ...view.to, path: "/" })).toMatchObject({ status: 200, isWhole: true })
      const part = PreviewFrames.bytes(new Uint8Array(chunk).fill(7))
      const parts = RelayFrames.limits.requestBytes / chunk + 1
      const upload = yield* TestApp.request(
        view.hand,
        { ...view.to, path: "/echo", method: "POST" },
        Stream.fromIterable(Array.from({ length: parts }, () => part)),
      )
      expect(upload).toMatchObject({ status: 200, isWhole: true, bytes: { length: parts * chunk } })
      const socket = yield* view.connect
      expect(yield* Effect.all([socket.next, socket.next])).toMatchObject([
        { message: { type: "opened" } },
        { text: "hello" },
      ])
      yield* socket.send("over the relay")
      expect(yield* socket.next).toEqual({ type: "text", text: "over the relay" })
    }),
  )

  it(
    "goes on with other calls while nobody reads a large answer of an app",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      yield* laptopOnline(computer)
      const view = yield* previewOf(host, computer)
      const stuck = yield* Deferred.make<void>()
      yield* PreviewClient.open(view.hand, {
        type: "http",
        ...view.to,
        method: "GET",
        path: `/large?bytes=${64 * 1024 * 1024}`,
        headers: [],
      }).pipe(
        Stream.runForEach(() => Deferred.succeed(stuck, undefined).pipe(Effect.andThen(Effect.never))),
        Effect.forkScoped,
      )
      yield* Deferred.await(stuck)
      expect(yield* TestApp.request(view.hand, { ...view.to, path: "/" })).toMatchObject({ status: 200 })
      expect(yield* view.client["executor.hello"]()).toMatchObject({ protocol: 2 })
    }),
  )

  it(
    "ends the open WebSocket of an app when Ren removes the device",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      yield* laptopOnline(computer)
      const view = yield* previewOf(host, computer)
      const socket = yield* view.connect
      yield* Effect.all([socket.next, socket.next])
      yield* post(`${host.url}${RelayApi.paths.disconnect(computer.device)}`, yield* TestRen.relayToken(computer))
      expect(yield* socket.next).toMatchObject({ type: "lost" })
    }),
  )

  it(
    "carries a copy of files that takes longer than a call may take to begin its answer",
    Effect.gen(function* () {
      const { host, computer, advance } = yield* newComputer
      const laptop = yield* laptopOnline(computer)
      const { client } = yield* brainOn(host, computer)
      const uploading = yield* Deferred.make<void>()
      const stored = Promise.withResolvers<Response>()
      const storage = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            idleTimeout: 0,
            fetch: async (request) => {
              await request.arrayBuffer()
              Effect.runSync(Deferred.succeed(uploading, undefined))
              return stored.promise
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const folder = join(laptop.root, "chat")
      yield* client["files.write"]({ path: join(folder, "work.txt"), bytes: new TextEncoder().encode("unpushed") })
      const packing = yield* client["sessionFiles.pack"]({
        folder,
        link: { url: storage.url.href },
        maxBytes: 1_000_000,
        withinMs: 300_000,
      }).pipe(Effect.forkScoped)
      yield* Deferred.await(uploading)
      yield* advance(RelayFrames.limits.headersWithinMs + 1000)
      stored.resolve(new Response())
      expect((yield* Fiber.join(packing)).repositories).toEqual([])
    }),
  )

  it(
    "takes only a hand token for this machine and its generation",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const other = yield* TestRen.computer("", "")
      yield* laptopOnline(computer)
      const now = TestRen.seconds(computer)
      const url = `${host.url}${RelayApi.paths.call(computer.device)}`
      const answers = yield* Effect.all([
        call(host, computer),
        call(host, computer, { exp: now - 30 }),
        call(host, computer, { exp: now - 90 }),
        call(host, computer, { machine: other.machine }),
        call(host, computer, { generation: 2 }),
        Effect.flatMap(TestRen.relayToken(computer), (token) => post(url, token)),
        post(url, "not.a.token"),
      ])
      expect(answers.map((answer) => answer.status)).toEqual([200, 200, 401, 401, 401, 401, 401])
    }),
  )

  it(
    "takes a connect token one time, and only for its device",
    Effect.gen(function* () {
      const { computer } = yield* newComputer
      const other = yield* newComputer
      const tokens = yield* TestRen.connectTokens(computer)
      yield* RawDevice.open(computer, tokens)
      const expired = yield* TestRen.connectTokens(computer, { exp: TestRen.seconds(computer) - 90 })
      const mixed = { ...(yield* TestRen.connectTokens(computer)), reportToken: tokens.reportToken }
      const refused = yield* Effect.forEach(
        [
          RawDevice.open(computer, tokens),
          RawDevice.open(computer, expired),
          RawDevice.open(computer, mixed),
          TestRen.connectTokens(other.computer).pipe(Effect.flatMap((foreign) => RawDevice.open(computer, foreign))),
        ],
        Effect.exit,
      )
      expect(refused.map((exit) => exit._tag)).toEqual(["Failure", "Failure", "Failure", "Failure"])
    }),
  )

  it(
    "the newest line of a device wins, and the older one says why and stays away",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const older = yield* TestRen.connectTokens(computer)
      const first = yield* laptopOnline(computer)
      const second = yield* laptopOnline(computer)
      expect(yield* first.ended).toEqual({ type: "replaced", reason: "A newer connection of this device is open" })
      const connection = computer.connection
      const late = yield* RawDevice.open(computer, older)
      expect(yield* late.closed).toBe(RelayFrames.closeCodes.replaced)
      const { client } = yield* brainOn(host, computer)
      yield* client["files.write"]({ path: "from-brain", bytes: new Uint8Array([1]) })
      expect(yield* Effect.promise(() => Bun.file(join(second.root, "from-brain")).exists())).toBe(true)
      expect(computer.connection).toBe(connection)
      expect(yield* Queue.size(computer.reports)).toBe(0)
    }),
  )

  it(
    "a call whose output nobody reads does not hold back another call",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      yield* laptopOnline(computer)
      const { brain, client } = yield* brainOn(host, computer)
      const size = 6_000_000
      const spawned = yield* client["process.spawn"]({
        command: "sh",
        arguments: ["-c", `head -c ${size} /dev/zero | tr '\\0' a`],
      })
      const unread = yield* post(
        `${host.url}${RelayApi.paths.call(computer.device)}`,
        yield* TestRen.handToken(computer, brain),
        `${JSON.stringify({ _tag: "Request", id: "1", tag: "process.output", payload: { id: spawned.id }, headers: [] })}\n`,
      )
      yield* Effect.forEach(Array.from({ length: 20 }), () => client["executor.hello"]())
      const text = yield* Effect.promise(() => unread.text())
      expect(
        [...text.matchAll(/"bytes":"([^"]*)"/gu)].reduce((sum, found) => sum + atob(found[1] ?? "").length, 0),
      ).toBe(size)
    }),
  )

  it(
    "a request that the device does not take waits alone, and ends without an answer",
    Effect.gen(function* () {
      const { host, computer, advance } = yield* newComputer
      const device = yield* RawDevice.open(computer)
      yield* device.hello
      expect(yield* Queue.take(device.frames)).toMatchObject({ type: "welcome" })
      const stuck = yield* call(host, computer, {}, new Uint8Array(chunk * 16)).pipe(Effect.forkScoped)
      expect(yield* device.next(1)).toMatchObject({ type: "request", call: 1 })
      const other = yield* call(host, computer).pipe(Effect.forkScoped)
      expect(yield* device.next(2)).toMatchObject({ type: "request" })
      expect(yield* device.next(2)).toBeInstanceOf(Uint8Array)
      expect(yield* device.next(2)).toEqual({ type: "end", call: 2 })
      yield* device.send({ type: "response", call: 2, status: 200, headers: {} })
      yield* device.send(RelayFrames.encodeBody(2, new TextEncoder().encode("done")))
      yield* device.send({ type: "end", call: 2 })
      expect(yield* Fiber.join(other)).toEqual({ status: 200, text: "done" })
      yield* advance(RelayFrames.limits.headersWithinMs)
      expect(refusalOf(yield* Fiber.join(stuck))).toMatchObject({ status: 504, reason: "noAnswer", wasSent: true })
      const received = yield* device.next(1).pipe(Effect.repeat({ while: (frame) => frame instanceof Uint8Array }))
      expect(received).toEqual({ type: "cancel", call: 1 })
      expect(device.bodyBytes(1)).toBeLessThanOrEqual(RelayFrames.limits.windowBytes)
      expect(device.bodyBytes(1)).toBeGreaterThan(0)
    }),
  )

  it(
    "a call that the brain cancels ends on the device, and its command ends without heartbeats",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const laptop = yield* laptopOnline(computer)
      const { client } = yield* brainOn(host, computer)
      const spawned = yield* client["process.spawn"]({ command: "sh", arguments: ["-c", "echo first; exec sleep 600"] })
      const output = yield* follow(client, spawned.id, "first")
      yield* output.stop
      expect(yield* Queue.take(laptop.endedAnswers)).toBe(spawned.id)
      expect(Processes.running(spawned.pid)).toBe(true)
      yield* laptop.advance(31_000)
      expect(yield* Processes.exits(spawned.pid)).toBe(true)
    }),
  )

  it(
    "a device that sleeps with its line open is offline after 90 seconds without a ping",
    Effect.gen(function* () {
      const { host, computer, advance } = yield* newComputer
      const proxy = yield* behindProxy(host, computer)
      const laptop = yield* laptopOnline(computer)
      const { client } = yield* brainOn(host, computer)
      const spawned = yield* client["process.spawn"]({ command: "sh", arguments: ["-c", "echo first; exec sleep 600"] })
      const output = yield* follow(client, spawned.id, "first")
      yield* proxy.freeze
      yield* advance(RelayFrames.limits.offlineAfterMs + 5000)
      expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: false, isAccepted: true })
      expect((yield* output.ended)._tag).toBe("Failure")
      const refused = refusalOf(yield* call(host, computer))
      expect(refused).toMatchObject({ status: 503, reason: "deviceOffline", wasSent: false })
      expect(refused.offlineSince).not.toBeNull()
      yield* laptop.advance(RelayFrames.limits.pingEveryMs * 2)
      yield* laptop.online
      expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: true, isAccepted: true })
      expect((yield* call(host, computer)).status).toBe(200)
    }),
  )

  it(
    "pings keep a quiet line open",
    Effect.gen(function* () {
      const { host, computer, advance } = yield* newComputer
      const laptop = yield* laptopOnline(computer)
      yield* Effect.forEach(
        Array.from({ length: 3 }),
        Effect.fnUntraced(function* () {
          yield* advance(60_000)
          yield* laptop.advance(RelayFrames.limits.pingEveryMs)
          expect((yield* call(host, computer)).status).toBe(200)
        }),
        { discard: true },
      )
      expect(yield* Queue.size(computer.reports)).toBe(0)
    }),
  )

  it(
    "the code of the relay says that it runs, for as long as a line is open",
    Effect.gen(function* () {
      const { computer, advance } = yield* newComputer
      const device = yield* RawDevice.open(computer)
      yield* device.hello
      expect(yield* Queue.take(device.frames)).toMatchObject({ type: "welcome", features: ["alive"] })
      yield* Effect.forEach(
        Array.from({ length: 2 }),
        Effect.fnUntraced(function* () {
          yield* advance(60_000)
          yield* device.ping
          yield* advance(35_000)
          expect(yield* Queue.take(device.frames)).toEqual({ type: "alive" })
          yield* device.ping
        }),
        { discard: true },
      )
    }),
  )

  it(
    "a device gets a new key of Ren when a call first uses it, and asks for it at most once a minute",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const laptop = yield* laptopOnline(computer)
      const callWith = Effect.fnUntraced(function* (key: typeof TestRen.keys) {
        const token = yield* TestRen.handToken(computer, Brain.ID.create(), {}, key.privateKey)
        return (yield* post(`${host.url}${RelayApi.paths.call(computer.device)}`, token)).status
      })
      expect(yield* callWith(TestRen.newKeys)).toBe(401)
      yield* laptop.online
      expect(laptop.reasons).toEqual(["Ren has a new key"])
      expect(yield* callWith(TestRen.newKeys)).toBe(401)
      expect(yield* callWith(TestRen.keys)).toBe(200)
      expect(computer.connects).toBe(2)
      computer.publicKeys = [TestRen.newKeys.publicKey, TestRen.keys.publicKey]
      yield* Effect.forEach(
        Array.from({ length: 3 }),
        () => Effect.andThen(laptop.advance(20_000), callWith(TestRen.keys)),
        { discard: true },
      )
      expect(yield* callWith(TestRen.newKeys)).toBe(401)
      yield* laptop.online
      expect(yield* callWith(TestRen.newKeys)).toBe(200)
      expect(yield* callWith(TestRen.keys)).toBe(200)
    }),
  )

  it(
    "a device moves to another relay of Ren and back, but only when no command runs",
    Effect.gen(function* () {
      const { host, computer, advance } = yield* newComputer
      const other = yield* RelayHost.server(computer.renUrl)
      const laptop = yield* laptopOnline(computer)
      const { client } = yield* brainOn(host, computer)
      const pass = (ms: number) =>
        advance(ms).pipe(Effect.andThen(other.advance(computer.device, ms)), Effect.andThen(laptop.advance(ms)))
      const passes = <E, R>(times: number, ms: number, use: Effect.Effect<unknown, E, R>) =>
        Effect.forEach(Array.from({ length: times }), () => Effect.andThen(pass(ms), use), { discard: true })
      // oxlint-disable-next-line ren/no-comments -- The last step makes the device ask. No step comes after it, because the device then connects over the real network, with limits on its own clock.
      const hour = <E, R>(use: Effect.Effect<unknown, E, R>, stepMs = 20_000) =>
        Effect.andThen(passes(3_600_000 / stepMs - 1, stepMs, use), pass(stepMs + 1000))
      const movesTo = Effect.fnUntraced(function* (from: RelayHost.Host, to: RelayHost.Host) {
        yield* laptop.online
        expect(laptop.reasons.at(-1)).toBe("Ren uses another relay now")
        expect((yield* call(to, computer)).status).toBe(200)
        expect(refusalOf(yield* call(from, computer))).toMatchObject({ reason: "deviceOffline" })
      })

      const spawned = yield* client["process.spawn"](waitsForFile)
      computer.relayUrl = other.url
      const heartbeat = client["process.heartbeat"]({ id: spawned.id })
      // oxlint-disable-next-line ren/no-comments -- While a command runs the device looks for a silent line more often, and an answer cannot come within a step.
      yield* hour(heartbeat, 5000)
      yield* passes(3, 5000, heartbeat)
      expect((yield* call(host, computer)).status).toBe(200)
      expect(laptop.reasons).toEqual([])
      yield* Effect.promise(() => Bun.write(join(laptop.root, "go"), ""))
      const events = yield* client["process.output"]({ id: spawned.id }).pipe(Stream.runCollect)
      expect(outputOf(events)).toBe("first\nsecond\n")
      yield* pass(20_000)
      yield* call(host, computer)
      yield* pass(26_000)
      yield* movesTo(host, other)

      computer.relayUrl = host.url
      yield* hour(call(other, computer))
      yield* movesTo(other, host)
      expect(laptop.reasons).toHaveLength(2)
    }),
  )

  it(
    "a command that starts while a device asks where its line belongs keeps that line until it ends",
    Effect.gen(function* () {
      const { host, computer, advance } = yield* newComputer
      const other = yield* RelayHost.server(computer.renUrl)
      const laptop = yield* laptopOnline(computer)
      const { client } = yield* brainOn(host, computer)
      const step = (ms: number) => Effect.andThen(advance(ms), laptop.advance(ms))
      const idle = Effect.forEach(Array.from({ length: 179 }), () => Effect.andThen(step(20_000), call(host, computer)))
      const spawned = yield* Deferred.make<HandApi.SpawnResult>()
      const asked = { count: 0 }
      computer.relayUrl = other.url
      computer.onAsk = Effect.suspend(() => {
        asked.count += 1
        if (asked.count !== 2) return Effect.void
        return client["process.spawn"](waitsForFile).pipe(
          Effect.orDie,
          Effect.flatMap((result) => Deferred.succeed(spawned, result)),
          Effect.asVoid,
        )
      })
      yield* idle
      yield* step(21_000)
      const { id } = yield* Deferred.await(spawned)
      const output = yield* follow(client, id, "first")
      yield* step(2000)
      expect(laptop.reasons).toEqual([])
      yield* Effect.promise(() => Bun.write(join(laptop.root, "go"), ""))
      expect((yield* output.ended)._tag).toBe("Success")
      expect(output.seen.text).toBe("first\nsecond\n")
    }),
  )

  it(
    "a line that goes silent while a command runs is replaced before the command counts as left alone",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const proxy = yield* behindProxy(host, computer)
      const laptop = yield* laptopOnline(computer)
      const { client } = yield* brainOn(host, computer)
      const spawned = yield* client["process.spawn"](waitsForFile)
      yield* Stream.runHead(client["process.output"]({ id: spawned.id }))
      yield* proxy.freeze
      yield* Effect.forEach(Array.from({ length: 3 }), () => laptop.advance(5000), { discard: true })
      expect(yield* Queue.take(laptop.statuses)).toEqual({ type: "offline", reason: "The relay did not answer" })
      yield* laptop.advance(1000)
      yield* laptop.online
      yield* client["process.heartbeat"]({ id: spawned.id })
      yield* laptop.advance(10_000)
      yield* Effect.promise(() => Bun.write(join(laptop.root, "go"), ""))
      const events = yield* client["process.output"]({ id: spawned.id }).pipe(Stream.runCollect)
      expect(outputOf(events)).toBe("first\nsecond\n")
    }),
  )

  it(
    "a command of an agent continues when the line drops and comes back",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const proxy = yield* behindProxy(host, computer)
      const laptop = yield* laptopOnline(computer)
      const agent = yield* Agent.start(callUrl(host, computer), computer, laptop.root)
      const process = yield* agent.shell("echo first; until [ -e go ]; do sleep 0.02; done; echo second; exit 3")
      const text = yield* agent.text(process).pipe(Effect.forkScoped)
      yield* agent.asked
      yield* Queue.take(laptop.openedAnswers)
      yield* proxy.cut
      yield* Queue.take(laptop.endedAnswers)
      expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: false, isAccepted: true })
      expect(refusalOf(yield* call(host, computer))).toMatchObject({ reason: "deviceOffline", wasSent: false })
      yield* laptop.online
      yield* agent.advanceUntil(Queue.take(laptop.openedAnswers))
      yield* Effect.promise(() => Bun.write(join(laptop.root, "go"), ""))
      expect(yield* Fiber.join(text)).toBe("first\nsecond\n")
      expect(Number(yield* process.exitCode)).toBe(3)
    }),
  )

  it(
    "a command of an agent continues when the relay restarts",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const laptop = yield* laptopOnline(computer)
      const agent = yield* Agent.start(callUrl(host, computer), computer, laptop.root)
      const process = yield* agent.shell("echo first; until [ -e go ]; do sleep 0.02; done; echo second")
      const text = yield* agent.text(process).pipe(Effect.forkScoped)
      yield* agent.asked
      yield* Queue.take(laptop.openedAnswers)
      yield* host.restart(computer.device)
      yield* Queue.take(laptop.endedAnswers)
      yield* laptop.online
      expect(laptop.reasons[0]).toBe(host.canWarn ? "The relay restarts" : "The connection to the relay closed")
      yield* agent.advanceUntil(Queue.take(laptop.openedAnswers))
      yield* Effect.promise(() => Bun.write(join(laptop.root, "go"), ""))
      expect(yield* Fiber.join(text)).toBe("first\nsecond\n")
    }),
  )

  it(
    "an agent whose command ran without an answer is told to check, and the command ran one time",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const proxy = yield* behindProxy(host, computer)
      const ran = yield* Deferred.make<void>()
      const laptop = yield* laptopOnline(computer, {
        afterSpawn: proxy.cut.pipe(Effect.andThen(Deferred.succeed(ran, undefined)), Effect.andThen(Effect.never)),
      })
      const agent = yield* Agent.start(callUrl(host, computer), computer, laptop.root)
      const lost = yield* agent.shell("echo ran >> runs; exec sleep 600").pipe(Effect.flip)
      yield* Deferred.await(ran)
      expect(lost.message).toContain("The connection to the device dropped. The command may have run. Check before")
      expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: false })
      const offline = yield* agent.shell("echo ran >> runs").pipe(Effect.flip)
      expect(offline.message).toContain(
        "The device is offline. The command did not run. Try again when the device is online.",
      )
      yield* laptop.online
      expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: true })
      expect(new TextDecoder().decode((yield* agent.files.read("runs")).bytes)).toBe("ran\n")
    }),
  )

  it(
    "an agent whose device stays away while its command runs is told that the command may have run",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const proxy = yield* behindProxy(host, computer)
      const laptop = yield* laptopOnline(computer)
      const agent = yield* Agent.start(callUrl(host, computer), computer, laptop.root)
      const process = yield* agent.shell("echo ran >> runs; exec sleep 600")
      yield* agent.asked
      yield* Queue.take(laptop.openedAnswers)
      yield* proxy.refuse(true)
      yield* proxy.cut
      yield* Queue.take(laptop.endedAnswers)
      const lost = Bun.inspect(yield* agent.advanceUntil(Effect.flip(process.exitCode).pipe(Effect.orDie)), {
        depth: 12,
      })
      expect(lost).toContain("The command may have run. Check before you run it again.")
      expect(lost).not.toContain("did not run")
      yield* proxy.refuse(false)
      yield* laptop.online
      expect(new TextDecoder().decode((yield* agent.files.read("runs")).bytes)).toBe("ran\n")
    }),
  )

  it(
    "a line that drops after the device took a call, and before its result, is told to the brain",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const device = yield* RawDevice.open(computer)
      yield* device.hello
      yield* Queue.take(device.frames)
      const waiting = yield* call(host, computer).pipe(Effect.forkScoped)
      yield* device
        .next(1)
        .pipe(Effect.repeat({ until: (frame) => !(frame instanceof Uint8Array) && frame.type === "end" }))
      yield* device.send({ type: "response", call: 1, status: 200, headers: {} })
      yield* device.send("{")
      expect(refusalOf(yield* Fiber.join(waiting))).toMatchObject({ status: 502, reason: "lineDropped", wasSent: true })
    }),
  )

  it(
    "a relay that slept keeps the line and gives new numbers to calls",
    Effect.gen(function* () {
      const { host, computer, advance } = yield* newComputer
      const device = yield* RawDevice.open(computer)
      yield* device.hello
      yield* Queue.take(device.frames)
      const answerNext = Effect.gen(function* () {
        const fiber = yield* call(host, computer).pipe(Effect.forkScoped)
        const request = yield* Queue.take(device.frames)
        const id = request instanceof Uint8Array || request.type !== "request" ? 0 : request.call
        yield* device.next(id).pipe(Effect.repeat({ while: (frame) => frame instanceof Uint8Array }))
        yield* device.send({ type: "response", call: id, status: 200, headers: {} })
        yield* device.send({ type: "end", call: id })
        expect((yield* Fiber.join(fiber)).status).toBe(200)
        return id
      })
      const before = yield* answerNext
      yield* advance(5000)
      yield* host.hibernate(computer.device)
      expect(yield* answerNext).toBeGreaterThan(before)
      yield* host.hibernate(computer.device)
      yield* Queue.take(computer.reports)
      yield* advance(RelayFrames.limits.offlineAfterMs)
      expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: false, isAccepted: true })
    }),
  )

  it(
    "closes a line for a frame that is too large, broken, or more than its credit, and ignores an unknown one",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const closedAfter = Effect.fnUntraced(function* (...frames: ReadonlyArray<string | object | Uint8Array>) {
        const device = yield* RawDevice.open(computer)
        yield* device.hello
        yield* Queue.take(device.frames)
        const waiting = yield* call(host, computer).pipe(Effect.forkScoped)
        yield* Effect.replicateEffect(Queue.take(device.frames), 3)
        yield* device.send({ type: "later", call: 1, more: true })
        yield* device.send(RelayFrames.encodeBody(99, new Uint8Array(1)))
        yield* Effect.forEach(frames, device.send, { discard: true })
        expect(refusalOf(yield* Fiber.join(waiting))).toMatchObject({
          status: 502,
          reason: "lineDropped",
          wasSent: true,
        })
        return yield* device.closed
      })
      const codes = yield* Effect.all([
        closedAfter(RelayFrames.encodeBody(1, new Uint8Array(chunk + 1))),
        closedAfter(new Uint8Array(3)),
        closedAfter("{"),
        closedAfter({ type: "response", call: 1, status: "200" }),
        closedAfter({ type: "response", call: 1, status: 99, headers: {} }),
        closedAfter({ type: "credit", call: 1, bytes: -1 }),
        closedAfter({ type: "credit", call: 1, bytes: RelayFrames.limits.windowBytes }),
        closedAfter({ type: "failed", call: 1, message: "x".repeat(chunk) }),
        closedAfter(...Array.from({ length: 5 }, () => RelayFrames.encodeBody(1, new Uint8Array(chunk)))),
      ])
      expect(new Set(codes)).toEqual(new Set([RelayFrames.closeCodes.badFrame]))
    }),
  )

  it(
    "closes a line that says no hello, or names another machine",
    Effect.gen(function* () {
      const { host, computer, advance } = yield* newComputer
      const other = yield* TestRen.computer("", "")
      const wrong = yield* RawDevice.open(computer)
      yield* wrong.send({ type: "hello", machineId: other.machine, executorVersion: "1", abilities: [], features: [] })
      expect(yield* wrong.closed).toBe(RelayFrames.closeCodes.tokenRefused)
      const opened = [
        { after: host.logs.count("A device opened its line", computer.device) },
        "A device opened its line",
        computer.device,
      ] as const
      const silent = yield* RawDevice.open(computer)
      yield* host.logs.waitFor(...opened)
      yield* advance(10_000)
      expect(yield* silent.closed).toBe(RelayFrames.closeCodes.badFrame)
      expect(yield* Queue.size(computer.reports)).toBe(0)
    }),
  )

  it(
    "refuses a request that is too large, and the device keeps its line",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      yield* laptopOnline(computer)
      const bytes = new Uint8Array(RelayFrames.limits.requestBytes + 1)
      expect(refusalOf(yield* call(host, computer, {}, bytes))).toMatchObject({
        status: 413,
        reason: "tooLarge",
        wasSent: false,
      })
      const pieces = new ReadableStream<Uint8Array>({
        start: (controller) => {
          for (let sent = 0; sent < bytes.length; sent += chunk * 16) controller.enqueue(new Uint8Array(chunk * 16))
          controller.close()
        },
      })
      expect(refusalOf(yield* call(host, computer, {}, pieces))).toMatchObject({
        status: 413,
        reason: "tooLarge",
        wasSent: true,
      })
      expect((yield* call(host, computer)).status).toBe(200)
    }),
  )

  it(
    "a command goes on when its token expires, and the next call needs a new one",
    Effect.gen(function* () {
      const { host, computer, advance } = yield* newComputer
      yield* laptopOnline(computer)
      const { client } = yield* brainOn(host, computer, { exp: TestRen.seconds(computer) - 45 })
      const spawned = yield* client["process.spawn"](waitsForFile)
      const output = yield* follow(client, spawned.id, "first")
      yield* advance(20_000)
      expect((yield* client["executor.hello"]().pipe(Effect.flip))._tag).toBe("UnauthorizedError")
      const renewed = yield* brainOn(host, computer)
      yield* renewed.client["files.write"]({ path: "go", bytes: new Uint8Array() })
      expect((yield* output.ended)._tag).toBe("Success")
      expect(output.seen.text).toBe("first\nsecond\n")
    }),
  )

  it(
    "says so when the clock of the device is wrong, and nothing runs",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      yield* laptopOnline(computer, { clockIsAheadMs: 3_600_000 })
      const refused = yield* call(host, computer)
      expect(refused.status).toBe(401)
      expect(refused.text).toContain("The clock of this device says")
      const behind = yield* newComputer
      yield* laptopOnline(behind.computer, { clockIsAheadMs: -3_600_000 })
      expect((yield* call(host, behind.computer)).status).toBe(200)
    }),
  )

  it(
    "a refused brain cannot use the device, and its commands stop",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      yield* laptopOnline(computer)
      const { brain, client } = yield* brainOn(host, computer)
      const neighbour = yield* brainOn(host, computer)
      const command = { command: "sleep", arguments: ["600"] }
      const spawned = yield* client["process.spawn"](command)
      const kept = yield* neighbour.client["process.spawn"](command)
      const before = TestRen.seconds(computer)
      const refuse = (token: string) =>
        post(
          `${host.url}${RelayApi.paths.refuse(computer.device)}`,
          token,
          JSON.stringify({ refusals: [{ brain, before }] }),
        )
      expect((yield* refuse(yield* TestRen.handToken(computer, brain))).status).toBe(401)
      const relayToken = yield* TestRen.relayToken(computer)
      expect((yield* refuse(relayToken)).status).toBe(204)
      expect((yield* refuse(relayToken)).status).toBe(204)
      expect(yield* Processes.exits(spawned.pid)).toBe(true)
      expect(Processes.running(kept.pid)).toBe(true)
      expect(refusalOf(yield* call(host, computer, { brain, iat: before }))).toMatchObject({
        status: 403,
        reason: "brainRefused",
        wasSent: false,
      })
      expect((yield* call(host, computer, { brain, iat: before + 1 })).status).toBe(200)
    }),
  )

  it(
    "a brain that Ren refused while the device was away loses its commands when the device is back",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const proxy = yield* behindProxy(host, computer)
      const laptop = yield* laptopOnline(computer)
      const refused = yield* brainOn(host, computer)
      const kept = yield* brainOn(host, computer)
      const command = { command: "sleep", arguments: ["600"] }
      const ends = yield* refused.client["process.spawn"](command)
      const stays = yield* kept.client["process.spawn"](command)
      computer.refusals = [{ brain: refused.brain, before: TestRen.seconds(computer) }]
      yield* proxy.cut
      yield* laptop.online
      expect(yield* Processes.exits(ends.pid)).toBe(true)
      expect(Processes.running(stays.pid)).toBe(true)
    }),
  )

  it(
    "a device keeps the refusals that Ren gives it, also without the relay",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const brain = Brain.ID.create()
      const before = TestRen.seconds(computer)
      computer.refusals = [{ brain, before }]
      const first = yield* laptopOnline(computer)
      expect((yield* call(host, computer, { brain, iat: before })).status).toBe(401)
      yield* first.stop
      expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: false })
      computer.refusals = []
      yield* laptopOnline(computer, { home: first.home })
      expect((yield* call(host, computer, { brain, iat: before })).status).toBe(401)
      expect((yield* call(host, computer, { brain, iat: before + 1 })).status).toBe(200)
    }),
  )

  it(
    "a device that was removed loses its line and cannot come back",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const spare = yield* TestRen.connectTokens(computer)
      const command = { pid: 0, ranAfterRemoval: false }
      const laptop = yield* laptopOnline(computer, {
        onStatus: (status) => {
          if (status.type === "removed") command.ranAfterRemoval = Processes.running(command.pid)
        },
      })
      const { client } = yield* brainOn(host, computer)
      command.pid = (yield* client["process.spawn"]({ command: "sleep", arguments: ["600"] })).pid
      const other = yield* TestRen.computer("", "")
      const url = `${host.url}${RelayApi.paths.disconnect(computer.device)}`
      expect((yield* post(url, yield* TestRen.relayToken(computer, other.device))).status).toBe(401)
      const relayToken = yield* TestRen.relayToken(computer)
      expect((yield* post(url, relayToken)).status).toBe(204)
      expect((yield* post(url, relayToken)).status).toBe(204)
      expect(yield* laptop.ended).toMatchObject({ type: "removed" })
      expect(command.ranAfterRemoval).toBe(false)
      expect(refusalOf(yield* call(host, computer))).toMatchObject({ status: 410, reason: "deviceRemoved" })
      expect((yield* RawDevice.open(computer, spare).pipe(Effect.exit))._tag).toBe("Failure")
    }),
  )

  it(
    "tells Ren again until Ren takes it, and a device is online only then",
    Effect.gen(function* () {
      const { host, computer, advance } = yield* newComputer
      computer.answers = "no"
      const laptop = yield* Laptop.start(computer)
      yield* host.logs.waitFor({}, "Ren did not take the report", computer.device)
      expect(refusalOf(yield* call(host, computer))).toMatchObject({ reason: "deviceOffline", wasSent: false })
      computer.answers = "yes"
      yield* advance(10_000)
      yield* laptop.online
      expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: true })
      computer.answers = "no"
      const failed = host.logs.count("Ren did not take the report", computer.device)
      yield* laptop.stop
      yield* host.logs.waitFor({ after: failed }, "Ren did not take the report", computer.device)
      computer.answers = "yes"
      yield* advance(10_000)
      expect(yield* Queue.take(computer.reports)).toMatchObject({ isOnline: false, isAccepted: true })
    }),
  )

  it(
    "closes a line that Ren knows a newer one of",
    Effect.gen(function* () {
      const { computer } = yield* newComputer
      computer.connection = "ZZZZZZZZZZZZZZZZZZZZZZZZZZ"
      const laptop = yield* Laptop.start(computer)
      expect(yield* laptop.ended).toMatchObject({ type: "replaced" })
    }),
  )

  it(
    "no log, span or error has a command, its output or a token, and the relay stores none",
    Effect.gen(function* () {
      const { host, computer } = yield* newComputer
      const tokens = yield* TestRen.connectTokens(computer)
      const laptop = yield* laptopOnline(computer)
      const canary = "canary-in-everything"
      const brain = Brain.ID.create()
      const token = yield* TestRen.handToken(computer, brain)
      const client = yield* HandClient.make({
        url: new URL(callUrl(host, computer)),
        token: Effect.succeed(token),
      })
      const spawned = yield* client["process.spawn"]({ command: "echo", arguments: [canary], variables: { canary } })
      const events = yield* client["process.output"]({ id: spawned.id }).pipe(Stream.runCollect)
      expect(outputOf(events)).toContain(canary)
      yield* client["process.spawn"]({ command: canary, arguments: [] }).pipe(Effect.flip)
      yield* client["files.write"]({ path: canary, bytes: new TextEncoder().encode(canary) })
      yield* RawDevice.open(computer, { ...tokens, reportToken: canary }).pipe(Effect.exit)
      yield* laptop.stop
      yield* host.logs.waitFor({}, "The line of a device closed", computer.device)
      const logs = host.logs.all.join("\n")
      expect(logs).toContain("A call of a device ended")
      const stored = yield* host.stored(computer.device)
      const secrets = [canary, Buffer.from(canary).toString("base64"), token, tokens.connectToken, tokens.reportToken]
      expect(secrets.filter((secret) => logs.includes(secret) || stored.includes(secret))).toEqual([])
      expect(logs).not.toContain("eyJ")
      expect(laptop.recorder.lines.all.filter((line) => /canary|eyJ|rdt_/u.test(line))).toEqual([])
    }),
  )
}
