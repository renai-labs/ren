import { expect } from "bun:test"
import { TestAccess } from "./lib/access.js"
import { HandApi } from "@ren/hand-api/hand-api"
import { Executor } from "@ren/executor/executor"
import { HandClient } from "@ren/hand-api/hand-client"
import { TestHand, Relay, testEffect } from "@ren/executor/testing"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import {
  Cause,
  Clock,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Ref,
  Scope,
  Stream,
} from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { ChildProcess } from "effect/process"
import { TestClock } from "effect/testing"
import { mkdtemp, realpath, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { HandConnections } from "../src/hand/connections.js"
import { HandAccess } from "../src/hand/access.js"
import { HandError } from "../src/hand/error.js"
import { HandSession } from "../src/hand/session.js"
import { HandSpawner } from "../src/hand/session/spawner.js"
import { Probe } from "./lib/probe.js"

const machineId = Machine.ID.create()
const workspace = await realpath(await mkdtemp(join(tmpdir(), "ren-hand-")))
const elsewhere = await realpath(await mkdtemp(join(tmpdir(), "ren-hand-elsewhere-")))
await writeFile(join(workspace, "which"), workspace)
await writeFile(join(elsewhere, "which"), elsewhere)
const it = testEffect(TestHand.layer({ machineId, workspace }))

const which = (connection: HandConnections.Connection) =>
  connection.client["files.read"]({ path: "which" }).pipe(
    Effect.orDie,
    Effect.map((result) => new TextDecoder().decode(result.bytes)),
  )

const sessionId = Session.ID.create()
const brain = Brain.ofSession(sessionId)
const folder = (root = workspace) => join(root, sessionId)

const accessAt = (
  url: string,
  options: {
    readonly issuedAt?: number
    readonly lifetimeMs?: number
    readonly root?: string
    readonly generation?: number
  } = {},
) =>
  TestHand.access({
    url,
    machineId,
    brain,
    directory: folder(options.root),
    ...(options.issuedAt !== undefined && { issuedAt: options.issuedAt }),
    ...(options.lifetimeMs !== undefined && { lifetimeMs: options.lifetimeMs }),
    ...(options.generation !== undefined && { generation: options.generation }),
  })

const handsWith = (
  access: Layer.Layer<HandAccess.Service>,
  http: Layer.Layer<HttpClient.HttpClient> = FetchHttpClient.layer,
) =>
  Layer.build(HandConnections.layer.pipe(Layer.provide(access), Layer.provide(http))).pipe(
    Effect.map((context) => Context.get(context, HandConnections.Service)),
  )

const opening = (open: HandAccess.Interface["open"]) =>
  Layer.succeed(
    HandAccess.Service,
    HandAccess.Service.of({ open, ...TestAccess.withoutCheckpoints, renew: () => Effect.void }),
  )

const machine = (options: Parameters<typeof TestHand.layer>[0]) =>
  Layer.build(Layer.fresh(TestHand.layer(options))).pipe(
    Effect.flatMap((context) => Effect.provide(TestHand.url, context)),
  )

const renDown = HandError.retryLater("renUnreachable", "Ren can't be reached.")

const noAccess = HandError.failed("noHand", "This chat has no device.")

const connect = (hands: HandConnections.Interface) => hands.connect(sessionId)

const build = (options: { readonly failures: number; readonly gate?: Deferred.Deferred<void> }) =>
  Effect.gen(function* () {
    const access = yield* accessAt(yield* TestHand.url)
    const opens = yield* Ref.make(0)
    const requests = yield* Ref.make(0)
    const http = Layer.effect(
      HttpClient.HttpClient,
      Effect.map(HttpClient.HttpClient, (client) =>
        HttpClient.mapRequestEffect(client, (request) =>
          Ref.update(requests, (count) => count + 1).pipe(Effect.as(request)),
        ),
      ),
    ).pipe(Layer.provide(FetchHttpClient.layer))
    const host = opening(() =>
      Effect.gen(function* () {
        if (options.gate) yield* Deferred.await(options.gate)
        const count = yield* Ref.getAndUpdate(opens, (value) => value + 1)
        return count < options.failures ? { ...access, token: Redacted.make("invalid") } : access
      }),
    )
    const hands = yield* Layer.build(HandConnections.layer.pipe(Layer.provide(host), Layer.provide(http))).pipe(
      Effect.map((context) => Context.get(context, HandConnections.Service)),
    )
    return { hands, opens, requests }
  })

it.live("concurrent failing connects share one failure and one renewal", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>()
    const subject = yield* build({ failures: 2, gate })
    const [exits] = yield* Effect.all(
      [
        Effect.all(
          Array.from({ length: 10 }, () => Effect.exit(connect(subject.hands))),
          { concurrency: "unbounded" },
        ),
        Deferred.succeed(gate, undefined),
      ],
      { concurrency: "unbounded" },
    )
    const errors = exits.map((exit) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined))
    expect(errors[0]).toBeInstanceOf(HandConnections.Unavailable)
    expect(new Set(errors).size).toBe(1)
    expect(yield* Ref.get(subject.opens)).toBe(2)
    expect(yield* Ref.get(subject.requests)).toBe(2)
  }),
)

it.live(
  "a failed lookup is not cached, the next connect retries, and the first contact makes the session's folder",
  () =>
    Effect.gen(function* () {
      const subject = yield* build({ failures: 4 })
      expect((yield* Effect.flip(connect(subject.hands))).failure.code).toBe("tokenRefused")
      expect((yield* Effect.flip(connect(subject.hands))).failure.code).toBe("tokenRefused")
      const connection = yield* connect(subject.hands)
      expect(connection.hello.machineId).toBe(machineId)
      expect((yield* Effect.promise(() => stat(folder()))).isDirectory()).toBe(true)
      expect(yield* Ref.get(subject.opens)).toBe(5)
      expect(yield* connect(subject.hands)).toBe(connection)
      expect(yield* Ref.get(subject.opens)).toBe(5)
    }),
)

it.live("a session without access fails with no access", () =>
  Effect.gen(function* () {
    const hands = yield* handsWith(TestAccess.fixed(new Map()))
    const error = yield* connect(hands).pipe(Effect.flip)
    expect(HandConnections.failureOf(error)).toMatchObject({ kind: "final", code: "noHand", retryAt: null })
    expect(error.message).toBe(
      "This chat has no device. Do not retry. Continue without file and shell tools, or tell the user.",
    )
  }),
)

it.live("an executor that serves another hand refuses the token, and the call fails with token refused", () =>
  Effect.gen(function* () {
    const access = yield* TestHand.access({
      url: yield* TestHand.url,
      machineId: Machine.ID.create(),
      brain,
      directory: folder(),
    })
    const hands = yield* handsWith(TestAccess.fixed(new Map([[sessionId, access]])))
    expect(HandConnections.failureOf(yield* Effect.flip(connect(hands)))).toMatchObject({
      kind: "retry",
      code: "tokenRefused",
      retryAt: null,
    })
  }),
)

