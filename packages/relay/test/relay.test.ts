import { testEffect } from "@ren/executor/testing"
import { DeviceToken } from "@ren/hand-api/device-token"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import { Brain } from "@ren/schema/brain"
import { expect } from "bun:test"
import { Clock, Context, Deferred, Effect, Exit, Fiber, Layer, Option, Queue, Scope } from "effect"
import { HttpServerRequest } from "effect/http"
import { TestClock } from "effect/testing"
import { Alarms } from "../src/alarms.js"
import { Lines } from "../src/lines.js"
import { Presence } from "../src/presence.js"
import { Records } from "../src/records.js"
import { Relay } from "../src/relay.js"
import { TestRen } from "./lib/ren.js"

const stores = Layer.mergeAll(Lines.layerMemory, Records.layerMemory)

const it = testEffect(stores)

const relay = Effect.gen(function* () {
  const built = yield* Layer.build(
    Relay.layer.pipe(
      Layer.provide([
        Layer.succeed(Relay.Keys)([TestRen.keys.publicKey]),
        Layer.succeed(Alarms.Service)({ set: () => Effect.void }),
        Layer.succeed(Presence.Service)({ report: () => Effect.succeed("accepted") }),
      ]),
    ),
  )
  return Context.get(built, Relay.Service)
})

const lineOf = Effect.fnUntraced(function* (computer: TestRen.Computer, connection: string) {
  const sent = yield* Queue.unbounded<string | Uint8Array>()
  const closed = yield* Deferred.make<number>()
  const line: Lines.Line = {
    connection,
    machineId: computer.machine,
    generation: computer.generation,
    reportToken: "",
    socket: {
      send: (frame) => Queue.offer(sent, frame),
      close: (code) => Deferred.succeed(closed, code),
    },
  }
  return { line, sent, closed }
})

const calling = Effect.fnUntraced(function* (service: Relay.Interface, computer: TestRen.Computer) {
  const token = yield* TestRen.handToken(computer, Brain.ID.create())
  const request = HttpServerRequest.fromWeb(
    new Request("http://relay/", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "x" }),
  )
  return yield* service
    .call(computer.device)
    .pipe(Effect.provideService(HttpServerRequest.HttpServerRequest, request), Effect.forkScoped)
})

const numberOfNextCall = (sent: Queue.Queue<string | Uint8Array>) =>
  Queue.take(sent).pipe(
    Effect.repeat({ until: (each) => typeof each === "string" && each.includes('"request"') }),
    Effect.map((frame) => /"call":(\d+)/u.exec(String(frame))?.at(1)),
  )

const online = Effect.fnUntraced(function* (service: Relay.Interface, computer: TestRen.Computer, line: Lines.Line) {
  yield* service.opened(computer.device, line)
  yield* service.received(computer.device, line.connection, hello(computer))
  yield* service.tick(computer.device)
})

const hello = (computer: TestRen.Computer) =>
  JSON.stringify({
    type: "hello",
    machineId: computer.machine,
    executorVersion: "1.0.0",
    abilities: [],
    features: [],
  } satisfies RelayFrames.FromDevice)

it.effect("the time limit of an older line does not close the line that replaced it", () =>
  Effect.gen(function* () {
    const lines = yield* Lines.Service
    const looking = yield* Deferred.make<void>()
    const looked = yield* Deferred.make<void>()
    const gate = { isArmed: false }
    const service = yield* relay.pipe(
      Effect.provideService(Lines.Service, {
        ...lines,
        current: (device) =>
          Effect.gen(function* () {
            if (gate.isArmed) {
              gate.isArmed = false
              yield* Deferred.succeed(looking, undefined)
              yield* Deferred.await(looked)
            }
            return yield* lines.current(device)
          }),
      }),
    )
    const computer = yield* TestRen.computer("", "")
    const older = yield* lineOf(computer, "1")
    const newer = yield* lineOf(computer, "2")
    yield* service.opened(computer.device, older.line)
    yield* TestClock.adjust(RelayFrames.limits.offlineAfterMs)
    gate.isArmed = true
    const ticking = yield* service.tick(computer.device).pipe(Effect.forkScoped)
    yield* Deferred.await(looking)
    const opening = yield* service
      .opened(computer.device, newer.line)
      .pipe(Effect.forkScoped({ startImmediately: true }))
    yield* Deferred.succeed(looked, undefined)
    yield* Fiber.join(ticking)
    yield* Fiber.join(opening)
    expect(yield* Deferred.isDone(older.closed)).toBe(true)
    expect(yield* Deferred.isDone(newer.closed)).toBe(false)
  }),
)

