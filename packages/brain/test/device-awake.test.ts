import { BunServices } from "@effect/platform-bun"
import { expect } from "bun:test"
import { DeviceServer } from "@ren/executor/device/server"
import { DeviceDrives } from "@ren/executor/drive/drives"
import { Executor } from "@ren/executor/executor"
import { TestHand, testEffect } from "@ren/executor/testing"
import { HandToken } from "@ren/hand-api/hand-token"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { Signature } from "@ren/schema/signature"
import { Clock, ConfigProvider, Context, DateTime, Duration, Effect, Layer, Queue, Redacted, Stream } from "effect"
import { FetchHttpClient, type HttpBody } from "effect/http"
import { TestClock } from "effect/testing"
import { mkdtemp, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { HandAccess } from "../src/hand/access.js"
import { HandConnections } from "../src/hand/connections.js"

const it = testEffect(TestClock.layer())

const sessionId = Session.ID.create()

const nobody: ReadonlySet<Session.ID> = new Set()

const chat: ReadonlySet<Session.ID> = new Set([sessionId])

const bytesOf = Effect.fnUntraced(function* (body: HttpBody.HttpBody) {
  if (body._tag === "Uint8Array") return new Uint8Array(body.body)
  if (body._tag !== "Stream") return new Uint8Array()
  return new Uint8Array(Buffer.concat(yield* Stream.runCollect(body.stream)))
})

// oxlint-disable-next-line ren/no-comments -- The device's own executor behind a server that notes every call that asks it to stay awake.
const laptop = Effect.gen(function* () {
  const workspace = yield* Effect.promise(async () => realpath(await mkdtemp(join(tmpdir(), "ren-laptop-"))))
  const machineId = Machine.ID.create()
  const executor = yield* Layer.build(
    Executor.layer.pipe(
      Layer.provideMerge(BunServices.layer),
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            EXECUTOR_MACHINE_ID: machineId,
            HOME: `${workspace}.home`,
            EXECUTOR_WORKSPACE: workspace,
            EXECUTOR_SETUP_DIRECTORY: `${workspace}.setup`,
          }),
        ),
      ),
    ),
  )
  const device = yield* DeviceServer.make({ onCanSleep: Effect.void }).pipe(
    Effect.provide(DeviceDrives.layer({ root: `${workspace}.drive`, settleFor: Duration.zero })),
    Effect.provide(executor),
  )
  yield* device.become({ machineId, generation: 1, publicKeys: [TestHand.keys.publicKey] }, [])
  const holds = yield* Queue.unbounded<number>()
  const context = yield* Effect.context()
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => {
          const body = new Uint8Array(await request.arrayBuffer())
          const answer = device.answer(body, Object.fromEntries(request.headers)).pipe(
            Effect.flatMap((response) => bytesOf(response.body)),
            Effect.scoped,
          )
          if (new TextDecoder().decode(body).includes("awake.hold"))
            await Effect.runPromiseWith(context)(
              Effect.flatMap(Clock.currentTimeMillis, (at) => Queue.offer(holds, at)),
            )
          return new Response(await Effect.runPromiseWith(context)(answer), {
            headers: { "content-type": DeviceServer.contentType },
          })
        },
      }),
    ),
    (running) => Effect.promise(() => running.stop(true)),
  )
  const exp = 3600
  const access = {
    url: server.url,
    directory: join(workspace, sessionId),
    generation: 1,
    egress: false,
    expiresAt: DateTime.makeUnsafe(exp * 1000),
    // oxlint-disable-next-line ren/no-comments -- A device takes only the new form of the token. TestHand signs the one for machines from before it.
    token: Redacted.make(
      yield* Signature.sign(TestHand.keys.privateKey, {
        ...HandToken.payload({
          machine: machineId,
          generation: 1,
          brain: Brain.ofSession(sessionId),
          brainGeneration: 1,
          iat: 0,
          exp,
        }),
      }),
    ),
  }
  return { access, holds }
})

// oxlint-disable-next-line ren/no-comments -- Ren's storage. It answers an upload when the test says so.
const storage = Effect.gen(function* () {
  const uploads = yield* Queue.unbounded<void>()
  const gate = Promise.withResolvers<Response>()
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => {
          await request.arrayBuffer()
          Queue.offerUnsafe(uploads, undefined)
          return gate.promise
        },
      }),
    ),
    (running) => Effect.promise(() => running.stop(true)),
  )
  return { uploads, url: server.url.href, answer: Effect.sync(() => gate.resolve(new Response())) }
})

