import { afterAll, expect, test } from "bun:test"
import { EnvironmentFiles } from "@opencode/core/environment/files"
import { HandAccess } from "../src/hand/access.js"
import { HandConnections } from "../src/hand/connections.js"
import { Probe } from "./lib/probe.js"
import { TestHand, Relay, testEffect } from "@ren/executor/testing"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { Signature } from "@ren/schema/signature"
import { Context, DateTime, Duration, Effect, Fiber, Layer, Option, Redacted, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { Brain } from "../src/brain.js"
import { Env } from "../src/env.js"
import { Fence } from "../src/fence.js"
import { RenWorkspaceDriver } from "../src/harness/opencode/workspace-driver.js"
import { RenClient } from "../src/ren-client.js"
import { CurrentToken } from "../src/current-token.js"
import { RenAddress } from "../src/ren-address.js"
import { ModelStore } from "../src/model-store.js"
import { ModelsTest } from "./lib/models.js"
import { FakeRen } from "./lib/ren.js"
import { Shared } from "./lib/shared.js"
import { TestToken } from "./lib/token.js"

const ren = FakeRen.start()
afterAll(() => ren.stop())

const it = testEffect(Layer.empty)

const machineId = Machine.ID.create()

const accessFor = (sessionId: Session.ID) =>
  TestHand.access({
    url: "http://127.0.0.1:9",
    machineId,
    brain: TestToken.brain,
    directory: `/workspace/${sessionId}`,
    lifetimeMs: 900_000,
  })

const build = Effect.fnUntraced(function* (url: string = ren.url, stored = new Map<string, string>()) {
  const sessionId = Session.ID.create()
  const brainId = Brain.ID.create()
  const vars = Schema.decodeUnknownSync(Env.Vars)({ ...Shared.vars(Shared.stub().url), REN_URL: url })
  const context = yield* Layer.build(
    RenClient.layer.pipe(
      Layer.provideMerge(CurrentToken.layer(url)),
      Layer.provideMerge(Fence.layer),
      Layer.provideMerge(RenAddress.layer(url)),
      Layer.provide(FetchHttpClient.layer),
      Layer.provideMerge(ModelsTest.storage(stored)),
      Layer.provideMerge(
        Layer.succeed(
          Brain.Info,
          Brain.Info.of({
            brainId,
            generation: 1,
            version: "test",
            vars,
            alarm: { getAlarm: () => Promise.resolve(null), setAlarm: () => Promise.resolve() },
          }),
        ),
      ),
    ),
  )
  const store = Context.get(context, ModelStore.Service)
  return {
    sessionId,
    brainId,
    store,
    brainToken: Context.get(context, CurrentToken.Service),
    fence: Context.get(context, Fence.Service),
    access: Context.get(context, HandAccess.Service),
    configure: (brainToken: string) => store.write(Shared.access(undefined, Shared.stub().url), brainToken),
  }
})

it.live("asks Ren once for the session of its brain token and gives the access Ren names", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    const access = yield* accessFor(subject.sessionId)
    ren.answer(subject.sessionId, () => ({ type: "access", access }))
    const brainToken = yield* Effect.promise(() => FakeRen.brainToken(subject.brainId))
    yield* subject.configure(brainToken)
    const opened = yield* subject.access.open(subject.sessionId, { unreachable: false })
    expect([opened.directory, opened.url.href, opened.generation, DateTime.toEpochMillis(opened.expiresAt)]).toEqual([
      access.directory,
      access.url.href,
      access.generation,
      DateTime.toEpochMillis(access.expiresAt),
    ])
    expect(ren.calls.filter((call) => call.brainId === subject.brainId)).toEqual([
      {
        endpoint: "hands.access",
        brainId: subject.brainId,
        sessionId: subject.sessionId,
        brainToken,
        status: 200,
      },
    ])
  }),
)

