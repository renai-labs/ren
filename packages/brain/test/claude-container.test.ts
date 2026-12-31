import { expect, setDefaultTimeout } from "bun:test"
import { testEffect } from "@ren/executor/testing"
import { Auth } from "@ren/schema/auth"
import type { Models } from "@ren/schema/models"
import { Deferred, Duration, Effect, Fiber, Layer, Option, Schedule, Struct } from "effect"
import type { ClaudeSessions } from "@opencode/core/plugin/provider/claude-agent/claude/sessions"
import { ClaudeContainer } from "../src/harness/opencode/claude-container.js"
import { ClaudeRequests } from "../src/durable-object/claude-requests.js"
import { ClaudeAgent } from "../src/harness/opencode/claude-agent.js"
import { ModelCatalog } from "../src/model-catalog.js"
import { ModelRefresh } from "../src/model-refresh.js"
import { ModelStore } from "../src/model-store.js"
import { ClaudeChat } from "./lib/claude-chat.js"
import { TestContainer } from "./lib/container.js"
import { Shared } from "./lib/shared.js"

setDefaultTimeout(30_000)

const it = testEffect(Layer.empty)

const stub = Shared.stub()

const ada = Auth.MemberID.create()

const endpoint = (key: string): Models.Endpoint => ({
  id: "anthropic",
  protocol: "anthropic-messages",
  baseUrl: stub.url,
  apiKey: Shared.apiKey(key),
  headers: { "x-own": `own-${key}` },
  models: [
    {
      id: "stub-claude",
      type: "chat",
      protocol: "anthropic-messages",
      runtime: "claude",
      limit: { context: 100_000, output: 4000 },
    },
  ],
})

// oxlint-disable-next-line ren/no-comments -- The brain's side of the model requests, with a key that a test can change.
const brainWith = (key: { current: string }) => {
  const services = Layer.mergeAll(
    Layer.mock(ModelCatalog.Service, {
      current: Effect.sync(() =>
        Option.some({
          endpoints: [endpoint(key.current), Struct.assign(endpoint("other"), { id: "http", models: [] })],
        }),
      ),
    }),
    Layer.mock(ModelStore.Service, {
      read: Effect.sync(() => Option.some({ endpoints: [endpoint(key.current)] })),
    }),
    Layer.succeed(ModelRefresh.Service, () => Effect.succeedNone),
  )
  return (request: Request) => Effect.runPromise(ClaudeRequests.forward(request).pipe(Effect.provide(services)))
}

const brain = "brn_01M5VZPQGNDCJ83K6SSKJMWH90"

const none = { fetch: () => Promise.resolve(new Response(null, { status: 500 })) }

const toStub: ClaudeContainer.Models = {
  fetch: (request) => fetch(new Request(`${stub.root}${new URL(request.url).pathname}`, request)),
}

const step = (chat: string | undefined, root: string): ClaudeSessions.Request => ({
  ...(chat && { sessionID: chat }),
  model: "stub-claude",
  connection: { REN_ROOT_CHAT: root },
  system: "",
  prompt: [],
  tools: [],
  emit: () => {},
})

// oxlint-disable-next-line ren/no-comments -- One step that leaves a process waiting, as `claude` does while its tool runs.
const waiting = (host: ClaudeAgent.Host) => (request: ClaudeSessions.Request) =>
  Effect.sync(() => {
    const process = host.io.spawn?.({
      command: "sleep",
      args: ["600"],
      env: { ...request.connection },
      signal: new AbortController().signal,
    })
    process?.stdout.resume()
  })

const until = (isDone: () => boolean) =>
  Effect.sync(isDone).pipe(Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("10 millis") }))

