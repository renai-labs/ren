import { expect } from "bun:test"
import { HandClient } from "@ren/hand-api/hand-client"
import { Brain } from "@ren/schema/brain"
import { Hand } from "@ren/schema/hand"
import { Effect, Layer, Redacted, Tracer } from "effect"
import { FetchHttpClient } from "effect/http"
import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { testEffect } from "./lib/effect.js"
import { TestHand } from "./lib/test-hand.js"

const it = testEffect(FetchHttpClient.layer)

it.live("a Hand API call makes one executor span, in the caller's trace", () =>
  Effect.gen(function* () {
    const spans: Array<Tracer.NativeSpan> = []
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      },
    })
    const environmentId = Hand.ID.create()
    const workspace = yield* Effect.promise(() => mkdtemp(join(tmpdir(), "ren-executor-trace-")))
    const caller = yield* Effect.gen(function* () {
      const url = yield* TestHand.url
      const access = yield* TestHand.access({ url, environmentId, directory: workspace, brain: Brain.ID.create() })
      const client = yield* HandClient.make({ url: new URL(url), token: Effect.succeed(Redacted.value(access.token)) })
      return yield* client["files.stat"]({ path: workspace }).pipe(
        Effect.andThen(Effect.currentSpan),
        Effect.withSpan("caller"),
      )
    }).pipe(
      Effect.provide(
        TestHand.layer({ environmentId, workspace }).pipe(Layer.provide(Layer.succeed(Tracer.Tracer, tracer))),
      ),
    )
    expect(spans.filter((span) => span.kind === "server").map((span) => [span.name, span.traceId])).toEqual([
      ["files.stat", caller.traceId],
    ])
  }),
)