it.live("a reverted server gets the old access and release only after an untagged 404", () =>
  Effect.gen(function* () {
    const legacy = yield* Effect.acquireRelease(
      Effect.sync(() => FakeRen.start({ legacyHands: true })),
      (old) => Effect.promise(() => old.stop()),
    )
    const subject = yield* build(legacy.url)
    const access = yield* accessFor(subject.sessionId)
    legacy.answer(subject.sessionId, () => ({ type: "access", access }))
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    expect((yield* subject.access.open(subject.sessionId, { unreachable: true })).generation).toBe(1)
    yield* subject.access.renew(subject.sessionId)
    const root = `/host/sessions/${subject.sessionId}`
    expect(legacy.handRequests).toEqual([
      `${root}/hand/access?unreachable=true`,
      `${root}/environment/access?unreachable=true`,
      `${root}/hand/renew`,
      `${root}/environment/release`,
    ])
    legacy.answer(subject.sessionId, () => ({ type: "not_found" }))
    expect((yield* Effect.flip(subject.access.open(subject.sessionId, { unreachable: false }))).code).toBe("noHand")
    legacy.answer(subject.sessionId, () => ({ type: "unavailable", message: "environment env_private" }))
    const failure = yield* Effect.flip(subject.access.open(subject.sessionId, { unreachable: false }))
    expect(failure.code).toBe("startFailed")
    expect(failure.message).not.toContain("env_private")
  }),
)

it.live("uses the brain token that a later model configuration stored", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    ren.answer(subject.sessionId, () => ({ type: "not_found" }))
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    yield* subject.access.open(subject.sessionId, { unreachable: false }).pipe(Effect.ignore)
    const newer = yield* Effect.promise(() => FakeRen.brainToken(subject.brainId, 7200))
    yield* subject.configure(newer)
    yield* subject.access.open(subject.sessionId, { unreachable: false }).pipe(Effect.ignore)
    expect(ren.calls.findLast((call) => call.brainId === subject.brainId)?.brainToken).toBe(newer)
  }),
)

test.each<[string, number | undefined, boolean]>([
  ["without a brain token", undefined, false],
  ["after the models are removed", 7200, true],
  ["with an expired brain token", -60, false],
])("%s the access fails at once without asking Ren, and a new configuration repairs it", (_name, lifetime, removed) =>
  Effect.gen(function* () {
    const subject = yield* build()
    const access = yield* accessFor(subject.sessionId)
    ren.answer(subject.sessionId, () => ({ type: "access", access }))
    if (lifetime !== undefined)
      yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId, lifetime)))
    if (removed) yield* subject.store.remove
    expect(yield* subject.brainToken.isValid).toBe(false)
    const error = yield* subject.access.open(subject.sessionId, { unreachable: false }).pipe(Effect.flip)
    expect(error.code).toBe("noToken")
    expect(ren.calls.filter((call) => call.brainId === subject.brainId)).toEqual([])
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    expect([
      yield* subject.brainToken.isValid,
      (yield* subject.access.open(subject.sessionId, { unreachable: false })).url.href,
    ]).toEqual([true, access.url.href])
  }).pipe(Effect.scoped, Effect.runPromise),
)

it.live("a refused brain token is dropped and reported separately from an outage", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    ren.refuseHosts(true)
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    const error = yield* subject.access
      .open(subject.sessionId, { unreachable: false })
      .pipe(Effect.flip, Effect.ensuring(Effect.sync(() => ren.refuseHosts(false))))
    expect(error.code).toBe("noToken")
    expect(yield* subject.store.readBrainToken).toEqual(Option.none())
  }),
)

it.live("a renewal that Ren refuses for one chat keeps the token that the brain's other chats use", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    const token = yield* Effect.promise(() => FakeRen.brainToken(subject.brainId))
    yield* subject.configure(token)
    ren.refuseHosts(true)
    const error = yield* subject.access
      .renew(subject.sessionId)
      .pipe(Effect.flip, Effect.ensuring(Effect.sync(() => ren.refuseHosts(false))))
    expect(error.code).toBe("noToken")
    expect(yield* subject.store.readBrainToken).toEqual(Option.some(token))
  }),
)

