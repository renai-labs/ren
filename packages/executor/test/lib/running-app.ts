export * as RunningApp from "./running-app.js"

import type { Brain } from "@ren/schema/brain"
import { Preview } from "@ren/schema/preview"
import { Session } from "@ren/schema/session"
import { Effect, Stream } from "effect"
import { TestApp } from "./app.js"
import { TestServer } from "./server.js"
import { TestHand } from "./test-hand.js"

export const chat = () => Session.ID.create()

export const start = Effect.fnUntraced(function* (
  sessionID: Session.ID,
  options: { readonly brain?: Brain.ID; readonly port?: number } = {},
) {
  const client = yield* TestServer.client(options.brain ? { brain: options.brain } : {})
  const spawned = yield* client["process.spawn"]({
    command: "sh",
    arguments: ["-c", `exec '${process.execPath}' -e "$APP_SOURCE"`],
    variables: {
      APP_SOURCE: TestApp.source,
      APP_IS_SHARED: "1",
      ...(options.port && { APP_PORT: String(options.port) }),
    },
    sessionID,
  })
  yield* Effect.addFinalizer(() => client["process.kill"]({ id: spawned.id, signal: "SIGKILL" }).pipe(Effect.ignore))
  const ready = yield* client["process.output"]({ id: spawned.id }).pipe(
    Stream.filter((event) => event.type === "stdout"),
    Stream.map((event) => new TextDecoder().decode(event.bytes)),
    Stream.runHead,
  )
  const [, port] = yield* TestApp.portIn(ready._tag === "Some" ? ready.value : "")
  return { client, port, process: spawned.id }
})

export const attach = (
  client: Effect.Success<ReturnType<typeof TestServer.client>>,
  sessionID: Session.ID,
  port: number,
  directory = "/nowhere",
) => client["preview.attach"]({ sessionID, port, directory, path: "/", waitMs: 0 })

export const hand = Effect.gen(function* () {
  return { url: new URL(yield* TestHand.url), token: yield* TestServer.token() }
})

export const opened = Effect.fnUntraced(function* (options: Parameters<typeof start>[1] = {}) {
  const sessionID = chat()
  const app = yield* start(sessionID, options)
  const run = yield* attach(app.client, sessionID, app.port)
  const grantID = Preview.GrantID.create()
  yield* app.client["preview.lease"]({ runID: run.runID, grants: [{ id: grantID, forMs: 60_000 }] })
  return { ...app, sessionID, hand: yield* hand, to: { runID: run.runID, grantID } }
})
