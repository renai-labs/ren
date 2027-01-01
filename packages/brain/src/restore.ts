export * as Restore from "./restore.js"

import { BrainRejectedError, type SyncUnavailableError } from "@ren/brain-api/errors"
import type { OpenCodeSync } from "@ren/opencode-transcript/opencode-sync"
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
    options?: { readonly isStarting?: boolean; readonly stopping?: Session.ID; readonly isReading?: boolean },
  ) => Effect.Effect<void, Unavailable | BrainRejectedError>
  // oxlint-disable-next-line ren/no-comments -- Adds the notes that wait for a chat, after the harness kept a person's stop of it. They start no turn then. The save of the stop confirms them, so the next brain, which knows nothing of the stop, does not continue the chat with them.
  readonly addNotesOfStopped: (
    harness: Harness.Instance,
    chat: Session.ID,
  ) => Effect.Effect<void, Unavailable | OpenCodeSync.SyncError | SyncUnavailableError>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/Restore") {}

// oxlint-disable-next-line ren/no-comments -- A chat comes back from Ren on its first request, with its whole group, parents first. Ren unreachable: Unavailable, and the restore flag stays for the next request. A chat that brain.start is starting is left to that start, which has the whole start input from Ren. A root with no saved settings waits for a pull first, so it never runs without its agent, instructions and permission rules. A stop (`stopping` is the chat or the subagent that a person stops) adds no note before the harness kept the stop.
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
    // oxlint-disable-next-line ren/no-comments -- Before the request that opens the chat, so the agent reads a note before the message that comes with it. A closed brain leaves the notes to the next process: a note that it saved without its turn would never continue the chat.
    const addNotes = Effect.fnUntraced(function* (
      harness: Harness.Instance,
      chat: Session.ID,
      options: { readonly isStopped?: boolean } = {},
    ) {
      const found = (yield* Ref.get(activity.notes)).filter((note) => note.sessionId === chat)
      if (found.length === 0 || !(yield* harness.transcript.has(chat))) return
      if (!options.isStopped && Option.isSome(yield* fence.closed)) return
      // oxlint-disable-next-line ren/no-comments -- A note can start a turn, and a read can get here before Ren said whether this disk is old.
      if (!(yield* sync.check)) return
      yield* settled(chat)
      yield* Effect.forEach(found, harness.transcript.addNote, { discard: true })
      const added = new Set(found.map((note) => note.id))
      yield* Ref.update(activity.notes, (notes) => notes.filter((note) => !added.has(note.id)))
    })
    const context = yield* Effect.context<
      Brain.Info | Brain.Activity | Harness.Service | Scheduler.Service | Brain.CheckUp
    >()
    return Service.of({
      addNotesOfStopped: (harness, chat) =>
        addNotes(harness, chat, { isStopped: true }).pipe(Effect.scoped, Effect.provide(context)),
      ensure: Effect.fn("Restore.ensure")(function* (
        chat: Session.ID,
        options: { readonly isStarting?: boolean; readonly stopping?: Session.ID; readonly isReading?: boolean } = {},
      ) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* Brain.holdInFlight(chat)
            const harness = options.stopping ? yield* Brain.acquireForStop : yield* Brain.acquire
            if (options.stopping && (yield* harness.transcript.has(chat))) return
            if (options.stopping === chat) yield* harness.transcript.stopping(chat)
            const isLoaded = yield* Ref.make(false)
            yield* sync.restore({
              sessionId: chat,
              isReading: options.isReading ?? false,
              exists: harness.transcript.has,
              start: (input) =>
                options.isStarting && input.sessionId === chat
                  ? Effect.void
                  : settled(input.sessionId).pipe(
                      Effect.andThen(harness.transcript.start(input)),
                      Effect.andThen(Ref.set(isLoaded, true)),
                    ),
              import: (data) =>
                (data.chat.parentId ? Effect.void : settled(data.chat.id)).pipe(
                  Effect.andThen(harness.transcript.restore(data)),
                  Effect.andThen(Ref.set(isLoaded, true)),
                ),
            })
            if (options.stopping) return
            if (!options.isStarting) yield* addNotes(harness, chat)
            if (yield* Ref.get(isLoaded)) yield* Brain.checkUpNow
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
