import { expect, setDefaultTimeout } from "bun:test"
import type { CheckpointResult } from "@ren/brain-api/ren-api"
import { TestHand, testEffect } from "@ren/executor/testing"
import { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { Context, DateTime, Effect, Layer, Option, Queue } from "effect"
import { FetchHttpClient } from "effect/http"
import { mkdir, mkdtemp, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { HandAccess } from "../src/hand/access.js"
import { HandConnections } from "../src/hand/connections.js"
import { RemoteHand } from "./lib/remote-hand.js"
import { Shared } from "./lib/shared.js"

setDefaultTimeout(30_000)

const machineId = Machine.ID.create()
const workspace = await realpath(await mkdtemp(join(tmpdir(), "ren-copies-")))
const it = testEffect(TestHand.layer({ machineId, workspace }))

const setup = Effect.fnUntraced(function* (kind: "device" | "cloud") {
  const sessionId = Session.ID.create()
  const directory = join(workspace, sessionId)
  yield* Effect.promise(() => mkdir(directory))
  const access = yield* TestHand.access({
    url: yield* TestHand.url,
    machineId,
    brain: Brain.ofSession(sessionId),
    directory,
  })
  const gate: { answer: () => Promise<Response> } = { answer: () => Promise.resolve(new Response()) }
  const uploads = yield* Queue.unbounded<Uint8Array>()
  const storage = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => {
          Queue.offerUnsafe(uploads, await request.bytes())
          return gate.answer()
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  )
  const results = yield* Queue.unbounded<CheckpointResult>()
  const ren = { starts: 0, fingerprint: null as string | null }
  const hands = Context.get(
    yield* Layer.build(
      HandConnections.layer.pipe(
        Layer.provide(
          Layer.succeed(
            HandAccess.Service,
            HandAccess.Service.of({
              open: () =>
                Effect.succeed({
                  ...access,
                  machineId,
                  ...(kind === "device" && { canGetKeys: false }),
                  abilities: [Machine.Ability.sessionFiles],
                }),
              renew: () => Effect.void,
              startCheckpoint: () =>
                Effect.gen(function* () {
                  ren.starts += 1
                  return Option.some({
                    key: String(ren.starts),
                    link: { url: storage.url.href, headers: {}, expiresAt: yield* DateTime.now },
                    unless: ren.fingerprint,
                    maxBytes: 500_000_000,
                  })
                }),
              finishCheckpoint: (_session, result) =>
                Effect.sync(() => {
                  if (result.type === "saved") ren.fingerprint = result.fingerprint
                  Queue.offerUnsafe(results, result)
                }),
            }),
          ),
        ),
        Layer.provide(FetchHttpClient.layer),
      ),
    ),
    HandConnections.Service,
  )
  const write = (name: string, text: string) => Effect.promise(() => Bun.write(join(directory, name), text))
  return { sessionId, hands, ren, results, uploads, gate, write, connect: Effect.scoped(hands.connect(sessionId)) }
})

const inTurns = testEffect(RemoteHand.served)
const stub = Shared.stub()

const textOf = (packed: Uint8Array) => new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(packed)))

it.live("a device sends the work of a chat without its .env, and sends nothing when nothing changed", () =>
  Effect.gen(function* () {
    const chat = yield* setup("device")
    yield* chat.write("notes.md", "the plan")
    yield* chat.write(".env", "TOKEN=secret")
    yield* chat.connect
    yield* chat.hands.checkpoint(chat.sessionId)
    expect(yield* Queue.take(chat.results)).toMatchObject({ type: "saved", key: "1" })
    const sent = textOf(yield* Queue.take(chat.uploads))
    expect([sent.includes("the plan"), sent.includes("TOKEN=secret")]).toEqual([true, false])
    yield* chat.hands.checkpoint(chat.sessionId)
    expect(yield* Queue.take(chat.results)).toEqual({ type: "unchanged", key: "2" })
  }),
)

it.live("a cloud hand sends no copy, and a device that the chat did not use is not connected for one", () =>
  Effect.gen(function* () {
    const cloud = yield* setup("cloud")
    yield* cloud.connect
    yield* cloud.hands.checkpoint(cloud.sessionId)
    const unused = yield* setup("device")
    yield* unused.hands.checkpoint(unused.sessionId)
    expect([cloud.ren.starts, unused.ren.starts]).toEqual([0, 0])
  }),
)

it.live("a copy goes on after the release, and copies asked for meanwhile become one more", () =>
  Effect.gen(function* () {
    const chat = yield* setup("device")
    const open = Promise.withResolvers<Response>()
    chat.gate.answer = () => open.promise
    yield* chat.write("a.txt", "one")
    yield* chat.connect
    yield* chat.hands.checkpoint(chat.sessionId)
    yield* Queue.take(chat.uploads)
    yield* chat.write("a.txt", "two")
    yield* chat.hands.checkpoint(chat.sessionId)
    yield* chat.hands.checkpoint(chat.sessionId)
    yield* chat.hands.release(chat.sessionId)
    expect(chat.ren.starts).toBe(1)
    open.resolve(new Response())
    expect([yield* Queue.take(chat.results), yield* Queue.take(chat.results)]).toMatchObject([
      { type: "saved", key: "1" },
      { type: "saved", key: "2" },
    ])
    expect(chat.ren.starts).toBe(2)
  }),
)

it.live("a refused upload is a failed copy with the reason, and the next one works", () =>
  Effect.gen(function* () {
    const chat = yield* setup("device")
    yield* chat.write("a.txt", "one")
    yield* chat.connect
    chat.gate.answer = () => Promise.resolve(new Response(null, { status: 500 }))
    yield* chat.hands.checkpoint(chat.sessionId)
    expect(yield* Queue.take(chat.results)).toEqual({
      type: "failed",
      key: "1",
      reason: "Ren’s storage answered 500",
    })
    chat.gate.answer = () => Promise.resolve(new Response())
    yield* chat.hands.checkpoint(chat.sessionId)
    expect(yield* Queue.take(chat.results)).toMatchObject({ type: "saved", key: "2" })
  }),
)

inTurns.live("the end of a turn that used the device asks for a copy", () =>
  Effect.gen(function* () {
    const opened = yield* RemoteHand.open()
    const sessionId = Session.ID.create()
    yield* opened.memory.set(sessionId, {
      ...(yield* RemoteHand.accessTo(yield* TestHand.url, sessionId)),
      canGetKeys: false,
      abilities: [Machine.Ability.sessionFiles],
    })
    yield* RemoteHand.restart(opened.harness, sessionId, RemoteHand.folder(sessionId))
    yield* RemoteHand.sendTo(opened.harness, sessionId, stub.script(RemoteHand.shell("echo done > work.txt")))
    expect(yield* Queue.take(opened.copied)).toBe(sessionId)
  }),
)
