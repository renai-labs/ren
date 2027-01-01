export * as BrainRoutes from "./brain-routes.js"

import { BrainApi, brainTokenHeader } from "@ren/brain-api/brain-api"
import { BrainRejectedError, SyncUnavailableError } from "@ren/brain-api/errors"
import { DateTime, Duration, Effect, Layer, Option, type Scope } from "effect"
import { HttpEffect, HttpRouter, HttpServer, HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import type { Session } from "@ren/schema/session"
import { Brain } from "./brain.js"
import { CodeUpdate } from "./code-update.js"
import { Fence } from "./fence.js"
import { HandConnections } from "./hand/connections.js"
import { Harness } from "./harness/harness.js"
import { Holds } from "./holds.js"
import { CurrentToken } from "./current-token.js"
import { HotReload } from "./hot-reload.js"
import { ModelAccess } from "./model-access.js"
import { ModelCatalog } from "./model-catalog.js"
import { ModelRefresh } from "./model-refresh.js"
import { ModelStore } from "./model-store.js"
import { Restore } from "./restore.js"
import { Scheduler } from "./scheduler.js"
import { Sync } from "./sync.js"

type Services =
  | Brain.Info
  | Brain.Activity
  | Harness.Service
  | ModelStore.Service
  | ModelCatalog.Service
  | ModelRefresh.Service
  | CurrentToken.Service
  | Sync.Service
  | HotReload.Service
  | Restore.Service
  | CodeUpdate.Service
  | Fence.Service
  | Holds.Service
  | Scheduler.Service
  | Brain.CheckUp

const prefix = "/ren"

export const owns = (pathname: string) => pathname === prefix || pathname.startsWith(`${prefix}/`)

// oxlint-disable-next-line ren/no-comments -- A brain closed for a shutdown starts no new turn; Ren tells the person why.
const admitted = Effect.gen(function* () {
  const fence = yield* Fence.Service
  const closed = yield* fence.closed
  if (Option.isSome(closed)) return yield* new BrainRejectedError({ message: closed.value })
})

// oxlint-disable-next-line ren/no-comments -- Ren gives a shutdown 60 seconds per brain; the brain keeps 5 of them to answer.
const stopWithin = Duration.seconds(55)

// oxlint-disable-next-line ren/no-comments -- The chat asks Ren for access again at its next tool call.
const dropHand = Effect.fnUntraced(function* (chat: Session.ID) {
  const connections = yield* Effect.serviceOption(HandConnections.Service)
  if (Option.isSome(connections)) yield* connections.value.drop(chat)
})

// oxlint-disable-next-line ren/no-comments -- A look at the chat during the hold can have loaded its tools again, for the hand that it left.
const leaveHand = Effect.fnUntraced(function* (chat: Session.ID) {
  const harness = yield* Harness.Service
  yield* dropHand(chat)
  const opened = yield* harness.getIfOpen
  if (Option.isSome(opened)) yield* opened.value.transcript.unload(chat)
})

const keepBrainToken = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest
  const token = request.headers[brainTokenHeader]
  if (!token) return
  const store = yield* ModelStore.Service
  yield* store.keepBrainToken(token)
})

