export * as Agent from "./agent.js"

import { HandAccess } from "@ren/brain/hand/access"
import { HandConnections } from "@ren/brain/hand/connections"
import { HandSession } from "@ren/brain/hand/session"
import type { HandToken } from "@ren/hand-api/hand-token"
import { Brain } from "@ren/schema/brain"
import { Session } from "@ren/schema/session"
import { Context, DateTime, Effect, Layer, Queue, Redacted, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { ChildProcess } from "effect/process"
import { TestClock } from "effect/testing"
import { TestRen } from "./ren.js"

const watchedFetch = (requests: { readonly started: Queue.Queue<void>; readonly ended: Queue.Queue<void> }) =>
  Object.assign(
    async (...args: Parameters<typeof fetch>) => {
      const body = args[1]?.body
      const text = body instanceof Uint8Array ? new TextDecoder().decode(body) : body
      if (typeof text !== "string" || !text.includes('"process.output"')) return fetch(...args)
      Queue.offerUnsafe(requests.started, undefined)
      const ended = () => Queue.offerUnsafe(requests.ended, undefined)
      const response = await fetch(...args).catch((error: unknown) => {
        ended()
        throw error
      })
      const reader = response.body?.getReader()
      if (!reader) return response
      const watched = new ReadableStream({
        pull: async (controller) => {
          const chunk = await reader.read().catch((error: unknown) => {
            ended()
            throw error
          })
          if (!chunk.done) return controller.enqueue(chunk.value)
          ended()
          controller.close()
        },
        cancel: (reason) => reader.cancel(reason),
      })
      return new Response(watched, { status: response.status, headers: response.headers })
    },
    { preconnect: fetch.preconnect },
  )

export const start = Effect.fnUntraced(function* (
  callUrl: string,
  computer: TestRen.Computer,
  directory: string,
  claims: Partial<HandToken.Claims> = {},
) {
  const brain = claims.brain ?? Brain.ID.create()
  const clock = yield* Layer.build(TestClock.layer())
  yield* TestClock.setTime(Date.now()).pipe(Effect.provide(clock))
  const requests = { started: yield* Queue.unbounded<void>(), ended: yield* Queue.unbounded<void>() }
  const http = FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch)(watchedFetch(requests))))
  const access = Layer.succeed(HandAccess.Service)({
    renew: () => Effect.void,
    startCheckpoint: () => Effect.succeedNone,
    finishCheckpoint: () => Effect.void,
    open: () =>
      Effect.map(TestRen.handToken(computer, brain, claims), (token) => ({
        directory,
        url: new URL(callUrl),
        token: Redacted.make(token),
        expiresAt: DateTime.makeUnsafe(Date.now() + 15 * 60_000),
        generation: computer.generation,
        egress: false,
      })),
  })
  // oxlint-disable-next-line ren/no-comments -- Every agent has its own: the tests of a file share one runtime, which would give all of them the first one.
  const connections = yield* Layer.build(Layer.fresh(HandConnections.layer.pipe(Layer.provide([access, http])))).pipe(
    Effect.provide(clock),
  )
  const session = HandSession.make(
    Context.get(connections, HandConnections.Service),
    Session.ID.create(),
    (signal) => new Error(signal),
  )
  const advance = (ms: number) => TestClock.adjust(ms).pipe(Effect.provide(clock))
  return {
    brain,
    // oxlint-disable-next-line ren/no-comments -- The agent waits a second of its own clock before it asks for the output again. The clock moves only between the end of one such request and the start of the next.
    advanceUntil: <A>(happened: Effect.Effect<A>) =>
      Effect.raceFirst(
        happened,
        Queue.take(requests.ended).pipe(
          Effect.andThen(
            Effect.raceFirst(
              Queue.take(requests.started),
              advance(100).pipe(Effect.andThen(Effect.promise(() => new Promise(setImmediate))), Effect.forever),
            ),
          ),
          Effect.forever,
        ),
      ),
    asked: Queue.take(requests.started),
    files: session.files,
    shell: (script: string) =>
      session.spawner.spawn(ChildProcess.make("sh", ["-c", script], { cwd: directory })).pipe(Effect.provide(clock)),
    text: (process: { readonly all: Stream.Stream<Uint8Array, unknown> }) =>
      process.all.pipe(Stream.decodeText(), Stream.mkString),
  }
})