const handsOf = Effect.fnUntraced(function* (abilities: Machine.Abilities) {
  const device = yield* laptop
  const copies = yield* storage
  const copied = yield* Queue.unbounded<void>()
  const open = () => Effect.succeed({ ...device.access, abilities, canGetKeys: false })
  const hands = Context.get(
    yield* Layer.build(
      HandConnections.layer.pipe(
        Layer.provide(
          Layer.succeed(
            HandAccess.Service,
            HandAccess.Service.of({
              open,
              startCheckpoint: () =>
                Effect.succeedSome({
                  key: "1",
                  link: { url: copies.url, headers: {}, expiresAt: DateTime.makeUnsafe(3_600_000) },
                  unless: null,
                  maxBytes: 500_000_000,
                }),
              finishCheckpoint: () => Effect.asVoid(Queue.offer(copied, undefined)),
              renew: () => Effect.void,
            }),
          ),
        ),
        Layer.provide(FetchHttpClient.layer),
      ),
    ),
    HandConnections.Service,
  )
  return {
    use: hands.connect(sessionId).pipe(Effect.scoped),
    turnEnds: hands.release(sessionId),
    moves: hands.drop(sessionId),
    copy: hands.checkpoint(sessionId).pipe(Effect.andThen(Queue.take(copies.uploads))),
    copyEnds: copies.answer.pipe(Effect.andThen(Queue.take(copied))),
    checkUp: (working: Partial<HandConnections.Working>) =>
      hands.keepAwake({ turns: nobody, background: nobody, ...working }),
    // oxlint-disable-next-line ren/no-comments -- What a brain does while a chat works: a check-up each 30 seconds.
    checkUps: Effect.fnUntraced(function* (count: number, working: Partial<HandConnections.Working>) {
      yield* Effect.forEach(
        Array.from({ length: count }),
        () =>
          TestClock.adjust("30 seconds").pipe(
            Effect.andThen(hands.keepAwake({ turns: nobody, background: nobody, ...working })),
          ),
        { discard: true },
      )
    }),
    next: Queue.take(device.holds),
    taken: Effect.map(Queue.clear(device.holds), (holds) => holds.length),
  }
})

it.effect("a laptop is held from the first call of a turn, once a minute, until the turn ends", () =>
  Effect.gen(function* () {
    const hands = yield* handsOf(["shell", "files", "awake"])
    yield* hands.checkUp({ turns: chat })
    expect(yield* hands.taken).toBe(0)
    yield* hands.use
    yield* hands.next
    yield* hands.use
    yield* hands.checkUps(4, { turns: chat })
    expect(yield* hands.taken).toBe(2)
    yield* hands.turnEnds
    yield* hands.checkUps(4, {})
    expect(yield* hands.taken).toBe(0)
  }),
)

it.effect(
  "a turn that waits for a person and an open file panel let the laptop sleep, a background command does not",
  () =>
    Effect.gen(function* () {
      const hands = yield* handsOf(["shell", "files", "awake"])
      yield* Effect.forEach(Array.from({ length: 4 }), () =>
        TestClock.adjust("30 seconds").pipe(Effect.andThen(hands.use), Effect.andThen(hands.checkUp({}))),
      )
      expect(yield* hands.taken).toBe(0)
      yield* hands.turnEnds
      yield* hands.checkUps(4, { background: chat })
      expect(yield* hands.taken).toBe(2)
    }),
)

it.effect("a laptop stays awake while the last copy of a chat's work is on its way, and then sleeps", () =>
  Effect.gen(function* () {
    const hands = yield* handsOf(["shell", "files", "sessionFiles", "awake"])
    yield* hands.use
    yield* hands.copy
    yield* hands.turnEnds
    expect(yield* hands.checkUp({})).toBe(true)
    yield* hands.checkUps(4, {})
    expect(yield* hands.taken).toBe(3)
    yield* hands.copyEnds
    yield* hands.checkUp({}).pipe(Effect.repeat({ while: (isAwake) => isAwake }))
    yield* hands.checkUps(4, {})
    expect(yield* hands.taken).toBe(0)
  }),
)

it.effect("the brain comes again for a command after its turn, and not for a turn or an idle chat", () =>
  Effect.gen(function* () {
    const hands = yield* handsOf(["shell", "files", "awake"])
    yield* hands.use
    expect(yield* hands.checkUp({ background: chat })).toBe(true)
    expect(yield* hands.checkUp({})).toBe(false)
    const cloud = yield* handsOf(["shell", "files"])
    yield* cloud.use
    expect(yield* cloud.checkUp({ background: chat })).toBe(false)
  }),
)

it.effect("a command that never ends keeps its laptop awake for two hours after the last turn, not for ever", () =>
  Effect.gen(function* () {
    const hands = yield* handsOf(["shell", "files", "awake"])
    yield* hands.use
    yield* hands.checkUp({ turns: chat, background: chat })
    yield* TestClock.adjust("119 minutes")
    expect(yield* hands.checkUp({ background: chat })).toBe(true)
    yield* TestClock.adjust("2 minutes")
    expect(yield* hands.checkUp({ background: chat })).toBe(false)
    yield* hands.checkUp({ turns: chat, background: chat })
    yield* TestClock.adjust("1 hour")
    expect(yield* hands.checkUp({ background: chat })).toBe(true)
  }),
)

it.effect("a chat that moves away lets its laptop sleep, also with a background command", () =>
  Effect.gen(function* () {
    const hands = yield* handsOf(["shell", "files", "awake"])
    yield* hands.use
    yield* hands.moves
    yield* hands.checkUps(4, { turns: chat, background: chat })
    expect(yield* hands.taken).toBe(0)
  }),
)

it.effect("a hand in the cloud is never asked to stay awake", () =>
  Effect.gen(function* () {
    const hands = yield* handsOf(["shell", "files"])
    yield* hands.checkUp({ turns: chat })
    yield* hands.use
    yield* hands.checkUps(4, { turns: chat, background: chat })
    expect(yield* hands.taken).toBe(0)
  }),
)
