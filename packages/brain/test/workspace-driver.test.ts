import { expect } from "bun:test"
import { TestAccess } from "./lib/access.js"
import { EnvironmentFiles } from "@opencode/core/environment/files"
import { HandConnections } from "../src/hand/connections.js"
import { TestHand, testEffect } from "@ren/executor/testing"
import { Brain } from "@ren/schema/brain"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { Context, Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { ChildProcess } from "effect/process"
import { mkdtemp, realpath, truncate, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { HandApi } from "@ren/hand-api/hand-api"
import { RenWorkspaceDriver } from "../src/harness/opencode/workspace-driver.js"

const machineId = Machine.ID.create()
const workspace = await realpath(await mkdtemp(join(tmpdir(), "workspace-driver-")))
const it = testEffect(TestHand.layer({ machineId, workspace }))

const sessionFor = Effect.fnUntraced(function* (accesses: ReadonlyMap<Session.ID, Hand.Access>, sessionId: Session.ID) {
  const hands = yield* Layer.build(
    HandConnections.layer.pipe(Layer.provide(TestAccess.fixed(accesses)), Layer.provide(FetchHttpClient.layer)),
  ).pipe(Effect.map((context) => Context.get(context, HandConnections.Service)))
  return RenWorkspaceDriver.session(hands, sessionId)
})

const bound = Effect.gen(function* () {
  const sessionId = Session.ID.create()
  const access = yield* TestHand.access({
    url: yield* TestHand.url,
    machineId,
    brain: Brain.ofSession(sessionId),
    directory: join(workspace, sessionId),
  })
  return { sessionId, driver: yield* sessionFor(new Map([[sessionId, access]]), sessionId) }
})

it.live("a file or shell call with no access, or on a sandbox that does not answer, gives the cause", () =>
  Effect.gen(function* () {
    const sessionId = Session.ID.create()
    const none = yield* sessionFor(new Map(), sessionId)
    const read = yield* none.overrides.read("/workspace/a.ts").pipe(Effect.flip)
    expect(read instanceof EnvironmentFiles.Failed && String(read.cause)).toContain("No access to an environment")
    const spawned = yield* none.spawner.spawn(ChildProcess.make("true", [])).pipe(Effect.flip)
    expect(spawned.message).toContain("No access to an environment")
    const dead = yield* sessionFor(
      new Map([
        [
          sessionId,
          yield* TestHand.access({
            url: "http://127.0.0.1:9",
            machineId,
            brain: Brain.ofSession(sessionId),
            directory: join(workspace, sessionId),
          }),
        ],
      ]),
      sessionId,
    )
    const unreachable = yield* dead.overrides.stat("/workspace/a.ts").pipe(Effect.flip)
    expect(unreachable instanceof EnvironmentFiles.Failed && String(unreachable.cause)).toContain("does not answer")
  }),
)

it.live(
  "refuses to read a file that is too large without a range, or to write one, before it reaches the sandbox, and names the limit",
  () =>
    Effect.gen(function* () {
      const subject = yield* bound
      const root = join(workspace, subject.sessionId)
      yield* subject.driver.overrides.mkdir(root)
      yield* Effect.promise(() =>
        writeFile(join(workspace, subject.sessionId, "large.bin"), "").then(() =>
          truncate(join(workspace, subject.sessionId, "large.bin"), HandApi.maxFileBytes + 1),
        ),
      )
      const error = yield* subject.driver.overrides.read(`${root}/large.bin`).pipe(Effect.flip)
      expect(error instanceof EnvironmentFiles.Failed && String(error.cause)).toContain("use a range")
      const written = yield* subject.driver.overrides
        .write(`${root}/copy.bin`, new Uint8Array(HandApi.maxFileBytes + 1))
        .pipe(Effect.flip)
      expect(written instanceof EnvironmentFiles.Failed && String(written.cause)).toContain("write it in parts")
      expect(yield* subject.driver.overrides.stat(`${root}/copy.bin`).pipe(Effect.flip)).toBeInstanceOf(
        EnvironmentFiles.NotFound,
      )
    }),
)