it.live("a session folder that is a file on the sandbox fails the first contact with its cause", () =>
  Effect.gen(function* () {
    const root = yield* Effect.promise(async () => realpath(await mkdtemp(join(tmpdir(), "ren-folder-file-"))))
    yield* Effect.promise(() => writeFile(join(root, sessionId), "not a folder"))
    const url = yield* machine({ machineId, workspace: root })
    const hands = yield* handsWith(TestAccess.fixed(new Map([[sessionId, yield* accessAt(url, { root })]])))
    const error = yield* connect(hands).pipe(Effect.flip)
    expect(error.failure.code).toBe("folderFailed")
    expect(error.message).toContain("Could not create the chat folder")
    expect(error.message).not.toContain(sessionId)
    expect(error.message).toContain("Try again now.")
  }),
)

it.effect("refreshes a token in its last five minutes, once for many concurrent calls, and keeps the connection", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const opens = yield* Ref.make(0)
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const hands = yield* handsWith(
      opening(() =>
        Ref.getAndUpdate(opens, (count) => count + 1).pipe(
          Effect.tap((count) =>
            count === 1
              ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release)))
              : Effect.void,
          ),
          Effect.andThen(Clock.currentTimeMillis),
          Effect.flatMap((issuedAt) => accessAt(url, { issuedAt, lifetimeMs: 900_000 })),
        ),
      ),
    )
    const connection = yield* connect(hands)
    yield* TestClock.adjust(Duration.seconds(9 * 60 + 59))
    yield* connection.client["executor.hello"]()
    expect(yield* Ref.get(opens)).toBe(1)
    yield* TestClock.adjust(Duration.seconds(2))
    const call = Effect.scoped(connect(hands)).pipe(Effect.flatMap((current) => current.client["executor.hello"]()))
    const parent = yield* Effect.forkScoped(call)
    yield* Deferred.await(entered)
    const subagent = yield* Effect.forkScoped(call)
    yield* Deferred.succeed(release, undefined)
    expect([(yield* Fiber.join(parent)).machineId, (yield* Fiber.join(subagent)).machineId]).toEqual([
      machineId,
      machineId,
    ])
    expect(yield* Ref.get(opens)).toBe(2)
    yield* connection.client["executor.hello"]()
    expect(yield* Ref.get(opens)).toBe(2)
    expect(yield* connect(hands)).toBe(connection)
  }),
)

it.effect("a 20-second token refreshes in its last third, not on every call", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const opens = yield* Ref.make(0)
    const hands = yield* handsWith(
      opening(() =>
        Ref.update(opens, (count) => count + 1).pipe(
          Effect.andThen(Clock.currentTimeMillis),
          Effect.flatMap((issuedAt) => accessAt(url, { issuedAt, lifetimeMs: 20_000 })),
        ),
      ),
    )
    const connection = yield* connect(hands)
    yield* Effect.forEach([1, 2, 3], () => connection.client["executor.hello"](), { discard: true })
    expect(yield* Ref.get(opens)).toBe(1)
    yield* TestClock.adjust(Duration.seconds(14))
    yield* connection.client["executor.hello"]()
    expect(yield* Ref.get(opens)).toBe(2)
  }),
)

it.effect("a failed first lookup recovers as soon as Ren answers, without a reset or a clock tick", () =>
  Effect.gen(function* () {
    const access = yield* accessAt(yield* TestHand.url)
    const down = yield* Ref.make(true)
    const hands = yield* handsWith(
      opening(() => Ref.get(down).pipe(Effect.flatMap((isDown) => (isDown ? renDown : Effect.succeed(access))))),
    )
    const error = yield* Effect.flip(connect(hands))
    expect(HandConnections.failureOf(error)).toMatchObject({
      kind: "retry",
      code: "renUnreachable",
      retryAt: DateTime.makeUnsafe(30_000),
    })
    expect(error.message).toBe("Ren can't be reached. Try again at 1970-01-01T00:00:30.000Z.")
    yield* Ref.set(down, false)
    expect(yield* which(yield* connect(hands))).toBe(workspace)
  }),
)

it.effect("throttles refresh only while the token works and recovers immediately after expiry", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const opens = yield* Ref.make(0)
    const isDown = yield* Ref.make(false)
    const hands = yield* handsWith(
      opening(() =>
        Ref.update(opens, (count) => count + 1).pipe(
          Effect.andThen(Ref.get(isDown)),
          Effect.flatMap((down) =>
            down
              ? renDown
              : Clock.currentTimeMillis.pipe(
                  Effect.flatMap((issuedAt) => accessAt(url, { issuedAt, lifetimeMs: 600_000 })),
                ),
          ),
        ),
      ),
    )
    const connection = yield* connect(hands)
    yield* Ref.set(isDown, true)
    yield* TestClock.adjust(Duration.minutes(7))
    yield* Effect.forEach(Array.from({ length: 100 }), () => connection.client["executor.hello"](), {
      discard: true,
    })
    expect(yield* Ref.get(opens)).toBe(2)
    yield* TestClock.adjust(Duration.seconds(29))
    yield* connection.client["executor.hello"]()
    expect(yield* Ref.get(opens)).toBe(2)
    yield* TestClock.adjust(Duration.seconds(2))
    yield* connection.client["executor.hello"]()
    expect(yield* Ref.get(opens)).toBe(3)
    expect(yield* connect(hands)).toBe(connection)
    yield* TestClock.adjust(Duration.minutes(4))
    const error = yield* connect(hands).pipe(Effect.flip)
    expect(error.failure.code).toBe("renUnreachable")
    yield* Ref.set(isDown, false)
    expect((yield* connect(hands)).hello.machineId).toBe(machineId)
  }),
)

it.effect("a refresh that Ren answers with no access stops the pending write and closes the connection", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const opens = yield* Ref.make(0)
    const down = yield* Ref.make(false)
    const hands = yield* handsWith(
      opening(() =>
        Ref.getAndUpdate(opens, (count) => count + 1).pipe(
          Effect.flatMap((count) =>
            count === 0
              ? Clock.currentTimeMillis.pipe(
                  Effect.flatMap((issuedAt) => accessAt(url, { issuedAt, lifetimeMs: 600_000 })),
                )
              : Ref.get(down).pipe(Effect.flatMap((isDown) => (isDown ? renDown : Effect.fail(noAccess)))),
          ),
        ),
      ),
    )
    const connection = yield* connect(hands)
    yield* TestClock.adjust(Duration.minutes(7))
    const write = yield* Effect.flip(connection.client["files.write"]({ path: "revoked", bytes: new Uint8Array() }))
    expect(HandConnections.failureOf(write)?.code).toBe("noHand")
    yield* Ref.set(down, true)
    const borrowed = yield* Effect.flip(connection.client["files.write"]({ path: "revoked", bytes: new Uint8Array() }))
    expect(HandConnections.failureOf(borrowed)?.code).toBe("noHand")
    expect(yield* Ref.get(opens)).toBe(2)
    yield* Ref.set(down, false)
    expect(yield* Effect.promise(() => Bun.file(join(workspace, "revoked")).exists())).toBe(false)
    const error = yield* connect(hands).pipe(Effect.flip)
    expect(error.failure.code).toBe("noHand")
  }),
)

