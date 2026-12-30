export * as BrainRoutes from "./brain-routes.js"

import { BrainApi, brainTokenHeader } from "@ren/brain-api/brain-api"
import { BrainRejectedError, ModelsNotConfiguredError, SyncUnavailableError } from "@ren/brain-api/errors"
import { DateTime, Duration, Effect, Layer, Option, type Scope } from "effect"
import { HttpEffect, HttpRouter, HttpServer, HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Brain } from "./brain.js"
import { CodeUpdate } from "./code-update.js"
import { Fence } from "./fence.js"
import { Harness } from "./harness/harness.js"
import { CurrentToken } from "./current-token.js"
import { HotReload } from "./hot-reload.js"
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
  | Scheduler.Service
  | Brain.CheckUp

const prefix = "/ren"

export const owns = (pathname: string) => pathname === prefix || pathname.startsWith(`${prefix}/`)

// oxlint-disable-next-line ren/no-comments -- A brain without a valid brain token or without a model list pulls and reads the models at once, then answers.
const check = Effect.gen(function* () {
  const models = yield* ModelCatalog.Service
  const info = yield* Brain.Info
  const brainToken = yield* CurrentToken.Service
  if (info.vars.REN_URL && !(yield* brainToken.isValid))
    return Option.some(new ModelsNotConfiguredError({ message: "The brain’s token is missing or expired" }))
  const catalog = yield* models.current
  if (Option.isNone(catalog) || catalog.value.endpoints.length === 0)
    return Option.some(new ModelsNotConfiguredError({ message: "The brain has no model list: Ren sent none" }))
  const store = yield* ModelStore.Service
  const now = yield* DateTime.now
  const expired = Option.getOrUndefined(yield* store.read)?.endpoints.find((endpoint) =>
    Option.fromNullishOr(endpoint.apiKey.expiresAt).pipe(
      Option.exists((expiresAt) => DateTime.isLessThanOrEqualTo(expiresAt, now)),
    ),
  )
  if (expired?.apiKey.expiresAt)
    return Option.some(
      new ModelsNotConfiguredError({
        message: `The key for endpoint ${expired.id} expired at ${DateTime.formatIso(expired.apiKey.expiresAt)}`,
      }),
    )
  return Option.none()
})

const configured = Effect.gen(function* () {
  if (Option.isNone(yield* check)) return
  const hotReload = yield* HotReload.Service
  yield* hotReload.pull
  const harness = yield* Brain.acquire
  yield* harness.refreshModels
  const again = yield* check
  if (Option.isSome(again)) return yield* again.value
})

// oxlint-disable-next-line ren/no-comments -- A brain closed for a shutdown starts no new turn; Ren tells the person why.
const admitted = Effect.gen(function* () {
  const fence = yield* Fence.Service
  const closed = yield* fence.closed
  if (Option.isSome(closed)) return yield* new BrainRejectedError({ message: closed.value })
})

// oxlint-disable-next-line ren/no-comments -- Ren gives a shutdown 60 seconds per brain; the brain keeps 5 of them to answer.
const stopWithin = Duration.seconds(55)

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
            yield* configured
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
            return yield* harness.start(request.payload)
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
            yield* configured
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
            return yield* harness.send({ ...request.payload, sessionId: request.params.id })
          }),
        ),
      )
      .handle("brain.setModel", (request) =>
        handle(
          Effect.gen(function* () {
            yield* Brain.holdInFlight(request.params.id)
            yield* configured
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
            code.update(request.payload.bundles, request.payload.steps ?? []),
          ),
        ),
      )
      .handle("brain.wake", () =>
        handle(
          Effect.gen(function* () {
            const hotReload = yield* HotReload.Service
            const harness = yield* Harness.Service
            const sync = yield* Sync.Service
            yield* hotReload.pull
            const opened = yield* harness.getIfOpen
            if (Option.isSome(opened)) yield* opened.value.refreshModels
            yield* Brain.checkUpNow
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