it.live("a Claude chat runs in the container, which never gets the key, and a renewed key needs no new process", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make({ program: true })
    const key = { current: "sk-first" }
    const claude = (yield* ClaudeContainer.make({
      container: container.machine,
      brain,
      generation: 1,
      models: { fetch: brainWith(key) },
    })).host
    const chat = yield* ClaudeChat.open({
      endpoints: [endpoint("sk-first")],
      endpointId: "anthropic",
      modelId: "stub-claude",
      ada,
      claude,
    })
    const script = stub.script({ reply: "the first answer" })
    yield* chat.send(script.marker)
    const first = yield* Effect.promise(() => script.called())
    yield* chat.idle
    key.current = "sk-second"
    const next = stub.script({ reply: "hello from the container" })
    yield* chat.send(next.marker)
    const second = yield* Effect.promise(() => next.called())
    yield* chat.idle
    expect([first.authorization, first.headers.get("x-own")]).toEqual(["Bearer sk-first", "own-sk-first"])
    expect(second.authorization).toBe("Bearer sk-second")
    const page = JSON.stringify(yield* chat.harness.chat.messages(chat.sessionId, {}))
    expect(page).toContain("the first answer")
    expect(page).toContain("hello from the container")
    const started = container.state.seen.filter((each) => each.env.REN_CHAT === chat.sessionId)
    expect(started).toHaveLength(1)
    expect(started[0]?.env.CLAUDE_CODE_OAUTH_TOKEN).toMatch(/^ren:/u)
    const inside = JSON.stringify(container.state.seen)
    for (const secret of ["sk-first", "sk-second", "BRAIN_PUBLIC_KEYS"]) expect(inside).not.toContain(secret)
    expect(container.state.labels).toEqual({ generation: "1", brain, memory_mib: "1024" })
    expect(container.state.starts).toBe(1)
  }),
)

it.live("a container that dies in the middle of an answer starts again, and the turn goes on by itself", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make({ program: true })
    const claude = (yield* ClaudeContainer.make({
      container: container.machine,
      brain,
      generation: 1,
      models: { fetch: brainWith({ current: "sk-first" }) },
    })).host
    const chat = yield* ClaudeChat.open({
      endpoints: [endpoint("sk-first")],
      endpointId: "anthropic",
      modelId: "stub-claude",
      ada,
      claude,
    })
    const script = stub.script({ hold: true, reply: "finished after the loss" })
    yield* chat.send(script.marker)
    yield* Effect.promise(() => script.called())
    yield* chat.harness.chat.messages(chat.sessionId, {}).pipe(
      Effect.repeat({
        until: (page) => JSON.stringify(page).includes('"finished '),
        schedule: Schedule.spaced("20 millis"),
      }),
    )
    container.crash()
    yield* Effect.promise(() => script.called(2))
    script.release()
    yield* chat.idle
    expect(JSON.stringify(yield* chat.harness.chat.messages(chat.sessionId, {}))).toContain("finished after the loss")
    expect(container.state.starts).toBe(2)
  }),
)

it.live("only the models of Claude can be asked, and only at their own endpoint", () =>
  Effect.gen(function* () {
    const ask = brainWith({ current: "sk-first" })
    const statuses = yield* Effect.forEach(
      [
        ["GET", "anthropic/v1/messages"],
        ["POST", "anthropic/v1/files"],
        ["POST", "http/v1/messages"],
        ["POST", "unknown/v1/messages"],
      ],
      ([method = "", path = ""]) =>
        Effect.promise(() => ask(new Request(`http://${ClaudeContainer.modelHost}/${path}`, { method }))),
    )
    expect(statuses.map((answer) => answer.status)).toEqual([403, 403, 403, 403])
  }),
)

// oxlint-disable-next-line ren/no-comments -- The container finds its left processes in /proc, which only Linux has.
for (const change of process.platform === "linux" ? (["generation", "image"] as const) : [])
  it.live(
    `a new life of the brain ends the old processes and keeps the container, but not one of an older ${change}`,
    () =>
      Effect.gen(function* () {
        const container = yield* TestContainer.make({ program: true })
        const life = (generation: number) =>
          ClaudeContainer.make({ container: container.machine, brain, generation, models: none })
        const first = (yield* life(1)).host
        yield* first.run(step("chat", "chat"), (request) =>
          Effect.sync(() => {
            first.io.spawn?.({
              command: "/usr/local/bin/claude",
              args: ["--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"],
              env: { ...first.io.env(), ...request.connection },
              signal: new AbortController().signal,
            })
          }),
        )
        yield* until(() => container.state.children.size === 1)
        yield* life(1)
        yield* until(() => container.state.children.size === 0)
        expect([container.state.starts, container.state.destroys]).toEqual([1, 0])
        if (change === "generation") yield* life(2)
        else {
          container.state.images = { claude: "claude@sha256:two" }
          yield* life(1)
        }
        yield* container.destroyed
        expect(container.state.running).toBe(false)
      }),
  )

