export * as ChatBoot from "./chat-boot.js"

import type { SessionMessage } from "@ren/schema/session/message"
import { Data, Effect, Predicate, Schedule, Stream, SubscriptionRef } from "effect"
import { ChatCache } from "./chat-cache.js"
import type { ChatSession } from "./chat-session.js"
import { ChatState } from "./chat-state.js"
import { Hydrate } from "./hydrate.js"

export class AccessFailed extends Data.TaggedError("ChatSession.AccessFailed")<{ readonly cause: unknown }> {}

export const messagePageLimit = 20
export const savedPageSizes = [messagePageLimit, 5, 1]
const quickPollMs = 150
const quickPolls = Math.ceil(10_000 / quickPollMs)

export const make = Effect.fnUntraced(function* (
  options: Pick<ChatSession.Options, "sessionID" | "handoff" | "cache" | "saved" | "access">,
  state: SubscriptionRef.SubscriptionRef<ChatState.State>,
  report: (error: unknown) => Effect.Effect<void>,
) {
  const scope = yield* Effect.scope
  const root = options.sessionID
  const boot = yield* SubscriptionRef.make<ChatSession.Boot>({ _tag: "Checking" })
  const savedPage = (sizes: ReadonlyArray<number>): Effect.Effect<SessionMessage.Page, unknown> => {
    const size = sizes.at(0)
    if (!options.saved || !size) return Effect.fail(new Error("Ren has no saved page small enough"))
    return options.saved({ limit: size }).pipe(
      Effect.retry({
        while: (error) => Predicate.isTagged(error, "UnavailableError"),
        times: 3,
        schedule: Schedule.spaced("2 seconds"),
      }),
      Effect.catchIf(
        (error) => Predicate.isTagged(error, "TooLargeError"),
        () => savedPage(sizes.slice(1)),
      ),
    )
  }
  // oxlint-disable-next-line ren/no-comments -- Neither a late device read nor a saved page may overwrite a live transcript or the optimistic first message.
  const preview = (hydrate: (current: ChatState.State) => ChatState.State) =>
    SubscriptionRef.update(state, (current) => (current.messages[root] ? current : hydrate(current)))
  const showSaved = yield* Effect.cached(
    Effect.gen(function* () {
      if (!options.saved || options.handoff || (yield* SubscriptionRef.get(state)).messages[root]) return
      yield* savedPage(savedPageSizes).pipe(
        Effect.flatMap((page) => preview((current) => Hydrate.saved(current, root, page))),
        Effect.catch(report),
        Effect.forkIn(scope),
      )
    }),
  )
  const cache = options.cache
  if (cache) {
    if (!options.handoff)
      yield* cache.read.pipe(
        Effect.flatMap((items) =>
          items?.length ? preview((current) => Hydrate.cached(current, root, items)) : showSaved,
        ),
        Effect.forkIn(scope),
      )
    yield* SubscriptionRef.changes(state).pipe(
      Stream.filter((current) => Boolean(current.messages[root]) && !current.partial.has(root)),
      Stream.map((current) => ChatState.messages(current, root).filter((message) => !current.outbox.has(message.id))),
      Stream.debounce(ChatCache.writeDelay),
      Stream.runForEach((messages) => cache.write(ChatCache.newestTurns(messages))),
      Effect.forkIn(scope),
    )
  }
  const access = Effect.fnUntraced(function* (input: { readonly unreachable: boolean }) {
    const request = options.access(input).pipe(Effect.mapError((cause) => new AccessFailed({ cause })))
    for (let polls = 0; ; polls += 1) {
      const answer = yield* request
      if (answer.status === "ready") {
        yield* SubscriptionRef.set(boot, { _tag: "Ready" })
        return answer
      }
      if (answer.status === "starting") {
        yield* SubscriptionRef.set(boot, { _tag: "Starting", phase: answer.phase })
        yield* showSaved
        yield* Effect.sleep(polls < quickPolls ? quickPollMs : 1000)
        continue
      }
      yield* SubscriptionRef.set(
        boot,
        answer.status === "failed" ? { _tag: "Failed", reason: answer.reason } : { _tag: "Stopped" },
      )
      yield* showSaved
      return yield* new AccessFailed({
        cause: new Error(answer.status === "failed" ? answer.reason : "The space was shut down"),
      })
    }
  })
  return { boot, access }
})
