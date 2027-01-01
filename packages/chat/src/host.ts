export * as ChatHost from "./host.js"

import { Ren } from "@ren/client/effect"
import type { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { type Duration, Effect, Layer, Option, Predicate, Schema } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { Atom } from "effect/reactivity"
import { ChatAtoms } from "./atoms.js"
import type { ChatSession } from "./chat-session.js"
import { Outbox } from "./outbox.js"

export interface Storage {
  readonly get: (key: string) => string | undefined
  readonly set: (key: string, value: string) => void
  readonly remove: (key: string) => void
}

export interface Cache {
  readonly read: (userId: string, sessionID: string) => Promise<string | void>
  readonly write: (
    userId: string,
    sessionID: string,
    entry: { readonly body: string; readonly tier: number },
  ) => Promise<void>
  readonly remove: (userId: string, sessionID: string) => Promise<void>
  readonly forget: (keep?: string) => Promise<void>
}

export interface Options {
  readonly serverUrl: string
  readonly userId: string
  readonly storage: Storage
  readonly cache?: Cache | undefined
  readonly fetch?: typeof globalThis.fetch | undefined
  readonly chatFetch?: typeof globalThis.fetch | undefined
  readonly lifecycle?: ((listener: (event: ChatAtoms.Lifecycle) => void) => () => void) | undefined
  readonly flushInterval?: Duration.Input | undefined
  readonly created?: ((sessionID: Session.ID) => Promise<void> | undefined) | undefined
}

const Kept = Schema.fromJsonString(Schema.Array(Outbox.Kept))

// oxlint-disable-next-line ren/no-comments -- Each change starts from what is stored now, in one synchronous step, because other open pages of the chat write the same key.
export const outbox = (storage: Storage, sessionID: Session.ID): NonNullable<ChatSession.Options["outbox"]> => {
  const key = `session.${sessionID}.outbox`
  const read = () => Schema.decodeUnknownOption(Kept)(storage.get(key)).pipe(Option.getOrElse(() => []))
  return {
    load: Effect.sync(read),
    put: (item) =>
      Effect.sync(() => {
        const items = read()
        const next = items.some((each) => each.id === item.id)
          ? items.map((each) => (each.id === item.id ? item : each))
          : [...items, item]
        storage.set(key, Schema.encodeSync(Kept)(next))
      }),
    remove: (id) =>
      Effect.sync(() => {
        const items = read()
        const next = items.filter((item) => item.id !== id)
        if (next.length === 0) storage.remove(key)
        else if (next.length < items.length) storage.set(key, Schema.encodeSync(Kept)(next))
      }),
  }
}

const Cached = Schema.fromJsonString(Schema.Array(SessionMessage.Info))

const chatBytes = 5 * 1024 * 1024

const fitted = (messages: ReadonlyArray<SessionMessage.Info>): string | undefined => {
  const body = Schema.encodeSync(Cached)(messages)
  if (body.length <= chatBytes) return body
  return messages.length > 1 ? fitted(messages.slice(Math.ceil(messages.length / 4))) : undefined
}

function cacheFor(cache: Cache, userId: string) {
  return (sessionID: Session.ID) => ({
    read: Effect.promise(() => cache.read(userId, sessionID)).pipe(
      Effect.map((body) =>
        typeof body === "string" ? Option.getOrUndefined(Schema.decodeUnknownOption(Cached)(body)) : undefined,
      ),
    ),
    write: (messages: ReadonlyArray<SessionMessage.Info>) =>
      Effect.promise(() => {
        const body = fitted(messages)
        const sent = messages.some((message) => message.type === "user" && message.sender?.userId === userId)
        return body ? cache.write(userId, sessionID, { body, tier: sent ? 2 : 3 }) : Promise.resolve()
      }),
  })
}

const fetchLayer = (fetch: typeof globalThis.fetch | undefined) =>
  fetch ? Layer.merge(FetchHttpClient.layer, Layer.succeed(FetchHttpClient.Fetch, fetch)) : FetchHttpClient.layer

export const make = (options: Options) => {
  const server = Layer.merge(fetchLayer(options.fetch), Layer.succeed(HttpClient.TracerPropagationEnabled, false))
  const ren = Ren.make({ baseUrl: options.serverUrl })
  const cache = options.cache
  return ChatAtoms.make({
    runtime: Atom.runtime(fetchLayer(options.chatFetch)),
    sender: { userId: options.userId },
    ...(options.lifecycle && { lifecycle: options.lifecycle }),
    // ast-grep-ignore: no-nullish-comparison -- a flushInterval of 0 is a real value
    ...(options.flushInterval !== undefined && { connection: { flushInterval: options.flushInterval } }),
    access: (sessionID: Session.ID, input: { readonly unreachable: boolean }) =>
      Effect.promise(() => options.created?.(sessionID) ?? Promise.resolve()).pipe(
        Effect.andThen(ren),
        Effect.flatMap((client) =>
          client.chat.access({ id: sessionID, ...(input.unreachable && { unreachable: "true" as const }) }),
        ),
        Effect.tapError((error) =>
          Predicate.isTagged(error, "NotFoundError") && cache
            ? Effect.promise(() => cache.remove(options.userId, sessionID))
            : Effect.void,
        ),
        Effect.provide(server),
      ),
    ...(cache && { cache: cacheFor(cache, options.userId) }),
    restart: (sessionID: Session.ID) =>
      ren.pipe(
        Effect.flatMap((client) => client.chat.retry({ id: sessionID })),
        Effect.asVoid,
        Effect.provide(server),
      ),
    outbox: (sessionID: Session.ID) => outbox(options.storage, sessionID),
    saved: (sessionID: Session.ID, query: { readonly limit: number }) =>
      ren.pipe(
        Effect.flatMap((client) => client.chat.messages({ id: sessionID, limit: query.limit })),
        Effect.provide(server),
      ),
  })
}