it.live(
  "a sandbox that does not answer fails the call once, and each next call asks Ren to check the machine until it reaches the new sandbox",
  () =>
    Effect.gen(function* () {
      const relay = yield* Relay.make(Relay.portOf(yield* TestHand.url))
      const second = yield* machine({ machineId, workspace: elsewhere })
      const current = yield* Ref.make(yield* accessAt(relay.url))
      const asked = yield* Ref.make<ReadonlyArray<boolean>>([])
      const hands = yield* handsWith(
        opening((_id, options) =>
          Ref.update(asked, (all) => [...all, options.unreachable]).pipe(Effect.andThen(Ref.get(current))),
        ),
      )
      const connection = yield* connect(hands)
      yield* relay.refuse(true)
      yield* relay.cut
      const failed = yield* connection.client["process.spawn"]({ command: "true", arguments: [] }).pipe(Effect.flip)
      expect(HandClient.isNoAnswer(failed)).toBe(true)
      expect(yield* Ref.get(asked)).toEqual([false])
      const error = yield* Effect.flip(connect(hands))
      expect(error.failure.code).toBe("noAnswer")
      expect(error.message).toBe("The device does not answer. Try again now.")
      yield* Ref.set(current, yield* accessAt(second, { root: elsewhere, generation: 2 }))
      const next = yield* connect(hands)
      expect([yield* which(next), yield* Ref.get(asked)]).toEqual([elsewhere, [false, true, true]])
    }),
)

const statArrived = Effect.runSync(Deferred.make<void>())

const frozen = Layer.effect(
  Executor.Service,
  Effect.map(Executor.Service, (executor) =>
    Executor.Service.of({
      ...executor,
      stat: () => Deferred.succeed(statArrived, undefined).pipe(Effect.andThen(Effect.never)),
    }),
  ),
).pipe(Layer.provide(Executor.layer))

it.effect("a call to a sandbox that accepts the request and never answers ends in its time limit", () =>
  Effect.gen(function* () {
    const url = yield* machine({ machineId, workspace, executor: frozen })
    const opens = yield* Ref.make(0)
    const access = yield* accessAt(url, { lifetimeMs: 3_600_000 })
    const hands = yield* handsWith(opening(() => Ref.update(opens, (count) => count + 1).pipe(Effect.as(access))))
    const connection = yield* connect(hands)
    const call = yield* connection.client["files.stat"]({ path: folder() }).pipe(Effect.flip, Effect.forkScoped)
    yield* Deferred.await(statArrived)
    yield* TestClock.adjust(HandClient.answerWithin)
    const error = yield* Fiber.join(call)
    expect(HandConnections.failureOf(error)).toMatchObject({ code: "lostDuringCall", kind: "check" })
    yield* connect(hands)
    expect(yield* Ref.get(opens)).toBe(2)
  }),
)

it.live("keeps a connection when only its token changes", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const first = yield* accessAt(url)
    const context = yield* Layer.build(TestAccess.memory(new Map([[sessionId, first]])))
    const memory = Context.get(context, TestAccess.Memory)
    const hands = yield* handsWith(Layer.succeedContext(context))
    const kept = yield* Effect.scoped(connect(hands))
    yield* memory.set(sessionId, yield* accessAt(url, { lifetimeMs: 900_000 }))
    expect(yield* Effect.scoped(connect(hands))).toBe(kept)
  }),
)

const controlled = Effect.fnUntraced(function* (initial: Effect.Success<ReturnType<HandAccess.Interface["open"]>>) {
  const current = yield* Ref.make<typeof initial | HandError.Failed>(initial)
  const gate = yield* Ref.make(
    Option.none<{ readonly entered: Deferred.Deferred<void>; readonly release: Deferred.Deferred<void> }>(),
  )
  const hands = yield* handsWith(
    Layer.succeed(
      HandAccess.Service,
      HandAccess.Service.of({
        ...TestAccess.withoutCheckpoints,
        renew: () => Effect.void,
        open: () =>
          Effect.gen(function* () {
            const snapshot = yield* Ref.get(current)
            const held = yield* Ref.getAndSet(gate, Option.none())
            if (Option.isSome(held)) {
              yield* Deferred.succeed(held.value.entered, undefined)
              yield* Deferred.await(held.value.release)
            }
            if (snapshot instanceof HandError.Failed) return yield* snapshot
            return snapshot
          }),
      }),
    ),
  )
  return {
    current,
    hands,
    holdNextOpen: Effect.gen(function* () {
      const held = { entered: yield* Deferred.make<void>(), release: yield* Deferred.make<void>() }
      yield* Effect.addFinalizer(() => Deferred.succeed(held.release, undefined))
      yield* Ref.set(gate, Option.some(held))
      return held
    }),
  }
})

const where = (hands: HandConnections.Interface) => Effect.scoped(Effect.flatMap(connect(hands), which))

for (const change of ["revoked", "replaced"] as const) {
  it.effect(
    `a delayed renewal that reports access was ${change} stops a turn that already opened the same device`,
    () =>
      Effect.gen(function* () {
        const url = yield* TestHand.url
        const subject = yield* controlled(yield* accessAt(url, { issuedAt: 0, lifetimeMs: 30_000 }))
        const first = yield* connect(subject.hands)
        yield* subject.hands.release(sessionId)
        yield* TestClock.adjust(Duration.seconds(21))
        const issuedAt = yield* Clock.currentTimeMillis
        const original = yield* accessAt(url, { issuedAt })
        yield* Ref.set(subject.current, original)
        const opening = yield* subject.holdNextOpen
        const pending = yield* Effect.forkScoped(connect(subject.hands))
        yield* Deferred.await(opening.entered)
        const replacement = yield* accessAt(url, { generation: 2, issuedAt })
        yield* Ref.set(subject.current, change === "revoked" ? noAccess : replacement)
        const renewal = yield* subject.holdNextOpen
        const heartbeat = yield* first.client["process.heartbeat"]({ id: HandApi.ProcessID.create() }).pipe(
          Effect.flip,
          Effect.forkScoped,
        )
        yield* Deferred.await(renewal.entered)
        yield* Deferred.succeed(opening.release, undefined)
        const second = yield* Fiber.join(pending)
        expect(second.generation).toBe(1)
        yield* Deferred.succeed(renewal.release, undefined)
        const code = change === "revoked" ? "noHand" : "replaced"
        expect(HandConnections.failureOf(yield* Fiber.join(heartbeat))?.code).toBe(code)
        const path = `blocked-${change}`
        const write = yield* Effect.result(second.client["files.write"]({ path, bytes: new Uint8Array() }))
        expect(write._tag === "Failure" && HandConnections.failureOf(write.failure)?.code).toBe(code)
        expect(yield* Effect.promise(() => Bun.file(join(workspace, path)).exists())).toBe(false)
        if (change === "revoked") {
          expect((yield* Effect.flip(connect(subject.hands))).failure.code).toBe("noHand")
          yield* Ref.set(subject.current, original)
        }
        const fresh = yield* connect(subject.hands)
        expect(fresh).not.toBe(second)
        expect(fresh.generation).toBe(change === "revoked" ? 1 : 2)
        expect(yield* which(fresh)).toBe(workspace)
      }),
  )

  it.effect(`an opening turn discards its delayed access when the previous turn learns the device was ${change}`, () =>
    Effect.gen(function* () {
      const url = yield* TestHand.url
      const subject = yield* controlled(yield* accessAt(url, { issuedAt: 0, lifetimeMs: 30_000 }))
      const first = yield* connect(subject.hands)
      yield* subject.hands.release(sessionId)
      yield* TestClock.adjust(Duration.seconds(21))
      yield* Ref.set(subject.current, yield* accessAt(url, { issuedAt: yield* Clock.currentTimeMillis }))
      const gate = yield* subject.holdNextOpen
      const pending = yield* Effect.forkScoped(Effect.flip(connect(subject.hands)))
      yield* Deferred.await(gate.entered)
      const replacement = yield* accessAt(url, { generation: 2, issuedAt: yield* Clock.currentTimeMillis })
      yield* Ref.set(subject.current, change === "revoked" ? noAccess : replacement)
      const failure = yield* Effect.flip(first.client["process.heartbeat"]({ id: HandApi.ProcessID.create() }))
      expect(HandConnections.failureOf(failure)?.code).toBe(change === "revoked" ? "noHand" : "replaced")
      if (change === "revoked") {
        expect((yield* Effect.flip(connect(subject.hands))).failure.code).toBe("noHand")
        yield* Ref.set(subject.current, replacement)
      }
      const fresh = yield* connect(subject.hands)
      expect(fresh.generation).toBe(2)
      yield* Deferred.succeed(gate.release, undefined)
      expect((yield* Fiber.join(pending)).failure.code).toBe("noAnswer")
      expect(yield* connect(subject.hands)).toBe(fresh)
      expect(yield* which(fresh)).toBe(workspace)
    }),
  )
}

