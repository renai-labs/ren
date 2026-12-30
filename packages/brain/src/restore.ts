export * as Restore from "./restore.js"

import { BrainRejectedError } from "@ren/brain-api/errors"
import type { Session } from "@ren/schema/session"
import { Context, Effect, Layer, Option, Ref, Schema } from "effect"
import { Brain } from "./brain.js"
import { Fence } from "./fence.js"
import { Harness } from "./harness/harness.js"
import { HotReload } from "./hot-reload.js"
import { Scheduler } from "./scheduler.js"
import { Sync } from "./sync.js"

class Unavailable extends Schema.TaggedError<Unavailable>()("Restore.Unavailable", { message: Schema.String }) {}

export interface Interface {
  readonly ensure: (
    chat: Session.ID,
    options?: { readonly isStarting?: boolean; readonly isStopping?: boolean; readonly isReading?: boolean },
  ) => Effect.Effect<void, Unavailable | BrainRejectedError>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/Restore") {}

// oxlint-disable-next-line ren/no-comments -- A chat comes back from Ren on its first request, with its whole group, parents first. Ren unreachable: Unavailable, and the restore flag stays for the next request. A chat that brain.start is starting is left to that start, which has the whole start input from Ren. A root with no saved settings waits for a pull first, so it never runs without its agent, instructions and permission rules.
export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sync = yield* Sync.Service
    const hotReload = yield* HotReload.Service
    const settled = Effect.fnUntraced(function* (chat: Session.ID) {
      yield* Brain.holdInFlight(chat)
      if (!(yield* hotReload.ensureChat(chat)))
        return yield* new Unavailable({ message: "Ren did not give the chat’s settings" })
    })
    const activity = yield* Brain.Activity
    const fence = yield* Fence.Service
    // oxlint-disable-next-line ren/no-comments -- Before the request that opens the chat, so the agent reads a note before the message that comes with it. A closed brain leaves the notes to the next process: a note that it saved without its turn would never continue the chat. A stop is newer than the note, so it adds the note without a turn.
    const addNotes = Effect.fnUntraced(function* (
      harness: Harness.Instance,
      chat: Session.ID,
      options: { readonly isStopping: boolean },
    ) {
      const found = (yield* Ref.get(activity.notes)).filter((note) => note.sessionId === chat)
      if (found.length === 0 || Option.isSome(yield* fence.closed) || !(yield* harness.transcript.has(chat))) return
      // oxlint-disable-next-line ren/no-comments -- A note can start a turn, and a read can get here before Ren said whether this disk is old.
      if (!(yield* sync.check)) return
      yield* settled(chat)
      yield* Effect.forEach(found, (note) => harness.transcript.addNote(note, { keepQueued: options.isStopping }), {
        discard: true,
      })
      const added = new Set(found.map((note) => note.id))
      yield* Ref.update(activity.notes, (notes) => notes.filter((note) => !added.has(note.id)))
    })
    const context = yield* Effect.context<
      Brain.Info | Brain.Activity | Harness.Service | Scheduler.Service | Brain.CheckUp
    >()
    return Service.of({
      ensure: Effect.fn("Restore.ensure")(function* (
        chat: Session.ID,
        options: { readonly isStarting?: boolean; readonly isStopping?: boolean; readonly isReading?: boolean } = {},
      ) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* Brain.holdInFlight(chat)
            const harness = options.isStopping ? yield* Brain.acquireForStop : yield* Brain.acquire
            const isStopping = options.isStopping ?? false
            if (isStopping && (yield* harness.transcript.has(chat)))
              return yield* addNotes(harness, chat, { isStopping })
            const isLoaded = yield* Ref.make(false)
            yield* sync.restore({
              sessionId: chat,
              isReading: options.isReading ?? false,
              exists: harness.transcript.has,
              start: (input) =>
                options.isStarting && input.sessionId === chat
                  ? Effect.void
                  : settled(input.sessionId).pipe(
                      Effect.andThen(harness.transcript.start(input, options)),
                      Effect.andThen(Ref.set(isLoaded, true)),
                    ),
              import: (data) =>
                (data.chat.parentId ? Effect.void : settled(data.chat.id)).pipe(
                  Effect.andThen(harness.transcript.restore(data)),
                  Effect.andThen(Ref.set(isLoaded, true)),
                ),
            })
            if (!options.isStarting) yield* addNotes(harness, chat, { isStopping })
            if (!isStopping && (yield* Ref.get(isLoaded))) yield* Brain.checkUpNow
          }),
        ).pipe(
          Effect.provide(context),
          Effect.catchTags({
            "OpenCodeSync.SyncError": (error): Effect.Effect<never, Unavailable | BrainRejectedError> =>
              error.reason === "incompatible"
                ? Effect.fail(
                    new BrainRejectedError({
                      message: `This brain cannot read the chat that Ren sent: ${error.message}. Ren updates the brain when it next wakes; shut down the space to update it now.`,
                    }),
                  )
                : Effect.fail(new Unavailable({ message: error.message })),
            SyncUnavailableError: (error) => Effect.fail(new Unavailable({ message: error.message })),
          }),
        )
      }),
    })
  }),
)
