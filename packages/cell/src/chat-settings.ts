export * as ChatSettings from "./chat-settings.js"

import { BrainSettings } from "@ren/brain/settings"
import type { ModelTypes } from "@ren/schema/model-types"
import type { Models } from "@ren/schema/models"
import { PullChat } from "@ren/host-api/ren-host-api"
import { Session } from "@ren/schema/session"
import { SessionSettings } from "@ren/schema/session/settings"
import { Context, Effect, Layer, Option, Ref, Result, Schema } from "effect"
import { BrainStorage } from "./brain-storage.js"

const layersKey = "ren:settings-layers"
const chatsKey = "ren:chats"
const resolvedKey = "ren:chat-settings"

const StoredResolved = Schema.fromJsonString(Schema.Record(Schema.String, BrainSettings.ChatSettings))

const StoredLayers = Schema.fromJsonString(SessionSettings.Layers)

const StoredChats = Schema.fromJsonString(Schema.Array(PullChat))

export interface Interface {
  readonly layers: Effect.Effect<BrainSettings.Layers>
  readonly chats: Effect.Effect<ReadonlyArray<PullChat>>
  readonly save: (layers: BrainSettings.Layers, chats: ReadonlyArray<PullChat>, asked?: number) => Effect.Effect<void>
  readonly adopt: (layers: BrainSettings.Layers, chat: PullChat) => Effect.Effect<void>
  readonly source: (id: string) => Effect.Effect<"start" | "pull" | "missing">
  readonly mark: Effect.Effect<number>
  readonly saved: Effect.Effect<ReadonlyMap<string, BrainSettings.Chat>>
  readonly keep: (changes: ReadonlyMap<string, BrainSettings.Chat>) => Effect.Effect<void>
  readonly resolve: (
    sessionId: string,
    model: Option.Option<Session.Model>,
    lookup: BrainSettings.Lookup,
    defaults?: {
      readonly models?: ModelTypes.Defaults | undefined
      readonly catalog: Models.Catalog
    },
  ) => Effect.Effect<BrainSettings.Resolved, BrainSettings.Unconfigured>
}

export class Service extends Context.Service<Service, Interface>()("@ren/cell/ChatSettings") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const storage = yield* BrainStorage.Service
    const read = <A>(key: string, schema: Schema.Codec<A, string>, fallback: A) =>
      Effect.promise(() => storage.get(key)).pipe(
        Effect.map((text) =>
          !text ? fallback : Option.getOrElse(Schema.decodeUnknownOption(schema)(text), () => fallback),
        ),
      )
    const layers = yield* Ref.make<BrainSettings.Layers>(yield* read(layersKey, StoredLayers, BrainSettings.empty))
    const chats = yield* Ref.make<ReadonlyArray<PullChat>>(yield* read(chatsKey, StoredChats, []))
    const saved = yield* Ref.make<ReadonlyMap<string, BrainSettings.Chat>>(
      new Map(Object.entries(yield* read(resolvedKey, StoredResolved, {}))),
    )
    // oxlint-disable-next-line ren/no-comments -- Only a pull publishes shared layers. Each start resolves against its own snapshot until a pull covers it, even when starts arrive out of order.
    const carried = new Map<
      string,
      { readonly chat: PullChat; readonly layers: BrainSettings.Layers; readonly at: number }
    >()
    let mark = 0
    const store = Effect.fnUntraced(function* (nextLayers: BrainSettings.Layers, nextChats: ReadonlyArray<PullChat>) {
      const encodedLayers = Schema.encodeSync(StoredLayers)(nextLayers)
      const encodedChats = Schema.encodeSync(StoredChats)(nextChats)
      if (
        Schema.encodeSync(StoredLayers)(yield* Ref.get(layers)) === encodedLayers &&
        Schema.encodeSync(StoredChats)(yield* Ref.get(chats)) === encodedChats
      )
        return
      yield* Effect.promise(() => storage.put(layersKey, encodedLayers))
      yield* Effect.promise(() => storage.put(chatsKey, encodedChats))
      yield* Ref.set(layers, nextLayers)
      yield* Ref.set(chats, nextChats)
    })
    return Service.of({
      layers: Ref.get(layers),
      chats: Ref.get(chats),
      mark: Effect.sync(() => mark),
      source: (id) =>
        Effect.sync(() => {
          if (carried.has(id)) return "start"
          return Ref.getUnsafe(chats).some((chat) => chat.id === id) ? "pull" : "missing"
        }),
      adopt: (layers, chat) =>
        Effect.sync(() => {
          mark += 1
          carried.set(chat.id, { layers, chat, at: mark })
        }),
      save: Effect.fn("ChatSettings.save")(function* (pulledLayers, pulledChats, asked = mark) {
        yield* store(pulledLayers, pulledChats)
        for (const [id, entry] of carried) {
          if (entry.at <= asked || pulledChats.some((chat) => chat.id === id)) carried.delete(id)
        }
      }),
      saved: Ref.get(saved),
      keep: Effect.fn("ChatSettings.keep")(function* (changes) {
        const next = yield* Ref.updateAndGet(saved, (all) => new Map([...all, ...changes]))
        yield* Effect.promise(() =>
          storage.put(resolvedKey, Schema.encodeSync(StoredResolved)(Object.fromEntries(next))),
        )
      }),
      resolve: Effect.fn("ChatSettings.resolve")(function* (sessionId, model, lookup, defaults) {
        const snapshot = carried.get(sessionId)
        const chat = snapshot?.chat ?? (yield* Ref.get(chats)).find((each) => each.id === sessionId)
        return yield* Result.match(
          BrainSettings.resolve(
            snapshot?.layers ?? (yield* Ref.get(layers)),
            {
              agent: chat?.agent ?? null,
              model,
              drives: chat?.drives,
              hasHand: chat?.hasHand,
              defaultModels: defaults?.models,
            },
            lookup,
            defaults?.catalog,
          ),
          { onFailure: Effect.fail, onSuccess: Effect.succeed },
        )
      }),
    })
  }),
)