it.effect("a delayed refusal for the old device leaves the new generation connected", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const subject = yield* controlled(yield* accessAt(url, { issuedAt: 0, lifetimeMs: 30_000 }))
    const first = yield* connect(subject.hands)
    yield* subject.hands.release(sessionId)
    yield* TestClock.adjust(Duration.seconds(21))
    yield* Ref.set(subject.current, noAccess)
    const renewal = yield* subject.holdNextOpen
    const heartbeat = yield* first.client["process.heartbeat"]({ id: HandApi.ProcessID.create() }).pipe(
      Effect.flip,
      Effect.forkScoped,
    )
    yield* Deferred.await(renewal.entered)
    yield* Ref.set(subject.current, yield* accessAt(url, { generation: 2, issuedAt: yield* Clock.currentTimeMillis }))
    const fresh = yield* connect(subject.hands)
    yield* Deferred.succeed(renewal.release, undefined)
    expect(HandConnections.failureOf(yield* Fiber.join(heartbeat))?.code).toBe("replaced")
    expect(yield* connect(subject.hands)).toBe(fresh)
    expect(yield* which(fresh)).toBe(workspace)
  }),
)

it.effect("expired requests and command scope cleanup share one renewal deadline and forget its failure", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const opens = yield* Ref.make(0)
    const entered = yield* Deferred.make<void>()
    const recovered = yield* Deferred.make<void>()
    const link = yield* Probe.link
    const hands = yield* handsWith(
      opening(() =>
        Effect.gen(function* () {
          const count = yield* Ref.getAndUpdate(opens, (n) => n + 1)
          if (count > 0) {
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(recovered)
          }
          return yield* accessAt(url, { issuedAt: yield* Clock.currentTimeMillis, lifetimeMs: 3_000 })
        }),
      ),
      link.layer,
    )
    const held = yield* connect(hands)
    const scope = yield* Scope.fork(yield* Effect.scope)
    const handle = yield* HandSpawner.make(held, (signal) => new Error(signal))
      .spawn(ChildProcess.make("sh", ["-c", "echo ready; exec cat"]))
      .pipe(Scope.provide(scope))
    yield* Stream.runHead(handle.stdout)
    yield* TestClock.adjust(Duration.seconds(3))
    const before = yield* Ref.get(link.requests)
    const reads = yield* Effect.forEach([1, 2, 3], () =>
      held.client["files.read"]({ path: "which" }).pipe(Effect.flip, Effect.forkScoped({ startImmediately: true })),
    )
    yield* Deferred.await(entered)
    const closing = yield* Scope.close(scope, Exit.void).pipe(Effect.forkScoped({ startImmediately: true }))
    yield* Effect.addFinalizer(() => Deferred.succeed(recovered, undefined))
    yield* TestClock.adjust(Duration.seconds(9))
    expect(closing.pollUnsafe()).toBeUndefined()
    yield* TestClock.adjust(Duration.seconds(1))
    const closed = closing.pollUnsafe()
    const completed = reads.map((read) => read.pollUnsafe())
    yield* Deferred.succeed(recovered, undefined)
    expect(closed).toBeDefined()
    expect(completed.every((result) => result !== undefined)).toBe(true)
    yield* Fiber.join(closing)
    const errors = yield* Effect.forEach(reads, (read) => Effect.map(Fiber.join(read), HandConnections.failureOf))
    expect(new Set(errors).size).toBe(1)
    expect(errors.at(0)?.code).toBe("renUnreachable")
    expect(yield* Ref.get(opens)).toBe(2)
    expect(yield* Ref.get(link.requests)).toEqual(before)
    expect(yield* which(held)).toBe(workspace)
    expect(yield* Ref.get(opens)).toBe(3)
  }),
)

it.effect("a held renewal gets its own deadline before a heartbeat or a kill uses the still valid token", () =>
  Effect.gen(function* () {
    const subject = yield* controlled(yield* accessAt(yield* TestHand.url, { issuedAt: 0, lifetimeMs: 90_000 }))
    const connection = yield* connect(subject.hands)
    yield* TestClock.adjust(Duration.seconds(59))
    const command = yield* connection.client["process.spawn"]({ command: "cat", arguments: [], hasStdin: true })
    yield* TestClock.adjust(Duration.seconds(1))
    const gate = yield* subject.holdNextOpen
    const id = command.id
    const heartbeat = yield* Effect.forkScoped(connection.client["process.heartbeat"]({ id }))
    yield* Deferred.await(gate.entered)
    const kill = yield* Effect.forkScoped(connection.client["process.kill"]({ id, signal: "SIGKILL" }))
    yield* TestClock.adjust(Duration.seconds(10))
    yield* Fiber.join(heartbeat)
    yield* Fiber.join(kill)
    yield* Deferred.succeed(gate.release, undefined)
    const events = yield* connection.client["process.output"]({ id }).pipe(Stream.runCollect)
    expect(events.at(-1)).toMatchObject({ type: "exit", signal: "SIGKILL" })
    expect(yield* connect(subject.hands)).toBe(connection)
  }),
)

it.effect("a process keeps access across turns and expiry only while the device stays the same", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const generation = yield* Ref.make(1)
    const link = yield* Probe.link
    const hands = yield* handsWith(
      opening(() =>
        Effect.gen(function* () {
          return yield* accessAt(url, {
            issuedAt: yield* Clock.currentTimeMillis,
            lifetimeMs: 20_000,
            generation: yield* Ref.get(generation),
          })
        }),
      ),
      link.layer,
    )
    const first = yield* connect(hands)
    const command = yield* first.client["process.spawn"]({ command: "cat", arguments: [], hasStdin: true })
    const id = command.id
    yield* hands.release(sessionId)
    yield* TestClock.adjust(Duration.seconds(10))
    const second = yield* connect(hands)
    expect(second).not.toBe(first)
    yield* first.client["process.heartbeat"]({ id })
    yield* TestClock.adjust(Duration.seconds(11))
    yield* first.client["process.heartbeat"]({ id })
    yield* first.client["process.write"]({ id, data: new TextEncoder().encode("continued"), end: false })
    const output = yield* first.client["process.output"]({ id }).pipe(Stream.runHead)
    expect(Option.getOrUndefined(output)).toMatchObject({
      type: "stdout",
      bytes: new TextEncoder().encode("continued"),
    })
    expect(yield* connect(hands)).toBe(second)
    yield* hands.release(sessionId)
    yield* Ref.set(generation, 2)
    expect((yield* connect(hands)).generation).toBe(2)
    const before = yield* Ref.get(link.requests)
    const stopped = yield* Effect.flip(first.client["process.heartbeat"]({ id }))
    expect(HandConnections.failureOf(stopped)?.code).toBe("replaced")
    expect(yield* Ref.get(link.requests)).toEqual(before)
  }),
)