it.live(
  "a container that an older Ren started without its brain or its size is replaced, so its cost has an owner",
  () =>
    Effect.gen(function* () {
      for (const labels of [{}, { brain }, { brain: "brn_01M5VZPQGNDCJ83K6SSKJMWH91", memory_mib: "1024" }]) {
        const container = yield* TestContainer.make()
        container.machine.start({
          image: container.state.images.claude,
          instance: ClaudeContainer.instance,
          enableInternet: false,
          entrypoint: [],
          labels: { generation: "1", ...labels },
        })
        const host = (yield* ClaudeContainer.make({ container: container.machine, brain, generation: 1, models: none }))
          .host
        yield* host.run(step("chat", "chat"), () => Effect.void)
        expect(container.state.labels).toEqual({ generation: "1", brain, memory_mib: "1024" })
      }
    }),
)

it.live("a container that does not start is tried again, and the step waits for it", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make()
    container.state.failStarts = 2
    const host = (yield* ClaudeContainer.make({
      container: container.machine,
      brain,
      generation: 1,
      models: none,
      limits: { startAgainAfter: Duration.millis(1) },
    })).host
    yield* host.run(step(undefined, "chat"), () => Effect.void)
    expect(container.state.starts).toBe(3)
    container.crash()
    container.state.failStarts = Number.POSITIVE_INFINITY
    const failed = yield* Effect.flip(host.run(step("chat", "chat"), () => Effect.void))
    expect(failed.message).toBe("The container for Claude did not start")
    expect(container.state.starts).toBe(13)
  }),
)

it.live("the container stops soon after its last process, not between two", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make()
    const host = (yield* ClaudeContainer.make({
      container: container.machine,
      brain,
      generation: 1,
      models: none,
      limits: { stopAfterEmpty: Duration.millis(20) },
    })).host
    yield* host.run(step("chat", "chat"), waiting(host))
    yield* host.run(step(undefined, "chat"), () => Effect.void)
    yield* Effect.sleep("100 millis")
    expect(container.state.destroys).toBe(0)
    for (const child of container.state.children) child.kill("SIGKILL")
    yield* container.destroyed
    expect(container.state.running).toBe(false)
  }),
)

it.live(
  "a subagent waits for a place, takes the one of a process that only waits, and the chat itself never waits",
  () =>
    Effect.gen(function* () {
      const container = yield* TestContainer.make()
      const host = (yield* ClaudeContainer.make({
        container: container.machine,
        brain,
        generation: 1,
        models: none,
        limits: { processes: 3 },
      })).host
      const gate = yield* Deferred.make<void>()
      const busy = yield* Effect.forEach(["one", "two"], (name) =>
        Effect.forkScoped(
          host.run(step(name, "chat"), (request) => Effect.andThen(waiting(host)(request), Deferred.await(gate))),
        ),
      )
      yield* until(() => container.state.children.size === 2)
      const third = yield* Effect.forkScoped(host.run(step("three", "chat"), waiting(host)))
      yield* host.run(step("chat", "chat"), waiting(host))
      yield* until(() => container.state.children.size === 3)
      expect(third.pollUnsafe()).toBeUndefined()
      yield* Deferred.succeed(gate, undefined)
      yield* Effect.forEach(busy, Fiber.join)
      yield* Fiber.join(third)
      yield* until(() => container.state.children.size === 3)
      expect(container.state.children.size).toBe(3)
    }),
)

for (const kind of ["reports no exit", "is gone"] as const)
  it.live(`a subagent gets the place of a process whose container ${kind}, and the container stops after it`, () =>
    Effect.gen(function* () {
      const container = yield* TestContainer.make()
      const host = (yield* ClaudeContainer.make({
        container: container.machine,
        brain,
        generation: 1,
        models: none,
        limits: { processes: 2, exitWithin: Duration.millis(50), stopAfterEmpty: Duration.millis(20) },
      })).host
      yield* host.run(step("one", "chat"), waiting(host))
      yield* until(() => container.state.children.size === 1)
      container.silence()
      if (kind === "is gone") container.crash()
      yield* host.run(step("two", "chat"), waiting(host)).pipe(Effect.timeout("5 seconds"))
      yield* until(() => container.state.children.size === 1)
      for (const child of container.state.children) child.kill("SIGKILL")
      yield* container.destroyed.pipe(Effect.timeout("5 seconds"))
      expect(container.state.running).toBe(false)
    }),
  )