for (const server of ["current", "legacy"] as const)
  it.live(
    `a renewal that a busy ${server} server answers with an empty 503 is asked once and keeps the brain's token`,
    () =>
      Effect.gen(function* () {
        const busy = yield* Effect.acquireRelease(
          Effect.sync(() => FakeRen.start({ legacyHands: server === "legacy" })),
          (started) => Effect.promise(() => started.stop()),
        )
        const subject = yield* build(busy.url)
        const token = yield* Effect.promise(() => FakeRen.brainToken(subject.brainId))
        yield* subject.configure(token)
        busy.refuseRenewals(true)
        const error = yield* Effect.flip(subject.access.renew(subject.sessionId))
        expect([error.code, error.kind]).toEqual(["startFailed", "retry"])
        const root = `/host/sessions/${subject.sessionId}`
        expect(busy.handRequests).toEqual([
          `${root}/hand/renew`,
          ...(server === "legacy" ? [`${root}/environment/release`] : []),
        ])
        expect(yield* subject.store.readBrainToken).toEqual(Option.some(token))
        busy.refuseRenewals(false)
        yield* subject.access.renew(subject.sessionId)
      }),
  )

it.live("a 401 during access or renewal discards only the refused token and a new token restores access", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    const access = yield* accessFor(subject.sessionId)
    ren.answer(subject.sessionId, () => ({ type: "access", access }))
    const signer = yield* Signature.generate("unknown")
    const unknown = yield* Effect.promise(() => FakeRen.brainToken(subject.brainId, 7200, { key: signer.privateKey }))
    yield* subject.configure(unknown)
    expect((yield* Effect.flip(subject.access.open(subject.sessionId, { unreachable: false }))).code).toBe("noToken")
    expect(yield* subject.store.readBrainToken).toEqual(Option.none())
    yield* subject.configure(unknown)
    expect((yield* Effect.flip(subject.access.renew(subject.sessionId))).code).toBe("noToken")
    expect(yield* subject.store.readBrainToken).toEqual(Option.none())
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    expect((yield* subject.access.open(subject.sessionId, { unreachable: false })).generation).toBe(1)
    yield* subject.access.renew(subject.sessionId)
    expect(ren.calls.findLast((call) => call.sessionId === subject.sessionId)?.endpoint).toBe("hands.renew")
  }),
)

it.live("a retired generation fences the brain on both access and renewal without a legacy request", () =>
  Effect.forEach(["access", "renew"] as const, (operation) =>
    Effect.gen(function* () {
      const subject = yield* build()
      yield* subject.configure(
        yield* Effect.promise(() => FakeRen.brainToken(subject.brainId, 7200, { generation: 2 })),
      )
      const error =
        operation === "access"
          ? yield* Effect.flip(subject.access.open(subject.sessionId, { unreachable: false }))
          : yield* Effect.flip(subject.access.renew(subject.sessionId))
      expect(error.code).toBe("noToken")
      expect(yield* subject.fence.isRetired).toBe(true)
      expect(ren.handRequests.filter((path) => path.includes(subject.sessionId))).toEqual([
        `/host/sessions/${subject.sessionId}/hand/${operation}`,
      ])
    }),
  ),
)

it.live("a tagged missing device never falls back and a failed start carries the reason and retry time", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    ren.answer(subject.sessionId, () => ({ type: "not_found" }))
    expect((yield* subject.access.open(subject.sessionId, { unreachable: false }).pipe(Effect.flip)).code).toBe(
      "noHand",
    )
    expect(ren.handRequests.filter((path) => path.includes(subject.sessionId))).toEqual([
      `/host/sessions/${subject.sessionId}/hand/access`,
    ])
    const retryAt = DateTime.makeUnsafe(90_000)
    ren.answer(subject.sessionId, () => ({ type: "unavailable", message: "The device could not start.", retryAt }))
    const full = yield* subject.access.open(subject.sessionId, { unreachable: false }).pipe(Effect.flip)
    expect(full.code).toBe("startFailed")
    expect(full.message).toBe(
      "The device could not start. The command did not run. Try again at 1970-01-01T00:01:30.000Z.",
    )
    ren.answer(subject.sessionId, () => ({ type: "unavailable", reason: "capacity", message: "No capacity.", retryAt }))
    const capacity = yield* Effect.flip(subject.access.open(subject.sessionId, { unreachable: false }))
    expect([capacity.code, capacity.retryAt]).toEqual(["noCapacity", retryAt])
    ren.answer(subject.sessionId, () => ({ type: "not_found", reason: "typeRemoved" }))
    const missing = yield* Effect.flip(subject.access.open(subject.sessionId, { unreachable: false }))
    expect([missing.code, missing.kind]).toEqual(["deviceTypeRemoved", "final"])
  }),
)