for (const next of ["no other turn", "the next turn"] as const)
  it.effect(`work whose first contact is still opening when its turn ends can write, with ${next} connected`, () =>
    Effect.gen(function* () {
      const subject = yield* controlled(yield* accessAt(yield* TestHand.url))
      const gate = yield* subject.holdNextOpen
      const opening = yield* Effect.forkScoped(connect(subject.hands))
      yield* Deferred.await(gate.entered)
      yield* subject.hands.release(sessionId)
      if (next === "the next turn") yield* connect(subject.hands)
      yield* Deferred.succeed(gate.release, undefined)
      const work = yield* Fiber.join(opening)
      const path = `opened-late-${next.replaceAll(" ", "-")}`
      yield* work.client["files.write"]({ path, bytes: new Uint8Array() })
      expect(yield* Effect.promise(() => Bun.file(join(workspace, path)).exists())).toBe(true)
    }),
  )

it.effect("work whose first contact finds the old device after the next turn has the new one gets no connection", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const subject = yield* controlled(yield* accessAt(url))
    const gate = yield* subject.holdNextOpen
    const opening = yield* Effect.forkScoped(Effect.flip(connect(subject.hands)))
    yield* Deferred.await(gate.entered)
    yield* subject.hands.release(sessionId)
    yield* Ref.set(subject.current, yield* accessAt(url, { generation: 2 }))
    const fresh = yield* connect(subject.hands)
    yield* Deferred.succeed(gate.release, undefined)
    expect((yield* Fiber.join(opening)).failure.code).toBe("noAnswer")
    expect(fresh.generation).toBe(2)
    yield* fresh.client["files.write"]({ path: "on-the-new-device", bytes: new Uint8Array() })
    expect(yield* connect(subject.hands)).toBe(fresh)
  }),
)

it.effect("work that goes on after its turn writes files and starts commands, until the chat has another device", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const subject = yield* controlled(yield* accessAt(url))
    const work = yield* connect(subject.hands)
    const write = (path: string) => work.client["files.write"]({ path, bytes: new TextEncoder().encode(path) })
    const written = (path: string) => Effect.promise(() => Bun.file(join(workspace, path)).exists())
    yield* subject.hands.release(sessionId)
    yield* write("after-its-turn")
    const next = yield* connect(subject.hands)
    expect(next).not.toBe(work)
    yield* write("during-the-next-turn")
    const command = yield* work.client["process.spawn"]({ command: "true", arguments: [], hasStdin: false })
    yield* work.client["process.output"]({ id: command.id }).pipe(Stream.runDrain)
    expect(yield* Effect.forEach(["after-its-turn", "during-the-next-turn"], written)).toEqual([true, true])
    yield* subject.hands.release(sessionId)
    yield* Ref.set(subject.current, yield* accessAt(url, { generation: 2 }))
    expect((yield* connect(subject.hands)).generation).toBe(2)
    expect(HandConnections.failureOf(yield* Effect.flip(write("on-the-old-device")))?.code).toBe("replaced")
    const spawned = work.client["process.spawn"]({ command: "true", arguments: [], hasStdin: false })
    expect(HandConnections.failureOf(yield* Effect.flip(spawned))?.code).toBe("replaced")
    expect(yield* written("on-the-old-device")).toBe(false)
  }),
)

it.effect("work that goes on after its turn stops writing to the device that the chat leaves", () =>
  Effect.gen(function* () {
    const subject = yield* controlled(yield* accessAt(yield* TestHand.url))
    const work = yield* connect(subject.hands)
    yield* subject.hands.release(sessionId)
    yield* work.client["files.write"]({ path: "before-the-move", bytes: new Uint8Array() })
    yield* subject.hands.drop(sessionId)
    const path = "during-the-move"
    yield* Effect.flip(work.client["files.write"]({ path, bytes: new Uint8Array() }))
    expect(yield* Effect.promise(() => Bun.file(join(workspace, path)).exists())).toBe(false)
  }),
)

for (const code of ["noToken", "startFailed"] as const)
  it.effect(`a command survives ${code} at the end of a turn and at a refresh until its device token expires`, () =>
    Effect.gen(function* () {
      const access = yield* accessAt(yield* TestHand.url, { issuedAt: 0, lifetimeMs: 90_000 })
      const isFailing = yield* Ref.make(false)
      const failure = HandError.retryLater(code, "Not now.")
      const hands = yield* handsWith(
        Layer.succeed(
          HandAccess.Service,
          HandAccess.Service.of({
            open: () => Effect.flatMap(Ref.get(isFailing), (failing) => (failing ? failure : Effect.succeed(access))),
            ...TestAccess.withoutCheckpoints,
            renew: () => failure,
          }),
        ),
      )
      const connection = yield* connect(hands)
      const command = yield* connection.client["process.spawn"]({ command: "cat", arguments: [], hasStdin: true })
      const heartbeat = connection.client["process.heartbeat"]({ id: command.id })
      yield* Ref.set(isFailing, true)
      yield* hands.release(sessionId)
      yield* heartbeat.pipe(Effect.andThen(TestClock.adjust(Duration.seconds(10))), Effect.repeat({ times: 8 }))
      expect(HandConnections.failureOf(yield* Effect.flip(heartbeat))?.code).toBe(code)
    }),
  )

it.effect("a renewal for a previous turn that finds a replacement also stops the current turn's writes", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const subject = yield* controlled(yield* accessAt(url, { issuedAt: 0, lifetimeMs: 30_000 }))
    const first = yield* connect(subject.hands)
    yield* subject.hands.release(sessionId)
    yield* Ref.set(subject.current, yield* accessAt(url, { issuedAt: 0 }))
    const second = yield* connect(subject.hands)
    yield* TestClock.adjust(Duration.seconds(21))
    yield* Ref.set(subject.current, yield* accessAt(url, { generation: 2, issuedAt: yield* Clock.currentTimeMillis }))
    const error = yield* Effect.flip(first.client["process.heartbeat"]({ id: HandApi.ProcessID.create() }))
    expect(HandConnections.failureOf(error)?.code).toBe("replaced")
    const write = yield* Effect.flip(second.client["files.write"]({ path: "retired", bytes: new Uint8Array() }))
    expect(HandConnections.failureOf(write)?.code).toBe("replaced")
    expect(yield* Effect.promise(() => Bun.file(join(workspace, "retired")).exists())).toBe(false)
    expect((yield* connect(subject.hands)).generation).toBe(2)
  }),
)

