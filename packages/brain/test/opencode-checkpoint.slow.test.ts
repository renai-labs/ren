import { Database } from "bun:sqlite"
import { expect, setDefaultTimeout } from "bun:test"
import { Session } from "@opencode/client/effect"
import { testEffect } from "@ren/executor/testing"
import { Effect, Layer, Option, Stream } from "effect"
import { join } from "node:path"
import { BrainTest } from "./lib/brain.js"
import { Shared } from "./lib/shared.js"
import { StubModel } from "./lib/stub-model.js"
import { WriteLog } from "./lib/write-log.js"

setDefaultTimeout(60_000)

const stub = Shared.stub()

const it = testEffect(Layer.empty)

it.live(
  "OpenCode checkpoint: the resume of a turn after a crash: each message write changes E, and a session write that leaves E the same changes only time_suspended, resume_attempts and doorbell",
  () =>
    Effect.gen(function* () {
      const file = join(yield* WriteLog.folder, "opencode.db")
      // oxlint-disable-next-line ren/no-comments -- bun test runs in UTC; a child in another time zone can be on another date, and OpenCode then adds a date note to the resumed prompt.
      const child = Bun.spawn(["bun", join(import.meta.dir, "lib/crash-host.ts"), file], {
        stdout: "pipe",
        stderr: "ignore",
        env: { ...process.env, TZ: Intl.DateTimeFormat().resolvedOptions().timeZone },
      })
      yield* Effect.addFinalizer(() => Effect.sync(() => child.kill("SIGKILL")))
      const line = yield* Stream.fromReadableStream({ evaluate: () => child.stdout, onError: (cause) => cause }).pipe(
        Stream.decodeText,
        Stream.splitLines,
        Stream.filter((output) => /^ses_\w+$/.test(output)),
        Stream.runHead,
        Effect.orDie,
      )
      if (Option.isNone(line)) return yield* Effect.die(new Error("The crash host exited before it started a turn"))
      const sessionID = Session.ID.make(line.value)
      child.kill("SIGKILL")
      yield* Effect.promise(() => child.exited)
      const db = new Database(file)
      yield* Effect.addFinalizer(() => Effect.sync(() => db.close()))
      const log = WriteLog.record(db)
      const resumed = stub.waitFor((call) => JSON.stringify(call.body.messages).includes(StubModel.restarted))
      const brain = yield* BrainTest.make({ database: file })
      yield* Effect.promise(() => resumed)
      yield* brain.opencode.experimental.session.wait({ sessionID }).pipe(Effect.orDie)
      const writes = log.read()
      expect(writes.some((write) => write.tbl === "session_message" && write.sid === sessionID)).toBe(true)
      WriteLog.expectCovered(writes)
    }),
)
