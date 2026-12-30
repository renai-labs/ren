import { expect } from "bun:test"
import { TestHand, testEffect } from "@ren/executor/testing"
import { Effect, Exit, Schedule, Scope } from "effect"
import { join } from "node:path"
import { OpenCodeServer } from "../src/harness/opencode/server.js"
import { FrozenMachine } from "./lib/frozen-machine.js"
import { Pid } from "./lib/pid.js"
import { RemoteHand } from "./lib/remote-hand.js"
import { Shared } from "./lib/shared.js"

const stub = Shared.stub()

const it = testEffect(RemoteHand.served)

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