it.effect("a lookup that finishes after a reset cannot replace or invalidate the next connection", () =>
  Effect.gen(function* () {
    const subject = yield* controlled(yield* accessAt(yield* TestHand.url, { issuedAt: 0 }))
    const gate = yield* subject.holdNextOpen
    const pending = yield* Effect.forkScoped(Effect.exit(connect(subject.hands)))
    yield* Deferred.await(gate.entered)
    yield* subject.hands.reset
    yield* Ref.set(subject.current, yield* accessAt(yield* TestHand.url, { issuedAt: 0, generation: 2 }))
    const current = yield* connect(subject.hands)
    yield* Deferred.succeed(gate.release, undefined)
    expect(Exit.isFailure(yield* Fiber.join(pending))).toBe(true)
    expect(yield* connect(subject.hands)).toBe(current)
    expect(yield* which(current)).toBe(workspace)
  }),
)

it.effect("a write waiting for renewal cannot use a stale response after a reset", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const subject = yield* controlled(yield* accessAt(url, { issuedAt: 0 }))
    const held = yield* connect(subject.hands)
    yield* TestClock.adjust(Duration.minutes(7))
    const gate = yield* subject.holdNextOpen
    const pending = yield* Effect.forkScoped(
      Effect.exit(held.client["files.write"]({ path: "stale", bytes: new Uint8Array() })),
    )
    yield* Deferred.await(gate.entered)
    yield* subject.hands.reset
    yield* Ref.set(subject.current, yield* accessAt(url, { generation: 2, issuedAt: yield* Clock.currentTimeMillis }))
    const current = yield* connect(subject.hands)
    yield* Deferred.succeed(gate.release, undefined)
    expect(Exit.isFailure(yield* Fiber.join(pending))).toBe(true)
    expect(yield* Effect.promise(() => Bun.file(join(workspace, "stale")).exists())).toBe(false)
    expect(yield* connect(subject.hands)).toBe(current)
  }),
)

it.effect("a changed address stops the pending call and the next call reaches the new device", () =>
  Effect.gen(function* () {
    const second = yield* machine({ machineId, workspace: elsewhere })
    const subject = yield* controlled(
      yield* accessAt(yield* TestHand.url, { issuedAt: yield* Clock.currentTimeMillis }),
    )
    expect(yield* where(subject.hands)).toBe(workspace)
    yield* TestClock.adjust(Duration.minutes(7))
    yield* Ref.set(
      subject.current,
      yield* accessAt(second, { root: elsewhere, issuedAt: yield* Clock.currentTimeMillis }),
    )
    expect((yield* Effect.flip(connect(subject.hands))).failure.code).toBe("noAnswer")
    expect(yield* where(subject.hands)).toBe(elsewhere)
  }),
)

it.effect("a new generation at the same address stops a pending write before it can reach the old device", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const initial = yield* accessAt(url, { issuedAt: 0 })
    const next = yield* accessAt(url, { generation: 2, issuedAt: 420_000 })
    const opens = yield* Ref.make(0)
    const hands = yield* handsWith(
      opening(() =>
        Effect.gen(function* () {
          const count = yield* Ref.getAndUpdate(opens, (value) => value + 1)
          if (count === 0) return initial
          if (count === 2) return yield* renDown
          return next
        }),
      ),
    )
    const held = yield* connect(hands)
    yield* TestClock.adjust(Duration.minutes(7))
    const write = held.client["files.write"]({ path: "replaced", bytes: new Uint8Array() })
    expect(HandConnections.failureOf(yield* Effect.flip(write))).toMatchObject({ code: "replaced", kind: "check" })
    expect(HandConnections.failureOf(yield* Effect.flip(write))?.code).toBe("replaced")
    expect(yield* Effect.promise(() => Bun.file(join(workspace, "replaced")).exists())).toBe(false)
    expect((yield* Effect.flip(connect(hands))).failure.code).toBe("renUnreachable")
    expect((yield* connect(hands)).generation).toBe(2)
  }),
)

const reporting = (hello: Partial<Pick<HandApi.Hello, "protocol">>) =>
  Layer.effect(
    Executor.Service,
    Effect.map(Executor.Service, (executor) =>
      Executor.Service.of({
        ...executor,
        hello: {
          protocol: hello.protocol ?? executor.hello.protocol,
          version: executor.hello.version,
          environmentId: executor.hello.environmentId,
          os: executor.hello.os,
          arch: executor.hello.arch,
        },
      }),
    ),
  ).pipe(Layer.provide(Executor.layer))

it.live("accepts legacy hello fields but refuses both older and newer incompatible protocols", () =>
  Effect.gen(function* () {
    const environmentsFor = Effect.fnUntraced(function* (hello: Partial<Pick<HandApi.Hello, "protocol">>) {
      const url = yield* machine({ machineId, workspace, executor: reporting(hello) })
      return yield* handsWith(TestAccess.fixed(new Map([[sessionId, yield* accessAt(url)]])))
    })
    expect(yield* where(yield* environmentsFor({}))).toBe(workspace)
    yield* Effect.forEach([HandApi.protocol - 1, HandApi.protocol + 1], (protocol) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(connect(yield* environmentsFor({ protocol })))
        expect(HandConnections.failureOf(error)).toMatchObject({ kind: "final", code: "incompatible" })
        expect(error.message).toContain("This device and Ren use incompatible versions. Do not retry.")
      }),
    )
  }),
)

it.live("gets a new access once when the executor refuses one the brain still thinks is valid, and does not loop", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const opens = yield* Ref.make(0)
    const refusedToken = (yield* TestHand.access({
      url,
      machineId: Machine.ID.create(),
      brain,
      directory: folder(),
    })).token
    const hands = yield* handsWith(
      opening(() =>
        Effect.gen(function* () {
          const access = yield* accessAt(url)
          const count = yield* Ref.getAndUpdate(opens, (value) => value + 1)
          return count === 1 ? access : { ...access, token: refusedToken }
        }),
      ),
    )
    const connection = yield* Effect.scoped(connect(hands))
    expect(connection.hello.machineId).toBe(machineId)
    expect(yield* Ref.get(opens)).toBe(2)
    const always = yield* Ref.make(0)
    const refusing = yield* handsWith(
      opening(() =>
        Ref.update(always, (count) => count + 1).pipe(
          Effect.andThen(accessAt(url)),
          Effect.map((access) => ({ ...access, token: refusedToken })),
        ),
      ),
    )
    const refused = yield* Effect.scoped(connect(refusing)).pipe(Effect.flip)
    expect([refused.failure.code, yield* Ref.get(always)]).toEqual(["tokenRefused", 2])
  }),
)

it.live("many first connects of one session share one lookup, one hello and one folder", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>()
    const subject = yield* build({ failures: 0, gate })
    const [connections] = yield* Effect.all(
      [
        Effect.all(
          Array.from({ length: 20 }, () => connect(subject.hands)),
          { concurrency: "unbounded" },
        ),
        Deferred.succeed(gate, undefined),
      ],
      { concurrency: "unbounded" },
    )
    expect(new Set(connections).size).toBe(1)
    expect(yield* Ref.get(subject.opens)).toBe(1)
    expect(yield* Ref.get(subject.requests)).toBe(2)
  }),
)

it.live("a reset closes every connection: the next call of a session asks Ren for its access again", () =>
  Effect.gen(function* () {
    const subject = yield* build({ failures: 0 })
    yield* Effect.scoped(connect(subject.hands))
    yield* Effect.scoped(connect(subject.hands))
    const kept = yield* Ref.get(subject.opens)
    yield* subject.hands.reset
    yield* Effect.scoped(connect(subject.hands))
    expect([kept, yield* Ref.get(subject.opens)]).toEqual([1, 2])
  }),
)