it.live("a refused connection to Ren fails at once and is not NotFound", () =>
  Effect.gen(function* () {
    const relay = yield* Relay.make(Relay.portOf(ren.url))
    yield* relay.refuse(true)
    const subject = yield* build(relay.url)
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    expect((yield* subject.access.open(subject.sessionId, { unreachable: false }).pipe(Effect.flip)).code).toBe(
      "renUnreachable",
    )
  }),
)

it.live("offline, removed and moving devices stop access without polling or using the old route", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    const open = Effect.flip(subject.access.open(subject.sessionId, { unreachable: false }))
    ren.answer(subject.sessionId, () => ({ type: "offline", name: "Laptop", since: DateTime.makeUnsafe(0) }))
    const offline = yield* open
    expect(offline.code).toBe("offline")
    expect(offline.message).toContain("Laptop offline since 1970-01-01T00:00:00.000Z.")
    ren.answer(subject.sessionId, () => ({ type: "moving" }))
    expect((yield* open).code).toBe("moving")
    ren.answer(subject.sessionId, () => ({ type: "not_found", reason: "deviceRemoved", name: "Laptop" }))
    expect((yield* open).message).toContain("Laptop was removed from Ren.")
    ren.answer(subject.sessionId, () => ({ type: "not_found", reason: "spaceRemoved", name: "Laptop" }))
    expect((yield* open).message).toContain("This space can no longer use Laptop.")
    ren.answer(subject.sessionId, () => ({ type: "not_found", reason: "deviceRemoved" }))
    expect((yield* open).message).toContain("This device was removed from Ren.")
    expect(ren.handRequests.filter((path) => path.includes(subject.sessionId))).toHaveLength(5)
  }),
)

for (const server of ["current", "legacy"] as const)
  it.effect(`while the ${server} server reports startup, access polls until the device wakes`, () =>
    Effect.gen(function* () {
      const serving =
        server === "current"
          ? ren
          : yield* Effect.acquireRelease(
              Effect.sync(() => FakeRen.start({ legacyHands: true })),
              (old) => Effect.promise(() => old.stop()),
            )
      const subject = yield* build(serving.url)
      const access = yield* accessFor(subject.sessionId)
      const answers = [{ type: "starting" } as const, { type: "starting" } as const]
      serving.answer(subject.sessionId, () => answers.shift() ?? { type: "access", access })
      yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
      const opening = yield* subject.access.open(subject.sessionId, { unreachable: false }).pipe(Effect.forkScoped)
      yield* Probe.advanceUntil(
        Effect.sync(() => opening.pollUnsafe() !== undefined),
        Duration.seconds(30),
      )
      expect((yield* Fiber.join(opening)).url.href).toBe(access.url.href)
      expect(serving.accessCalls(subject.sessionId)).toBe(3)
    }),
  )

it.effect("a failed start ends polling as soon as Ren reports it", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    const retryAt = DateTime.makeUnsafe(120_000)
    ren.answer(subject.sessionId, () =>
      ren.accessCalls(subject.sessionId) === 0
        ? { type: "starting" }
        : { type: "unavailable", message: "The device failed to start.", retryAt },
    )
    const opening = yield* subject.access
      .open(subject.sessionId, { unreachable: false })
      .pipe(Effect.flip, Effect.forkScoped)
    yield* Probe.advanceUntil(
      Effect.sync(() => opening.pollUnsafe() !== undefined),
      Duration.seconds(30),
    )
    expect(yield* Fiber.join(opening)).toMatchObject({ code: "startFailed", retryAt })
    expect(ren.accessCalls(subject.sessionId)).toBe(2)
  }),
)