it.live("a container of an older generation that cannot be destroyed is never used", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make()
    const life = (generation: number) =>
      ClaudeContainer.make({
        container: container.machine,
        brain,
        generation,
        models: none,
        limits: { startAgainAfter: Duration.millis(1), destroyWithin: Duration.millis(50) },
      })
    const old = (yield* life(1)).host
    yield* old.run(step("chat", "chat"), () => Effect.void)
    container.state.refusesDestroy = true
    const next = (yield* life(2)).host
    const steps = { count: 0 }
    const refused = yield* Effect.flip(next.run(step("chat", "chat"), () => Effect.sync(() => void steps.count++)))
    expect([refused.message, steps.count]).toEqual(["The container for Claude does not stop", 0])
    container.state.refusesDestroy = false
    yield* next.run(step("chat", "chat"), () => Effect.sync(() => void steps.count++))
    expect([container.state.labels.generation, steps.count]).toEqual(["2", 1])
  }),
)

it.live("an erase is confirmed only when no container of an older generation is left, and spares a newer one", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make()
    const erased = (nextGeneration: number) =>
      Effect.promise(() =>
        ClaudeContainer.end(container.machine, nextGeneration, Duration.millis(50)).then(
          () => true,
          () => false,
        ),
      )
    const life = (generation: number) =>
      ClaudeContainer.make({ container: container.machine, brain, generation, models: none })
    expect(yield* erased(2)).toBe(true)
    yield* (yield* life(1)).host.run(step("chat", "chat"), () => Effect.void)
    container.state.refusesDestroy = true
    expect(yield* erased(2)).toBe(false)
    container.state.refusesDestroy = false
    expect([yield* erased(2), container.state.running]).toEqual([true, false])
    yield* (yield* life(2)).host.run(step("chat", "chat"), () => Effect.void)
    expect([yield* erased(2), container.state.running]).toEqual([true, true])
  }),
)

it.live("the end of a brain does not wait for a container that hangs", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make()
    container.machine.destroy = () => new Promise(() => {})
    yield* Effect.promise(() => ClaudeContainer.destroy(container.machine, Duration.millis(20))).pipe(
      Effect.timeout("2 seconds"),
    )
  }),
)

it.live("a process that a frozen container does not start ends, so a stop never waits for it", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make()
    const host = (yield* ClaudeContainer.make({
      container: container.machine,
      brain,
      generation: 1,
      models: none,
      limits: { execWithin: Duration.millis(50) },
    })).host
    yield* host
      .run(step("chat", "chat"), (request) =>
        Effect.promise(() => {
          container.state.startsNoProcess = true
          const process = host.io.spawn?.({
            command: "sleep",
            args: ["600"],
            env: { ...request.connection },
            signal: new AbortController().signal,
          })
          return new Promise<void>((resolve) => process?.once("exit", () => resolve()))
        }),
      )
      .pipe(Effect.timeout("5 seconds"))
  }),
)

it.live("the chat can say that Claude does not start and when Ren tries again, and a retry does not wait", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make()
    container.state.failStarts = 1
    const claude = yield* ClaudeContainer.make({ container: container.machine, brain, generation: 1, models: none })
    expect(yield* claude.failure).toEqual(Option.none())
    const turn = yield* Effect.forkScoped(claude.host.run(step("chat", "chat"), () => Effect.void))
    const failure = yield* claude.failure.pipe(
      Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced("10 millis") }),
    )
    expect(Option.getOrThrow(failure).reason).toBe("The container for Claude did not start")
    yield* claude.retry
    const again = yield* Effect.flip(Fiber.join(turn)).pipe(Effect.timeout("2 seconds"))
    expect(again.message).toBe(ClaudeAgent.askedAgain)
    yield* claude.host.run(step("chat", "chat"), () => Effect.void)
    expect([container.state.starts, yield* claude.failure]).toEqual([2, Option.none()])
  }),
)