it.live("a session that has no access or a dead sandbox leaves the connection of another session", () =>
  Effect.gen(function* () {
    const relay = yield* Relay.make(Relay.portOf(yield* TestHand.url))
    const dead = Session.ID.create()
    const missing = Session.ID.create()
    const accesses = new Map([
      [
        sessionId,
        yield* TestHand.access({
          url: yield* TestHand.url,
          machineId,
          brain,
          directory: folder(),
        }),
      ],
      [
        dead,
        yield* TestHand.access({
          url: relay.url,
          machineId,
          brain: Brain.ofSession(dead),
          directory: join(workspace, dead),
        }),
      ],
    ])
    const asked = yield* Ref.make<ReadonlyArray<Session.ID>>([])
    const hands = yield* handsWith(
      opening((id) =>
        Ref.update(asked, (all) => [...all, id]).pipe(
          Effect.andThen(() => {
            const access = accesses.get(id)
            return access ? Effect.succeed(access) : Effect.fail(noAccess)
          }),
        ),
      ),
    )
    const kept = yield* connect(hands)
    const doomed = yield* hands.connect(dead)
    expect((yield* hands.connect(missing).pipe(Effect.flip)).failure.code).toBe("noHand")
    yield* relay.refuse(true)
    yield* relay.cut
    expect(
      HandClient.isNoAnswer(yield* doomed.client["files.stat"]({ path: join(workspace, dead) }).pipe(Effect.flip)),
    ).toBe(true)
    expect((yield* hands.connect(dead).pipe(Effect.flip)).failure.code).toBe("noAnswer")
    expect(yield* connect(hands)).toBe(kept)
    expect((yield* kept.client["executor.hello"]()).machineId).toBe(machineId)
    expect((yield* Ref.get(asked)).filter((id) => id === sessionId)).toHaveLength(1)
  }),
)

it.effect("a connection outlives its token and still reaches the processes it started", () =>
  Effect.gen(function* () {
    const sandbox = yield* Probe.make()
    const url = yield* Probe.start({ machineId, workspace, executor: sandbox.layer })
    const opens = yield* Ref.make(0)
    const link = yield* Probe.link
    const hands = yield* handsWith(
      opening(() =>
        Ref.update(opens, (count) => count + 1).pipe(
          Effect.andThen(Clock.currentTimeMillis),
          Effect.flatMap((issuedAt) => accessAt(url, { issuedAt, lifetimeMs: 600_000 })),
        ),
      ),
      link.layer,
    )
    const connection = yield* hands.connect(sessionId)
    const handle = yield* HandSpawner.make(connection, (signal) => new Error(`Killed by ${signal}`)).spawn(
      ChildProcess.make("cat", []),
    )
    yield* Probe.advance(Duration.minutes(11), link)
    expect(yield* Ref.get(opens)).toBeGreaterThan(1)
    expect(yield* hands.connect(sessionId)).toBe(connection)
    yield* Stream.make(new TextEncoder().encode("still here")).pipe(Stream.run(handle.stdin))
    expect(yield* Stream.decodeText(handle.stdout).pipe(Stream.mkString)).toBe("still here")
    expect(Number(yield* handle.exitCode)).toBe(0)
  }),
)

it.live("a command sent to a sandbox that then stops answering is started once at most, and never sent again", () =>
  Effect.gen(function* () {
    const arrived = yield* Deferred.make<void>()
    const old = yield* Probe.make({
      afterSpawn: () => Deferred.succeed(arrived, undefined).pipe(Effect.andThen(Effect.never)),
    })
    const relay = yield* Relay.make(Relay.portOf(yield* Probe.start({ machineId, workspace, executor: old.layer })))
    const access = yield* accessAt(relay.url)
    const hands = yield* handsWith(opening(() => Effect.succeed(access)))
    const connection = yield* connect(hands)
    const spawn = connection.client["process.spawn"]({ command: "true", arguments: [] })
    const sent = yield* Effect.forkScoped(Effect.flip(spawn))
    yield* Deferred.await(arrived)
    yield* relay.refuse(true)
    yield* relay.cut
    const lost = yield* Fiber.join(sent)
    expect(HandClient.isNoAnswer(lost)).toBe(true)
    expect(HandConnections.failureOf(lost)?.message).toBe(
      "The device stopped answering. The command may have run. Check before you run it again.",
    )
    yield* relay.refuse(false)
    const next = yield* connect(hands)
    expect(next).not.toBe(connection)
    yield* next.client["executor.hello"]()
    expect(yield* Ref.get(old.spawns)).toBe(1)
    yield* relay.refuse(true)
    yield* relay.cut
    expect(
      HandClient.isNoAnswer(yield* next.client["process.spawn"]({ command: "true", arguments: [] }).pipe(Effect.flip)),
    ).toBe(true)
    yield* relay.refuse(false)
    yield* connect(hands).pipe(Effect.flatMap((again) => again.client["executor.hello"]()))
    expect(yield* Ref.get(old.spawns)).toBe(1)
  }),
)

it.effect("losing the answer after a file write warns the caller and never resends it", () =>
  Effect.gen(function* () {
    const written = yield* Deferred.make<void>()
    const writes = yield* Ref.make(0)
    const executor = Layer.effect(
      Executor.Service,
      Effect.map(Executor.Service, (local) =>
        Executor.Service.of({
          ...local,
          write: (path, bytes) =>
            local
              .write(path, bytes)
              .pipe(
                Effect.andThen(Ref.update(writes, (count) => count + 1)),
                Effect.andThen(Deferred.succeed(written, undefined)),
                Effect.andThen(Effect.never),
              ),
        }),
      ),
    ).pipe(Layer.provide(Executor.layer))
    const url = yield* machine({ machineId, workspace, executor })
    const access = yield* accessAt(url, { issuedAt: 0 })
    const hands = yield* handsWith(TestAccess.fixed(new Map([[sessionId, access]])))
    const hand = HandSession.make(hands, sessionId, (signal) => new Error(signal))
    const bytes = new TextEncoder().encode("once")
    const write = yield* Effect.forkScoped(Effect.flip(hand.files.write("written", bytes)))
    yield* Deferred.await(written)
    yield* TestClock.adjust(HandClient.answerWithin)
    expect(yield* Fiber.join(write)).toMatchObject({ code: "lostDuringCall", kind: "check" })
    expect((yield* hand.files.read("written")).bytes).toEqual(bytes)
    expect(yield* Ref.get(writes)).toBe(1)
  }),
)

it.live("a repeated expiry with matching clocks gets one renewal and a retry error", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const now = yield* Clock.currentTimeMillis
    const opens = yield* Ref.make(0)
    const ahead = yield* accessAt(url, { issuedAt: now - 20 * 60_000, lifetimeMs: 10 * 60_000 })
    const hands = yield* handsWith(
      opening(() =>
        Ref.update(opens, (count) => count + 1).pipe(
          Effect.as({ ...ahead, expiresAt: DateTime.makeUnsafe(now + 10 * 60_000) }),
        ),
      ),
    )
    const error = yield* Effect.scoped(connect(hands)).pipe(Effect.flip)
    expect([error.failure.code, yield* Ref.get(opens)]).toEqual(["tokenRefused", 2])
    expect(error.message).not.toContain(Redacted.value(ahead.token))
  }),
)