it.effect("Ren hears that a line closed, also when it was open for longer than its token lives", () =>
  Effect.gen(function* () {
    const computer = yield* TestRen.computer("", "")
    const reports: Array<boolean> = []
    const ren = { answers: true }
    const built = yield* Layer.build(
      Relay.layer.pipe(
        Layer.provide([
          Layer.succeed(Relay.Keys)([TestRen.keys.publicKey]),
          Layer.succeed(Alarms.Service)({ set: () => Effect.void }),
          Layer.succeed(Presence.Service)({
            report: (report) =>
              Effect.gen(function* () {
                if (!ren.answers) return yield* new Presence.Unanswered({ message: "Ren is down" })
                reports.push(report.isOnline)
                return "accepted" as const
              }),
          }),
        ]),
      ),
    )
    const service = Context.get(built, Relay.Service)
    const { line } = yield* lineOf(computer, "1")
    yield* online(service, computer, line)
    yield* Effect.forEach([1, 2, 3], () =>
      Effect.gen(function* () {
        yield* TestClock.adjust(DeviceToken.lifetimeSeconds.report * 500)
        const now = yield* Clock.currentTimeMillis
        yield* service.heard(computer.device, line.connection, now)
        yield* service.tick(computer.device)
      }),
    )
    ren.answers = false
    yield* service.closed(computer.device, line.connection)
    yield* service.tick(computer.device)
    expect(reports).toEqual([true])
    ren.answers = true
    yield* TestClock.adjust(Relay.reportEvery)
    yield* service.tick(computer.device)
    expect(reports).toEqual([true, false])
  }),
)

it.effect("a relay that woke gives no number again, whatever its clock says", () =>
  Effect.gen(function* () {
    const computer = yield* TestRen.computer("", "")
    yield* TestClock.setTime(Date.now())
    const { line, sent } = yield* lineOf(computer, "1")
    const awake = yield* relay
    yield* online(awake, computer, line)
    const numbers = yield* Effect.forEach([awake, awake, yield* relay], (service) =>
      Effect.andThen(calling(service, computer), numberOfNextCall(sent)),
    )
    expect(numbers.slice(0, 2)).toEqual(["1", "2"])
    expect(new Set(numbers).size).toBe(3)
  }),
)

it.effect("a call of an older line that ends late does not end the call with its number on the newer line", () =>
  Effect.gen(function* () {
    const computer = yield* TestRen.computer("", "")
    yield* TestClock.setTime(Date.now())
    const service = yield* relay
    const older = yield* lineOf(computer, "1")
    const newer = yield* lineOf(computer, "2")
    const olderCall = yield* Scope.make()
    yield* online(service, computer, older.line)
    yield* calling(service, computer).pipe(Scope.provide(olderCall))
    expect(yield* numberOfNextCall(older.sent)).toBe("1")
    yield* online(service, computer, newer.line)
    const waiting = yield* calling(service, computer)
    expect(yield* numberOfNextCall(newer.sent)).toBe("1")
    yield* Scope.close(olderCall, Exit.void)
    const answer: ReadonlyArray<RelayFrames.FromDevice> = [
      { type: "response", call: 1, status: 200, headers: {} },
      { type: "end", call: 1 },
    ]
    yield* Effect.forEach(answer, (frame) =>
      service.received(computer.device, newer.line.connection, JSON.stringify(frame)),
    )
    const answered = yield* Fiber.join(waiting).pipe(Effect.timeoutOption("1 second"), TestClock.withLive)
    expect(Option.map(answered, (response) => response.status)).toEqual(Option.some(200))
  }),
)

it.effect("answers a caller that is not Ren at once, also while the device changes", () =>
  Effect.gen(function* () {
    const lines = yield* Lines.Service
    const changing = yield* Deferred.make<void>()
    const service = yield* relay.pipe(
      Effect.provideService(Lines.Service, {
        ...lines,
        current: () => Deferred.succeed(changing, undefined).pipe(Effect.andThen(Effect.never)),
      }),
    )
    const computer = yield* TestRen.computer("", "")
    const { line } = yield* lineOf(computer, "1")
    yield* service.opened(computer.device, line).pipe(Effect.forkScoped)
    yield* Deferred.await(changing)
    const answers = yield* Effect.all([
      service.disconnect(computer.device, "Bearer no"),
      service.refuse(computer.device, undefined, { refusals: [{ brain: Brain.ID.create(), before: 1 }] }),
    ]).pipe(Effect.timeoutOption("1 second"), TestClock.withLive)
    expect(answers).toEqual(Option.some([false, false]))
  }),
)
