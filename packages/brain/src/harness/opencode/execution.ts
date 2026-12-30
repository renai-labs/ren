export * as OpenCodeExecution from "./execution.js"

import { Bus } from "@opencode/core/bus"
import { Location } from "@opencode/core/location"
import { Plugin } from "@opencode/core/plugin"
import { SessionContext } from "@opencode/core/session/context"
import { SessionRunner } from "@opencode/core/session/runner/index"
import { SessionRunnerLLM } from "@opencode/core/session/runner/llm"
import { SessionStore } from "@opencode/core/session/store"
import type { SessionID } from "@opencode/schema/session-id"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Deferred, Effect, Layer } from "effect"
import { CutOffTurns } from "./cut-off-turns.js"

export const make = (
  held: Effect.Effect<ReadonlySet<string>> = Effect.succeed(new Set<string>()),
): {
  readonly get: (location: { readonly directory: string; readonly workspaceID?: string | undefined }) => Boundary
  readonly replacement: LayerNode.Replacement
} => {
  const locations = new Map<string, Boundary>()
  const get = (location: { readonly directory: string; readonly workspaceID?: string | undefined }) => {
    const key = JSON.stringify([location.directory, location.workspaceID])
    const existing = locations.get(key)
    if (existing) return existing
    const holds = new Set<Deferred.Deferred<void>>()
    const boundary: Boundary = {
      run: (work) => Effect.forEach([...holds], Deferred.await, { discard: true }).pipe(Effect.andThen(work)),
      holdUntil: (work) =>
        Effect.gen(function* () {
          const done = yield* Deferred.make<void>()
          holds.add(done)
          yield* work.pipe(
            Effect.catchCause((cause) => Effect.logError(`The boot work for ${location.directory} failed`, cause)),
            Effect.ensuring(
              Effect.sync(() => holds.delete(done)).pipe(Effect.andThen(Deferred.succeed(done, undefined))),
            ),
          )
        }),
    }
    locations.set(key, boundary)
    return boundary
  }
  return {
    get,
    replacement: SessionRunnerLLM.node.replace(
      LayerNode.make({
        service: SessionRunner.Service,
        tag: SessionRunnerLLM.node.tag,
        deps: [
          SessionRunnerLLM.node.mapLayer((layer) => layer),
          Location.node,
          Plugin.node,
          SessionContext.node,
          SessionStore.node,
          Bus.node,
        ],
        layer: Layer.effect(
          SessionRunner.Service,
          Effect.gen(function* () {
            const runner = yield* SessionRunner.Service
            const location = yield* Location.Service
            const boundary = get(location)
            const store = yield* SessionStore.Service
            const rootOf = (id: SessionID): Effect.Effect<string> =>
              Effect.flatMap(store.get(id), (session) =>
                session?.parentID ? rootOf(session.parentID) : Effect.succeed(id),
              )
            const askAgain = CutOffTurns.askAgain({
              activated: (yield* Plugin.Service).awaitActivation,
              context: yield* SessionContext.Service,
              store,
              bus: yield* Bus.Service,
            })
            return SessionRunner.Service.of({
              drain: (input) =>
                Effect.gen(function* () {
                  const chats = yield* held
                  // oxlint-disable-next-line ren/no-comments -- A command or a subagent that ends wakes its chat. A held chat keeps the notice for its next turn.
                  if (chats.size > 0 && chats.has(yield* rootOf(input.sessionID))) {
                    if (input.stopReason) yield* input.stopReason("user")
                    return yield* Effect.interrupt
                  }
                  return yield* boundary.run(Effect.andThen(askAgain(input), runner.drain(input)))
                }),
            })
          }),
        ),
      }),
    ),
  }
}

// oxlint-disable-next-line ren/no-comments -- A change applies at once; only a drain that starts while boot work runs (the first wait for app MCP servers) waits for it.
export interface Boundary {
  readonly run: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  readonly holdUntil: (work: Effect.Effect<void>) => Effect.Effect<void>
}