it.effect("a device still waking during token refresh returns the startup error before the renewal deadline", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    ren.answer(subject.sessionId, () => ({ type: "starting" }))
    const opening = yield* subject.access
      .open(subject.sessionId, { unreachable: false, refresh: true })
      .pipe(Effect.flip, Effect.forkScoped)
    yield* Probe.advanceUntil(
      Effect.sync(() => opening.pollUnsafe() !== undefined),
      CurrentToken.renAnswersWithin,
    )
    expect((yield* Fiber.join(opening)).code).toBe("stillStarting")
    expect(ren.accessCalls(subject.sessionId)).toBe(1)
  }),
)

it.live("a connection lost on the way is asked again once at once, not a Ren that does not answer", () =>
  Effect.gen(function* () {
    const relay = yield* Relay.make(Relay.portOf(ren.url))
    const subject = yield* build(relay.url)
    const access = yield* accessFor(subject.sessionId)
    const answers: Array<() => FakeRen.Answer> = [
      () => {
        Effect.runSync(relay.cut)
        return { type: "hold" }
      },
    ]
    ren.answer(subject.sessionId, () => (answers.shift() ?? (() => ({ type: "access", access }) as const))())
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    const opened = yield* subject.access.open(subject.sessionId, { unreachable: false })
    expect([opened.url.href, ren.accessCalls(subject.sessionId)]).toEqual([access.url.href, 2])
  }),
)

it.effect("a connection lost after Ren said the hand is starting is asked again, not a Ren that does not answer", () =>
  Effect.gen(function* () {
    const relay = yield* Relay.make(Relay.portOf(ren.url))
    const subject = yield* build(relay.url)
    const access = yield* accessFor(subject.sessionId)
    const answers: Array<() => FakeRen.Answer> = [
      () => ({ type: "starting" }),
      () => {
        Effect.runSync(relay.cut)
        return { type: "hold" }
      },
    ]
    ren.answer(subject.sessionId, () => (answers.shift() ?? (() => ({ type: "access", access }) as const))())
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    const opening = yield* subject.access.open(subject.sessionId, { unreachable: false }).pipe(Effect.forkScoped)
    yield* Probe.advanceUntil(
      Effect.sync(() => opening.pollUnsafe() !== undefined),
      Duration.seconds(30),
    )
    expect((yield* Fiber.join(opening)).url.href).toBe(access.url.href)
    expect(ren.accessCalls(subject.sessionId)).toBe(3)
  }),
)

it.effect("a hand that is still starting after 3 minutes fails the access as unavailable", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    ren.answer(subject.sessionId, () => ({ type: "starting" }))
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    const opening = yield* subject.access
      .open(subject.sessionId, { unreachable: false })
      .pipe(Effect.flip, Effect.forkScoped)
    yield* Probe.advanceUntil(
      Effect.sync(() => opening.pollUnsafe() !== undefined),
      Duration.sum(RenClient.handStartsWithin, Duration.seconds(30)),
    )
    const error = yield* Fiber.join(opening)
    expect([error.code, error.retryAt]).toEqual(["stillStarting", DateTime.makeUnsafe(210_000)])
    expect(error.message).toContain("The device is still starting.")
  }),
)