it.live("a turn that waits for Claude to start goes on with another model as soon as the chat has one", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make()
    container.state.failStarts = Number.POSITIVE_INFINITY
    const claude = yield* ClaudeContainer.make({ container: container.machine, brain, generation: 1, models: none })
    const chat = yield* ClaudeChat.open({
      endpoints: [endpoint("sk-first"), ...Shared.access(undefined, stub.url).endpoints],
      endpointId: "anthropic",
      modelId: "stub-claude",
      ada,
      claude: claude.host,
    })
    const script = stub.script({ reply: "answered by another model" })
    yield* chat.send(script.marker)
    // oxlint-disable-next-line ren/no-comments -- The step of the chat and the one for its title.
    yield* until(() => container.state.starts === 2)
    yield* chat.harness.setModel(chat.sessionId, Option.some({ endpointId: "stub", modelId: "stub-model" }))
    yield* claude.retry
    const call = yield* Effect.promise(() => script.called())
    yield* chat.idle
    expect(call.path).toBe("/v1/chat/completions")
    expect(JSON.stringify(yield* chat.harness.chat.messages(chat.sessionId, {}))).toContain("answered by another model")
  }),
)

it.live("a stop ends a frozen process, and the next turn gets a new one", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make({ program: true })
    const claude = yield* ClaudeContainer.make({
      container: container.machine,
      brain,
      generation: 1,
      models: toStub,
      limits: { interruptWithin: Duration.millis(200), exitWithin: Duration.millis(200) },
    })
    const chat = yield* ClaudeChat.open({
      endpoints: [endpoint("sk-first")],
      endpointId: "anthropic",
      modelId: "stub-claude",
      ada,
      claude: claude.host,
    })
    const frozen = stub.script({ hold: true })
    yield* Effect.addFinalizer(() => Effect.sync(frozen.release))
    yield* chat.send(frozen.marker)
    yield* Effect.promise(() => frozen.called())
    for (const child of container.state.children) child.kill("SIGSTOP")
    yield* chat.harness.chat.interrupt(chat.sessionId, { resume: false })
    frozen.set({ reply: "a new process answers" })
    yield* chat.send("go on")
    yield* chat.idle
    expect(JSON.stringify(yield* chat.harness.chat.messages(chat.sessionId, {}))).toContain("a new process answers")
  }),
)

it.live("a turn on its way to Claude when the chat got another model never reaches the old one", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make({ program: true })
    const claude = yield* ClaudeContainer.make({
      container: container.machine,
      brain,
      generation: 1,
      models: toStub,
    })
    const chosen = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const chat = yield* ClaudeChat.open({
      endpoints: [endpoint("sk-first"), ...Shared.access(undefined, stub.url).endpoints],
      endpointId: "anthropic",
      modelId: "stub-claude",
      ada,
      claude: {
        ...claude.host,
        // oxlint-disable-next-line ren/no-comments -- Only the step of the turn names its chat, the one for a title does not. OpenCode has chosen its model by now.
        run: (request, run) =>
          (request.sessionID
            ? Deferred.succeed(chosen, undefined).pipe(Effect.andThen(Deferred.await(release)))
            : Effect.void
          ).pipe(Effect.andThen(claude.host.run(request, run))),
      },
    })
    const script = stub.script({ reply: "answered by another model" })
    yield* chat.send(script.marker)
    yield* Deferred.await(chosen)
    yield* chat.harness.setModel(chat.sessionId, Option.some({ endpointId: "stub", modelId: "stub-model" }))
    yield* claude.retry
    yield* Deferred.succeed(release, undefined)
    yield* chat.idle
    expect(script.calls.map((call) => call.path)).toEqual(["/v1/chat/completions"])
  }),
)

it.live("a deployment without an image for Claude fails the turn at once", () =>
  Effect.gen(function* () {
    const container = yield* TestContainer.make()
    container.state.images = { claude: "" }
    const claude = yield* ClaudeContainer.make({ container: container.machine, brain, generation: 1, models: none })
    const failed = yield* Effect.flip(claude.host.run(step("chat", "chat"), () => Effect.void)).pipe(
      Effect.timeout("2 seconds"),
    )
    expect(failed.message).toBe("This Ren has no image for Claude, so its models can’t run here")
  }),
)
