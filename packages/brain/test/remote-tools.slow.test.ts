import { expect } from "bun:test"
import { SessionMessage } from "@opencode/client/effect"
import { SessionID } from "@opencode/schema/session-id"
import { Executor } from "@ren/executor/executor"
import { TestHand, testEffect } from "@ren/executor/testing"
import { Session } from "@ren/schema/session"
import { Deferred, Effect, Exit, Layer, Schedule, Scope } from "effect"
import { join } from "node:path"
import { OpenCodeServer } from "../src/harness/opencode/server.js"
import { FrozenMachine } from "./lib/frozen-machine.js"
import { Pid } from "./lib/pid.js"
import { RemoteHand } from "./lib/remote-hand.js"
import { Shared } from "./lib/shared.js"

const stub = Shared.stub()

const it = testEffect(RemoteHand.served)

const listing = Deferred.makeUnsafe<void>()

// oxlint-disable-next-line ren/no-comments -- A machine whose answer to a listing never comes, so the call is open when the machine freezes.
const listingForever = testEffect(
  RemoteHand.servedWith({
    executor: Layer.effect(
      Executor.Service,
      Effect.map(Executor.Service, (executor) =>
        Executor.Service.of({
          ...executor,
          list: () => Deferred.succeed(listing, undefined).pipe(Effect.andThen(Effect.never)),
        }),
      ),
    ).pipe(Layer.provide(Executor.layer)),
  }),
)

const stopped = Effect.fnUntraced(function* (opened: RemoteHand.Opened, sessionId: Session.ID) {
  const own = (yield* opened.harness.sessions).find((state) => String(state.id) === sessionId)
  if (!own) return yield* Effect.die(new Error("The chat is not in the brain"))
  const client = yield* OpenCodeServer.client(opened.harness.fetch)
  const startedAt = performance.now()
  yield* own.interrupt.pipe(
    Effect.andThen(client.experimental.session.wait({ sessionID: own.id }).pipe(Effect.timeout("40 seconds"))),
  )
  return performance.now() - startedAt
})

listingForever.live(
  "an interrupt on a frozen sandbox does not wait for a file call that was open, or for one that comes after it",
  () =>
    Effect.gen(function* () {
      const opened = yield* RemoteHand.open()
      const frozen = yield* FrozenMachine.make
      const session = yield* RemoteHand.begin(opened, frozen.url)
      const pidFile = join(RemoteHand.workspace, `${crypto.randomUUID()}.pid`)
      yield* session.send(stub.script(RemoteHand.shell(`echo $$ > ${pidFile}; exec sleep 90`)))
      const pid = yield* Pid.read(pidFile)
      yield* Deferred.await(listing)
      yield* frozen.freeze
      const took = yield* stopped(opened, session.sessionId).pipe(
        Effect.ensuring(Effect.sync(() => void Bun.spawnSync(["kill", "-9", String(pid)]))),
      )
      expect(took).toBeLessThan(15_000)
      expect(yield* RemoteHand.idle(opened, session.sessionId)).toBe(true)
    }),
  60_000,
)