it.live(
  "50 calls in the renewal window of the brain token make one host.refresh and all use the new token, which is stored",
  () =>
    Effect.gen(function* () {
      const subject = yield* build()
      const access = yield* accessFor(subject.sessionId)
      ren.answer(subject.sessionId, () => ({ type: "access", access }))
      const expiring = yield* Effect.promise(() => FakeRen.brainToken(subject.brainId, 120))
      yield* subject.configure(expiring)
      const opened = yield* Effect.forEach(
        Array.from({ length: 50 }),
        () => subject.access.open(subject.sessionId, { unreachable: false }),
        {
          concurrency: "unbounded",
        },
      )
      const calls = ren.calls.filter((call) => call.brainId === subject.brainId)
      expect(opened).toHaveLength(50)
      const refreshes = calls.filter((call) => call.endpoint === "token.refresh")
      expect(refreshes.map((call) => call.brainToken)).toEqual([expiring])
      expect(new Set(calls.map((call) => call.endpoint))).toEqual(new Set(["token.refresh", "hands.access"]))
      const used = new Set(calls.filter((call) => call.endpoint === "hands.access").map((call) => call.brainToken))
      expect([used.size, used.has(expiring)]).toEqual([1, false])
      expect(Option.getOrUndefined(yield* subject.store.readBrainToken)).toBe([...used][0])
    }),
)

it.live("a brain token configured while the brain token is being renewed wins, with no failure", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    const access = yield* accessFor(subject.sessionId)
    ren.answer(subject.sessionId, () => ({ type: "access", access }))
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId, 120)))
    const gate = Promise.withResolvers<void>()
    ren.holdRefresh(() => gate.promise)
    const opening = yield* subject.access.open(subject.sessionId, { unreachable: false }).pipe(Effect.forkScoped)
    yield* Effect.promise(() => ren.reached(subject.brainId))
    const newer = yield* Effect.promise(() => FakeRen.brainToken(subject.brainId, 7200))
    yield* subject.configure(newer)
    gate.resolve()
    yield* Fiber.join(opening).pipe(Effect.ensuring(Effect.sync(() => ren.holdRefresh(undefined))))
    expect(ren.calls.findLast((call) => call.endpoint === "hands.access")?.brainToken).toBe(newer)
    expect(yield* subject.store.readBrainToken).toEqual(Option.some(newer))
  }),
)

it.effect("20 file calls on a Ren that never answers all end in 10 seconds, on one Ren API call", () =>
  Effect.gen(function* () {
    const subject = yield* build()
    ren.answer(subject.sessionId, () => ({ type: "hold" }))
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId)))
    const hands = Context.get(
      yield* Layer.build(
        HandConnections.layer.pipe(
          Layer.provide(Layer.succeed(HandAccess.Service, subject.access)),
          Layer.provide(FetchHttpClient.layer),
        ),
      ),
      HandConnections.Service,
    )
    const driver = RenWorkspaceDriver.session(hands, subject.sessionId)
    const calls = yield* Effect.forEach(
      Array.from({ length: 20 }),
      () => driver.overrides.stat(`/workspace/${subject.sessionId}/a.ts`).pipe(Effect.flip),
      { concurrency: "unbounded" },
    ).pipe(Effect.forkScoped)
    yield* Effect.promise(() => ren.reached(subject.brainId))
    yield* TestClock.adjust(CurrentToken.renAnswersWithin)
    const errors = yield* Fiber.join(calls)
    expect(
      errors.filter(
        (error) => error instanceof EnvironmentFiles.Failed && String(error.cause).includes("Ren can't be reached."),
      ),
    ).toHaveLength(20)
    expect(ren.accessCalls(subject.sessionId)).toBe(1)
  }),
)

it.live("the brain's own storage holds only the models and the brain token, never a binding", () =>
  Effect.gen(function* () {
    const stored = new Map<string, string>()
    const subject = yield* build(ren.url, stored)
    const access = yield* accessFor(subject.sessionId)
    ren.answer(subject.sessionId, () => ({ type: "access", access }))
    yield* subject.configure(yield* Effect.promise(() => FakeRen.brainToken(subject.brainId, 120)))
    yield* subject.access.open(subject.sessionId, { unreachable: false })
    expect([...stored.keys()].toSorted()).toEqual(["ren:host-token", "ren:models"])
    expect([...stored.values()].filter((value) => value.includes(Redacted.value(access.token)))).toEqual([])
  }),
)
