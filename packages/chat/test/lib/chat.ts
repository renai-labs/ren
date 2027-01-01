export * as ChatTest from "./chat.js"

import type { BrainTest } from "@ren/brain/testing/brain"
import type { Session } from "@ren/schema/session"
import { Effect, Equal, Layer, Option, Schedule, type Scope, Stream, SubscriptionRef } from "effect"
import { FetchHttpClient } from "effect/http"
import { ChatHost } from "../../src/host.js"
import type { Outbox } from "../../src/outbox.js"

export const live = <A, E>(body: Effect.Effect<A, E, Scope.Scope>) => body.pipe(Effect.scoped, Effect.runPromise)

export const until = <A>(ref: SubscriptionRef.SubscriptionRef<A>, predicate: (value: A) => boolean) =>
  SubscriptionRef.changes(ref).pipe(
    Stream.filter(predicate),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.die(new Error("The chat state never reached the expected value")),
    }),
  )

export const storage = (entries: ReadonlyArray<readonly [string, string]> = []): ChatHost.Storage => {
  const values = new Map(entries)
  return {
    get: (key) => values.get(key),
    set: (key, value) => void values.set(key, value),
    remove: (key) => void values.delete(key),
  }
}

export const outbox = (sessionID: Session.ID) => ChatHost.outbox(storage(), sessionID)

export const stored = (from: ReturnType<typeof outbox>, items: ReadonlyArray<Outbox.Kept>) =>
  from.load.pipe(
    Effect.repeat({ until: (found) => Equal.equals(found, items), schedule: Schedule.spaced("10 millis") }),
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.die(new Error("The stored messages never became the expected ones")),
    }),
  )

// oxlint-disable-next-line ren/no-comments -- The HTTP link between a page and its brain: `route` can hold, lose or replace each answer.
export const link = (
  brain: Effect.Success<ReturnType<typeof BrainTest.make>>,
  route: (url: URL, next: () => Promise<Response>) => Promise<Response>,
) =>
  FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(
        FetchHttpClient.Fetch,
        Object.assign(
          (input: string | URL | Request, init?: RequestInit) => {
            const url = new URL(input instanceof Request ? input.url : String(input))
            return route(url, () =>
              brain.chatFetch(`${url.pathname}${url.search}`, input instanceof Request ? input : (init ?? {})),
            )
          },
          { preconnect: fetch.preconnect },
        ),
      ),
    ),
  )