it.live(
  "an interrupt on a frozen sandbox, after a command ended and while a question is open, does not wait for a snapshot; the next use of the sandbox takes it first",
  () =>
    Effect.gen(function* () {
      const opened = yield* RemoteHand.open()
      const frozen = yield* FrozenMachine.make
      const sessionId = Session.ID.create()
      const folder = RemoteHand.folder(sessionId)
      yield* Effect.promise(() => Bun.$`git init -q ${folder}`.quiet())
      yield* opened.memory.set(sessionId, yield* RemoteHand.accessTo(frozen.url, sessionId))
      yield* opened.harness.start({
        sessionId,
        harness: "opencode",
        interactive: true,
        directory: folder,
      })
      const question = { question: "Which one?", header: "Pick", options: [{ label: "A", description: "a" }] }
      // oxlint-disable-next-line ren/no-comments -- The question keeps the step open after its command ended, so the command has used the machine since the last snapshot.
      const first = yield* RemoteHand.sendTo(
        opened.harness,
        sessionId,
        stub.script({
          parallelTools: [
            RemoteHand.shell("echo one > first.txt").tool,
            { name: "question", input: { questions: [question] } },
          ],
        }),
      )
      const client = yield* OpenCodeServer.client(opened.harness.fetch)
      const sessionID = SessionID.make(sessionId)
      yield* Effect.all([client.message.list({ sessionID }), client.session.form.list({ sessionID })]).pipe(
        Effect.repeat({
          until: ([page, forms]) =>
            forms.length > 0 &&
            page.data.some(
              (message) =>
                message.type === "assistant" &&
                message.content.some((part) => part.type === "tool" && part.state.status === "completed"),
            ),
          schedule: Schedule.spaced("20 millis"),
        }),
        Effect.timeout("15 seconds"),
      )
      yield* frozen.freeze
      expect(yield* stopped(opened, sessionId)).toBeLessThan(7_000)
      yield* frozen.thaw
      const later = stub.script(RemoteHand.shell("echo two > second.txt"))
      yield* RemoteHand.sendTo(opened.harness, sessionId, later)
      yield* RemoteHand.answered(later)
      yield* client.experimental.session.wait({ sessionID }).pipe(Effect.timeout("20 seconds"))
      expect(yield* Effect.promise(() => Bun.file(join(folder, "second.txt")).text())).toBe("two\n")
      const from = SessionMessage.ID.make(first.messageId)
      const changed = yield* client.session.diff({ sessionID, from, to: from })
      expect(changed.map((diff) => diff.file)).toEqual(["first.txt"])
    }),
  60_000,
)

it.live(
  "an interrupt during a command on a frozen sandbox ends within 15 seconds, OpenCode's stop grace and the kill's answer limit, and leaves the session idle",
  () =>
    Effect.gen(function* () {
      const opened = yield* RemoteHand.open()
      const frozen = yield* FrozenMachine.make
      const session = yield* RemoteHand.begin(opened, frozen.url)
      const pidFile = join(RemoteHand.workspace, `${crypto.randomUUID()}.pid`)
      yield* session.send(stub.script(RemoteHand.shell(`echo $$ > ${pidFile}; exec sleep 60`)))
      const pid = yield* Pid.read(pidFile)
      yield* frozen.freeze
      const own = (yield* opened.harness.sessions).find((state) => String(state.id) === session.sessionId)
      expect(own).toBeDefined()
      if (!own) return
      const client = yield* OpenCodeServer.client(opened.harness.fetch)
      const startedAt = performance.now()
      yield* own.interrupt.pipe(
        Effect.andThen(client.experimental.session.wait({ sessionID: own.id }).pipe(Effect.timeout("20 seconds"))),
        Effect.ensuring(Effect.sync(() => void Bun.spawnSync(["kill", "-9", String(pid)]))),
      )
      expect(performance.now() - startedAt).toBeLessThan(15_000)
      expect(yield* RemoteHand.idle(opened, session.sessionId)).toBe(true)
    }),
  60_000,
)

it.live(
  "a command whose device goes away ends with the reason in its call, and one that a signal ended has none",
  () =>
    Effect.gen(function* () {
      const opened = yield* RemoteHand.open()
      const frozen = yield* FrozenMachine.make
      const session = yield* RemoteHand.begin(opened, frozen.url)
      const client = yield* OpenCodeServer.client(opened.harness.fetch)
      const reason = Effect.gen(function* () {
        const newestFirst = (yield* client.message.list({ sessionID: SessionID.make(session.sessionId) })).data
        return newestFirst
          .toReversed()
          .flatMap((message) => (message.type === "assistant" ? message.content : []))
          .flatMap((part) => (part.type === "tool" && part.state.status === "completed" ? [part.state.metadata] : []))
          .map((metadata) => metadata?.hand)
      })
      yield* session.turn(stub.script(RemoteHand.shell("kill -9 $$")))
      yield* RemoteHand.idle(opened, session.sessionId).pipe(Effect.repeat({ until: (isIdle) => isIdle }))
      expect(yield* reason).toEqual([undefined])
      const pidFile = join(RemoteHand.workspace, `${crypto.randomUUID()}.pid`)
      const cut = stub.script(RemoteHand.shell(`echo $$ > ${pidFile}; exec sleep 600`))
      yield* session.send(cut)
      const pid = yield* Pid.read(pidFile)
      yield* frozen.freeze
      yield* Effect.promise(() => cut.called(2)).pipe(
        Effect.ensuring(Effect.sync(() => void Bun.spawnSync(["kill", "-9", String(pid)]))),
      )
      expect(yield* reason).toEqual([undefined, expect.objectContaining({ code: "lineDropped", kind: "check" })])
    }),
  90_000,
)