it.effect("an expired token exposes a wrong device clock only beyond a minute of skew", () =>
  Effect.gen(function* () {
    const clock = yield* TestClock.make()
    const url = yield* machine({ machineId, workspace }).pipe(Effect.provideService(Clock.Clock, clock))
    const access = yield* accessAt(url, { issuedAt: 0, lifetimeMs: 60_000 })
    const opens = yield* Ref.make(0)
    const hands = yield* handsWith(opening(() => Ref.update(opens, (count) => count + 1).pipe(Effect.as(access))))
    yield* clock.setTime(60_000)
    expect((yield* Effect.flip(connect(hands))).failure.code).toBe("tokenRefused")
    expect(yield* Ref.get(opens)).toBe(2)
    yield* clock.setTime(60_001)
    const error = yield* Effect.flip(connect(hands))
    expect(HandConnections.failureOf(error)).toMatchObject({ kind: "final", code: "clockWrong" })
    expect(error.message).toContain("The device clock is wrong")
    expect(yield* Ref.get(opens)).toBe(3)
  }),
)

const skewed = Effect.fnUntraced(function* (url: string, issuedAt: number) {
  const access = yield* accessAt(url, { issuedAt, lifetimeMs: 60_000 })
  return { ...access, expiresAt: DateTime.makeUnsafe(issuedAt + 900_000) }
})

it.effect("a refused token followed by Ren going down does not resend a spawn with the refused token", () =>
  Effect.gen(function* () {
    const probe = yield* Probe.make()
    const url = yield* Probe.start({ machineId, workspace, executor: probe.layer })
    const link = yield* Probe.link
    const access = yield* skewed(url, 0)
    const down = yield* Ref.make(false)
    const hands = yield* handsWith(
      opening(() =>
        Effect.gen(function* () {
          if (yield* Ref.get(down)) return yield* renDown
          const now = yield* Clock.currentTimeMillis
          return now === 0 ? access : yield* accessAt(url, { issuedAt: now })
        }),
      ),
      link.layer,
    )
    const held = yield* connect(hands)
    yield* TestClock.adjust(Duration.seconds(61))
    yield* Ref.set(down, true)
    const error = yield* Effect.flip(held.client["process.spawn"]({ command: "true", arguments: [] }))
    expect(HandConnections.failureOf(error)?.code).toBe("renUnreachable")
    expect((yield* Ref.get(link.requests)).filter((request) => request.rpc === "process.spawn")).toHaveLength(1)
    expect(yield* Ref.get(probe.spawns)).toBe(0)
    yield* Ref.set(down, false)
    const next = yield* connect(hands)
    yield* next.client["process.spawn"]({ command: "true", arguments: [] })
    expect(yield* Ref.get(probe.spawns)).toBe(1)
  }),
)

it.effect("10 calls that the executor refuses at the same time cause one renewal, and all succeed after it", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const opens = yield* Ref.make(0)
    const hands = yield* handsWith(
      opening(() =>
        Ref.getAndUpdate(opens, (count) => count + 1).pipe(
          Effect.flatMap((count) =>
            Clock.currentTimeMillis.pipe(
              Effect.flatMap((issuedAt) => (count === 0 ? skewed(url, issuedAt) : accessAt(url, { issuedAt }))),
            ),
          ),
        ),
      ),
    )
    const connection = yield* connect(hands)
    yield* TestClock.adjust(Duration.seconds(61))
    const hellos = yield* Effect.all(
      Array.from({ length: 10 }, () => connection.client["executor.hello"]()),
      { concurrency: "unbounded" },
    )
    expect(hellos.map((hello) => hello.machineId)).toEqual(Array.from({ length: 10 }, () => machineId))
    expect(yield* Ref.get(opens)).toBe(2)
  }),
)

it.effect("a refresh that ends after a failed call closed the connection leaves the new connection alone", () =>
  Effect.gen(function* () {
    const arrived = yield* Deferred.make<void>()
    const old = yield* Probe.make({
      afterSpawn: () => Deferred.succeed(arrived, undefined).pipe(Effect.andThen(Effect.never)),
    })
    const relay = yield* Relay.make(Relay.portOf(yield* Probe.start({ machineId, workspace, executor: old.layer })))
    const next = yield* machine({ machineId, workspace: elsewhere })
    const subject = yield* controlled(
      yield* accessAt(relay.url, { issuedAt: yield* Clock.currentTimeMillis, lifetimeMs: 900_000 }),
    )
    const stale = yield* connect(subject.hands)
    yield* TestClock.adjust(Duration.seconds(599))
    const failing = yield* stale.client["process.spawn"]({ command: "true", arguments: [] }).pipe(
      Effect.flip,
      Effect.forkScoped,
    )
    yield* Deferred.await(arrived)
    const gate = yield* subject.holdNextOpen
    yield* TestClock.adjust(Duration.seconds(2))
    const refresh = yield* stale.client["executor.hello"]().pipe(Effect.exit, Effect.forkScoped)
    yield* Deferred.await(gate.entered)
    yield* relay.refuse(true)
    yield* relay.cut
    expect(HandClient.isNoAnswer(yield* Fiber.join(failing))).toBe(true)
    yield* Ref.set(
      subject.current,
      yield* accessAt(next, { root: elsewhere, generation: 2, issuedAt: yield* Clock.currentTimeMillis }),
    )
    const fresh = yield* connect(subject.hands)
    expect(fresh).not.toBe(stale)
    yield* Deferred.succeed(gate.release, undefined)
    yield* Fiber.join(refresh)
    expect(yield* connect(subject.hands)).toBe(fresh)
    expect(yield* which(fresh)).toBe(elsewhere)
  }),
)

it.effect("a renewed access that no longer allows keys replaces the connection, also at the same address", () =>
  Effect.gen(function* () {
    const access = yield* accessAt(yield* TestHand.url, {
      issuedAt: yield* Clock.currentTimeMillis,
      lifetimeMs: 900_000,
    })
    const subject = yield* controlled(access)
    const before = yield* connect(subject.hands)
    yield* Ref.set(subject.current, { ...access, canGetKeys: false })
    yield* TestClock.adjust(Duration.minutes(11))
    expect((yield* before.client["executor.hello"]().pipe(Effect.flip)).message).toContain(
      "The device connection changed.",
    )
    const after = yield* connect(subject.hands)
    expect([before.canGetKeys, after.canGetKeys]).toEqual([true, false])
  }),
)

it.effect("a call at the second a token expires works with a new token, with no refused request", () =>
  Effect.gen(function* () {
    const url = yield* TestHand.url
    const link = yield* Probe.link
    const opens = yield* Ref.make(0)
    const hands = yield* handsWith(
      opening(() =>
        Ref.update(opens, (count) => count + 1).pipe(
          Effect.andThen(Clock.currentTimeMillis),
          Effect.flatMap((issuedAt) => accessAt(url, { issuedAt, lifetimeMs: 600_000 })),
        ),
      ),
      link.layer,
    )
    const connection = yield* connect(hands)
    yield* TestClock.adjust(Duration.minutes(10))
    yield* connection.client["executor.hello"]()
    expect(yield* Ref.get(opens)).toBe(2)
    expect((yield* Ref.get(link.requests)).filter((request) => request.rpc === "executor.hello")).toHaveLength(2)
    expect(yield* connect(hands)).toBe(connection)
  }),
)
