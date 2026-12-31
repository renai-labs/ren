export * as Holds from "./holds.js"

import { SessionFiles } from "@ren/schema/session-files"
import { Clock, Context, Effect, Layer, Option, Ref, Schema, Semaphore } from "effect"
import { BrainStorage } from "./brain-storage.js"

const key = "ren:holds"

export const message = "This chat is moving to another device. Send the message again when it is there."

const Hold = Schema.Struct({
  moveId: SessionFiles.MoveID,
  heldSince: Schema.Number,
  until: Schema.Number,
  // oxlint-disable-next-line ren/no-comments -- The chat worked when the hold stopped it, so it goes on when the hold ends.
  wasRunning: Schema.Boolean,
  // oxlint-disable-next-line ren/no-comments -- Ren gave the chat back. It may work, so that it can change its folder, but it takes no message before it did.
  isEnding: Schema.Boolean,
})
type Hold = typeof Hold.Type

const Saved = Schema.fromJsonString(Schema.Record(Schema.String, Hold))

export interface Interface {
  readonly find: (chat: string) => Effect.Effect<Option.Option<Hold>>
  // oxlint-disable-next-line ren/no-comments -- The chats that take no message.
  readonly refusing: Effect.Effect<ReadonlySet<string>>
  // oxlint-disable-next-line ren/no-comments -- The chats that may not work.
  readonly stopped: Effect.Effect<ReadonlySet<string>>
  // oxlint-disable-next-line ren/no-comments -- The chats whose hold ended by itself, because Ren did not come back.
  readonly expired: Effect.Effect<ReadonlyArray<string>>
  readonly isEmpty: Effect.Effect<boolean>
  readonly take: (
    chat: string,
    input: { readonly moveId: SessionFiles.MoveID; readonly forMs: number; readonly isWorking: boolean },
  ) => Effect.Effect<Hold>
  readonly startEnding: (chat: string, moveId: SessionFiles.MoveID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Ends the hold of this move. False: another move holds the chat by now, and only that one may give it back.
  readonly end: (chat: string, moveId: SessionFiles.MoveID) => Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- Ren ended this move. A hold for it that is still on its way must not stop the chat again.
  readonly forget: (moveId: SessionFiles.MoveID) => Effect.Effect<void>
  readonly isForgotten: (moveId: SessionFiles.MoveID) => Effect.Effect<boolean>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/Holds") {}

// oxlint-disable-next-line ren/no-comments -- A chat that Ren moves to another hand. The brain keeps the hold, so a brain that restarts does not continue the chat on the old hand.
export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const storage = yield* BrainStorage.Service
    const forgotten = new Set<SessionFiles.MoveID>()
    const holds = yield* Ref.make(
      new Map(
        Object.entries(
          Option.getOrElse(
            Schema.decodeUnknownOption(Saved)((yield* Effect.promise(() => storage.get(key))) ?? "{}"),
            (): Readonly<Record<string, Hold>> => ({}),
          ),
        ),
      ),
    )
    const writing = yield* Semaphore.make(1)
    // oxlint-disable-next-line ren/no-comments -- One write at a time, and each one starts from the holds that the one before it left.
    const save = (change: (all: ReadonlyMap<string, Hold>) => Map<string, Hold>) =>
      Effect.gen(function* () {
        const next = change(yield* Ref.get(holds))
        yield* Effect.promise(() => storage.put(key, Schema.encodeSync(Saved)(Object.fromEntries(next))))
        yield* Ref.set(holds, next)
        return next
      }).pipe(Effect.uninterruptible, (work) => writing.withPermit(work))
    const chatsWhere = (matches: (hold: Hold, now: number) => boolean) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        return [...(yield* Ref.get(holds))].flatMap(([chat, hold]) => (matches(hold, now) ? [chat] : []))
      })
    return Service.of({
      find: (chat) => Effect.map(Ref.get(holds), (all) => Option.fromNullishOr(all.get(chat))),
      refusing: Effect.map(
        chatsWhere((hold, now) => now < hold.until),
        (chats) => new Set(chats),
      ),
      stopped: Effect.map(
        chatsWhere((hold, now) => now < hold.until && !hold.isEnding),
        (chats) => new Set(chats),
      ),
      expired: chatsWhere((hold, now) => now >= hold.until),
      isEmpty: Effect.map(Ref.get(holds), (all) => all.size === 0),
      take: Effect.fn("Holds.take")(function* (chat, input) {
        const now = yield* Clock.currentTimeMillis
        const holdAfter = (before: Hold | undefined): Hold => {
          const isSame = before?.moveId === input.moveId && now < before.until && !before.isEnding
          return {
            moveId: input.moveId,
            heldSince: isSame ? before.heldSince : now,
            until: now + input.forMs,
            wasRunning: input.isWorking || (before?.wasRunning ?? false),
            isEnding: false,
          }
        }
        const saved = yield* save((all) => new Map([...all, [chat, holdAfter(all.get(chat))]]))
        return saved.get(chat) ?? holdAfter(undefined)
      }),
      startEnding: (chat, moveId) =>
        save(
          (all) =>
            new Map(
              [...all].map(([id, hold]) => [
                id,
                id === chat && hold.moveId === moveId ? { ...hold, isEnding: true } : hold,
              ]),
            ),
        ).pipe(Effect.asVoid),
      forget: (moveId) => Effect.sync(() => void forgotten.add(moveId)),
      isForgotten: (moveId) => Effect.sync(() => forgotten.has(moveId)),
      end: (chat, moveId) =>
        save((all) => new Map([...all].filter(([id, hold]) => id !== chat || hold.moveId !== moveId))).pipe(
          Effect.map((left) => !left.has(chat)),
        ),
    })
  }),
)