it.live(
  "closing the host during a command on a frozen sandbox completes in its limit, and a later turn works",
  () =>
    Effect.gen(function* () {
      const frozen = yield* FrozenMachine.make
      const scope = yield* Scope.make()
      const first = yield* RemoteHand.open().pipe(Scope.provide(scope))
      const session = yield* RemoteHand.begin(first, frozen.url)
      const pidFile = join(RemoteHand.workspace, `${crypto.randomUUID()}.pid`)
      yield* session.send(stub.script(RemoteHand.shell(`echo $$ > ${pidFile}; exec sleep 60`)))
      const pid = yield* Pid.read(pidFile)
      yield* frozen.freeze
      const startedAt = performance.now()
      yield* Scope.close(scope, Exit.void).pipe(
        Effect.timeout("12 seconds"),
        Effect.ensuring(Effect.sync(() => void Bun.spawnSync(["kill", "-9", String(pid)]))),
      )
      expect(performance.now() - startedAt).toBeLessThan(10_000)
      yield* frozen.thaw
      const second = yield* RemoteHand.open()
      const later = yield* RemoteHand.begin(second, frozen.url)
      expect(RemoteHand.lastToolResult(yield* later.turn(stub.script(RemoteHand.shell("echo back"))))).toBe(
        JSON.stringify("back\n"),
      )
    }),
  60_000,
)

it.live(
  "removing a session's access lets a running command finish, fails a call with no access once the token is due for refresh, and access back restores tools",
  () =>
    Effect.gen(function* () {
      const opened = yield* RemoteHand.open()
      const session = yield* RemoteHand.begin(opened)
      const url = yield* TestHand.url
      const access = yield* RemoteHand.accessTo(url, session.sessionId)
      yield* opened.memory.set(
        session.sessionId,
        yield* RemoteHand.accessTo(url, session.sessionId, { lifetimeMs: 6_000 }),
      )
      const pidFile = join(RemoteHand.workspace, `${crypto.randomUUID()}.pid`)
      const running = stub.script(
        RemoteHand.shell(`echo $$ > ${pidFile}; while [ ! -e ${pidFile}.go ]; do sleep 0.01; done; echo finished`),
      )
      yield* session.send(running)
      yield* Pid.read(pidFile)
      yield* opened.memory.remove(session.sessionId)
      yield* Effect.promise(() => Bun.write(`${pidFile}.go`, ""))
      const finished = RemoteHand.lastToolResult(yield* Effect.promise(() => running.called(2)))
      const refused = yield* Effect.gen(function* () {
        const marker = join(RemoteHand.workspace, `${crypto.randomUUID()}.ran`)
        const result = RemoteHand.lastToolResult(yield* session.turn(stub.script(RemoteHand.shell(`touch ${marker}`))))
        return { result, ran: yield* Effect.promise(() => Bun.file(marker).exists()) }
      }).pipe(
        Effect.repeat({
          until: (attempt) => attempt.result.includes("This chat has no device."),
          schedule: Schedule.spaced(500),
        }),
        Effect.timeout("15 seconds"),
      )
      yield* opened.memory.set(session.sessionId, access)
      const back = RemoteHand.lastToolResult(yield* session.turn(stub.script(RemoteHand.shell("echo back"))))
      expect({
        finished,
        ran: refused.ran,
        noAccess: refused.result.includes("This chat has no device."),
        back,
      }).toEqual({
        finished: JSON.stringify("finished\n"),
        ran: false,
        noAccess: true,
        back: JSON.stringify("back\n"),
      })
    }),
  60_000,
)