export const handlers = HttpApiBuilder.group(BrainApi, "brain", (group) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<Services>()
    const handle = <A, E>(effect: Effect.Effect<A, E, Services | Scope.Scope>) =>
      keepBrainToken.pipe(Effect.andThen(effect), Effect.scoped, Effect.provide(context))
    return group
      .handle("brain.start", (request) =>
        handle(
          Effect.gen(function* () {
            yield* admitted
            yield* Brain.holdInFlight(request.payload.sessionId)
            const hotReload = yield* HotReload.Service
            yield* hotReload.pull
            yield* ModelAccess.ensure
            const restore = yield* Restore.Service
            yield* restore
              .ensure(request.payload.sessionId, { isStarting: true })
              .pipe(
                Effect.catchTag("Restore.Unavailable", (error) =>
                  Effect.fail(
                    new SyncUnavailableError({ message: `Ren could not restore the chat: ${error.message}` }),
                  ),
                ),
              )
            const harness = yield* Brain.acquire
            const started = yield* harness.start(request.payload)
            if (request.payload.initialMessage) {
              const sync = yield* Sync.Service
              yield* sync.saveSoon(request.payload.sessionId)
            }
            return started
          }),
        ),
      )
      .handle("brain.send", (request) =>
        handle(
          Effect.gen(function* () {
            yield* admitted
            yield* Brain.holdInFlight(request.params.id)
            const hotReload = yield* HotReload.Service
            yield* hotReload.pull
            yield* ModelAccess.ensure
            const restore = yield* Restore.Service
            yield* restore
              .ensure(request.params.id)
              .pipe(
                Effect.catchTag("Restore.Unavailable", (error) =>
                  Effect.fail(
                    new SyncUnavailableError({ message: `Ren could not restore the chat: ${error.message}` }),
                  ),
                ),
              )
            const harness = yield* Brain.acquire
            const accepted = yield* harness.send({ ...request.payload, sessionId: request.params.id })
            const sync = yield* Sync.Service
            yield* sync.saveSoon(request.params.id)
            return accepted
          }),
        ),
      )
      .handle("brain.setModel", (request) =>
        handle(
          Effect.gen(function* () {
            yield* Brain.holdInFlight(request.params.id)
            yield* ModelAccess.ensure
            const restore = yield* Restore.Service
            yield* restore
              .ensure(request.params.id)
              .pipe(
                Effect.catchTag("Restore.Unavailable", (error) =>
                  Effect.fail(
                    new SyncUnavailableError({ message: `Ren could not restore the chat: ${error.message}` }),
                  ),
                ),
              )
            const harness = yield* Brain.acquire
            yield* harness.setModel(request.params.id, Option.fromNullishOr(request.payload.model))
          }),
        ),
      )
      .handle("brain.update", (request) =>
        handle(
          Effect.flatMap(CodeUpdate.Service, (code) =>
            code.update(request.payload.bundles, request.payload.steps ?? [], request.payload.image),
          ),
        ),
      )
      .handle("brain.wake", () =>
        handle(
          Effect.gen(function* () {
            const hotReload = yield* HotReload.Service
            const harness = yield* Harness.Service
            const sync = yield* Sync.Service
            const scheduler = yield* Scheduler.Service
            yield* hotReload.pull
            const opened = yield* harness.getIfOpen
            if (Option.isSome(opened)) yield* opened.value.refreshModels
            yield* Brain.checkUpNow
            yield* scheduler.trigger("notes")
            yield* sync.flush
          }),
        ),
      )
      .handle("brain.pull", () =>
        handle(
          Effect.gen(function* () {
            const scheduler = yield* Scheduler.Service
            yield* scheduler.trigger("pull")
          }),
        ),
      )
      .handle("brain.sync", () =>
        handle(
          Effect.gen(function* () {
            const sync = yield* Sync.Service
            return { drained: yield* sync.flush }
          }),
        ),
      )
      .handle("brain.stop", () =>
        handle(
          Effect.gen(function* () {
            const fence = yield* Fence.Service
            const harness = yield* Harness.Service
            const sync = yield* Sync.Service
            const drained = yield* Effect.gen(function* () {
              yield* fence.close("The space is shutting down. Send the message again when it has finished.")
              const opened = yield* harness.getIfOpen
              if (Option.isSome(opened))
                yield* Effect.forEach(
                  yield* opened.value.sessions,
                  (session) => (session.active ? session.interrupt : Effect.void),
                  { discard: true },
                )
              return yield* sync.flush
            }).pipe(
              Effect.scoped,
              Effect.timeout(stopWithin),
              Effect.orElseSucceed(() => false),
            )
            yield* fence.retire("The space was shut down")
            return { drained }
          }),
        ),
      )
      .handle("brain.holdSession", (request) =>
        handle(
          Effect.gen(function* () {
            const chat = request.params.id
            yield* Brain.holdInFlight(chat)
            const fence = yield* Fence.Service
            const holds = yield* Holds.Service
            const harness = yield* Brain.acquireForStop
            const isHere = yield* harness.transcript.has(chat)
            // oxlint-disable-next-line ren/no-comments -- One step, so no message is accepted between the look at the chat and its hold.
            const hold = yield* fence.dispatch(
              Effect.gen(function* () {
                if (yield* holds.isForgotten(request.payload.moveId))
                  return yield* new BrainRejectedError({ message: "This move has ended." })
                const isWorking = isHere && (yield* harness.transcript.isWorking(chat))
                return yield* holds.take(chat, { ...request.payload, isWorking })
              }),
            )
            const stoppedCommands = isHere ? yield* harness.transcript.stop(chat) : 0
            yield* dropHand(chat)
            yield* Brain.checkUpNow
            return { heldSince: DateTime.makeUnsafe(hold.heldSince), wasRunning: hold.wasRunning, stoppedCommands }
          }),
        ),
      )
      .handle("brain.releaseSession", (request) =>
        handle(
          Effect.gen(function* () {
            const chat = request.params.id
            const note = request.payload.note
            yield* Brain.holdInFlight(chat)
            const fence = yield* Fence.Service
            const holds = yield* Holds.Service
            const hotReload = yield* HotReload.Service
            const restore = yield* Restore.Service
            yield* fence.dispatch(holds.forget(request.payload.moveId))
            const hold = Option.filter(yield* holds.find(chat), (found) => found.moveId === request.payload.moveId)
            if (Option.isSome(hold)) yield* holds.startEnding(chat, request.payload.moveId)
            yield* leaveHand(chat)
            // oxlint-disable-next-line ren/no-comments -- The pull moves the chat to its new folder. Without it the chat would go on in the old one. Ren sends this call again.
            if (!(yield* hotReload.pull) && note)
              return yield* new SyncUnavailableError({
                message: "The brain could not read the chat’s new hand from Ren",
              })
            const harness = yield* Brain.acquire
            // oxlint-disable-next-line ren/no-comments -- The next move can have stopped the chat since. It knows that the chat worked, and it starts the chat again.
            const isBack = yield* holds.end(chat, request.payload.moveId)
            const goesOn = isBack && Option.isSome(hold) && hold.value.wasRunning && !note?.continues
            if (!note) {
              if (goesOn) yield* harness.transcript.resume(chat)
              return
            }
            yield* ModelAccess.ensure
            yield* restore
              .ensure(chat)
              .pipe(
                Effect.catchTag("Restore.Unavailable", (error) =>
                  Effect.fail(new SyncUnavailableError({ message: error.message })),
                ),
              )
            yield* harness.transcript.addNote({ ...note, continues: note.continues && isBack, sessionId: chat })
            if (goesOn) yield* harness.transcript.resume(chat)
          }),
        ),
      )
      .handle("brain.state", () => handle(Brain.state))
  }),
)

export const layer = Layer.effect(
  Brain.Routes,
  Effect.gen(function* () {
    const app = yield* HttpRouter.toHttpEffect(
      HttpApiBuilder.layer(BrainApi).pipe(Layer.provide(handlers), Layer.provide(HttpServer.layerServices)),
    )
    const context = yield* Effect.context<Services>()
    return Brain.Routes.of({
      owns,
      fetch: HttpEffect.toWebHandlerWith<Services, HttpServerRequest.HttpServerRequest | Scope.Scope>(context)(app),
    })
  }),
)
