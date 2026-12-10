export * as Brain from "./brain.js"

import { BrainApi, hostTokenHeader } from "@ren/host-api/brain-api"
import { BrainRejectedError, ModelsNotConfiguredError, SyncUnavailableError } from "@ren/host-api/errors"
import { DateTime, Duration, Effect, Layer, Option, Ref, type Scope } from "effect"
import { HttpEffect, HttpRouter, HttpServer, HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Cell } from "./cell.js"
import { ChatSettings } from "./chat-settings.js"
import { CodeUpdate } from "./code-update.js"
import { Fence } from "./fence.js"
import { Harness } from "./harness/harness.js"
import { HostToken } from "./host-token.js"
import { HotReload } from "./hot-reload.js"
import { ModelCatalog } from "./model-catalog.js"
import { ModelRefresh } from "./model-refresh.js"
import { ModelStore } from "./model-store.js"
import { Preconnect } from "./preconnect.js"
import { Restore } from "./restore.js"
import { Sync } from "./sync.js"

type Services =
  | Cell.Info
  | Cell.Activity
  | Harness.Service
  | ModelStore.Service
  | ModelCatalog.Service
  | ModelRefresh.Service
  | HostToken.Service
  | Sync.Service
  | HotReload.Service
  | Restore.Service
  | CodeUpdate.Service
  | Fence.Service
  | ChatSettings.Service

const prefix = "/ren"

export const owns = (pathname: string) => pathname === prefix || pathname.startsWith(`${prefix}/`)

// oxlint-disable-next-line ren/no-comments -- A brain without a valid host token or without a model list pulls and reads the models at once, then answers.
const check = Effect.gen(function* () {
  const models = yield* ModelCatalog.Service
  const info = yield* Cell.Info
  const hostToken = yield* HostToken.Service
  if (info.vars.REN_URL && !(yield* hostToken.isValid))
    return Option.some(new ModelsNotConfiguredError({ message: "The brain’s host token is missing or expired" }))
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

// oxlint-disable-next-line ren/no-comments -- A caller that just pulled passes `pulled`, so a brain whose models are still missing does not pull a second time at once.
const configured = (options: { readonly pulled?: boolean } = {}) =>
  Effect.gen(function* () {
    if (Option.isNone(yield* check)) return
    const hotReload = yield* HotReload.Service
    if (!options.pulled) yield* hotReload.pull
    const harness = yield* Cell.acquire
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

// oxlint-disable-next-line ren/no-comments -- A chat whose settings the brain already has, from a pull in the last minute or from its start, does not wait for another pull: it pulls in the background. A new chat that Ren started without them waits, since its settings come with the pull.
const pullFor = (chat: string, options: { readonly isCarried?: boolean } = {}) =>
  Effect.gen(function* () {
    const hotReload = yield* HotReload.Service
    const settings = yield* ChatSettings.Service
    const activity = yield* Cell.Activity
    const last = yield* Ref.get(activity.pulledAt)
    const now = yield* DateTime.now
    const isKnown = (yield* settings.chats).some((each) => each.id === chat)
    const isFresh = Option.exists(last, (at) => DateTime.toEpochMillis(now) - DateTime.toEpochMillis(at) < 60_000)
    if (isKnown && (isFresh || options.isCarried)) return yield* hotReload.push
    yield* hotReload.pull
  })

const keepHostToken = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest
  const token = request.headers[hostTokenHeader]
  if (!token) return
  const store = yield* ModelStore.Service
  yield* store.keepHostToken(token)
})

export const handlers = HttpApiBuilder.group(BrainApi, "brain", (group) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<Services>()
    const handle = <A, E>(effect: Effect.Effect<A, E, Services | Scope.Scope>) =>
      keepHostToken.pipe(Effect.andThen(Preconnect.run), Effect.andThen(effect), Effect.scoped, Effect.provide(context))
    return group
      .handle("brain.start", (request) =>
        handle(
          Effect.gen(function* () {
            yield* admitted
            const restore = yield* Restore.Service
            const carried = request.payload.settings
            if (carried)
              yield* Effect.flatMap(ChatSettings.Service, (settings) => settings.adopt(carried.layers, carried.chat))
            // oxlint-disable-next-line ren/no-comments -- The restore does not wait for the pull: a starting chat takes its settings from the start, and a restored chat with no settings pulls them itself. A chat Ren holds nothing of has nothing to restore.
            yield* Effect.zip(
              pullFor(request.payload.sessionId, { isCarried: Boolean(carried) }).pipe(
                Effect.andThen(configured({ pulled: true })),
              ),
              (request.payload.isNew
                ? Effect.void
                : restore.ensure(request.payload.sessionId, { isStarting: true })
              ).pipe(
                Effect.catchTag("Restore.Unavailable", (error) =>
                  Effect.fail(
                    new SyncUnavailableError({ message: `Ren could not restore the chat: ${error.message}` }),
                  ),
                ),
              ),
              { concurrent: true },
            )
            const harness = yield* Cell.acquire
            return yield* harness.start(request.payload)
          }),
        ),
      )
      .handle("brain.send", (request) =>
        handle(
          Effect.gen(function* () {
            yield* admitted
            const restore = yield* Restore.Service
            yield* Effect.zip(
              pullFor(request.params.id).pipe(Effect.andThen(configured({ pulled: true }))),
              restore
                .ensure(request.params.id)
                .pipe(
                  Effect.catchTag("Restore.Unavailable", (error) =>
                    Effect.fail(
                      new SyncUnavailableError({ message: `Ren could not restore the chat: ${error.message}` }),
                    ),
                  ),
                ),
              { concurrent: true },
            )
            const harness = yield* Cell.acquire
            return yield* harness.send({ ...request.payload, sessionId: request.params.id })
          }),
        ),
      )
      .handle("brain.setModel", (request) =>
        handle(
          Effect.gen(function* () {
            yield* configured()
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
            const harness = yield* Cell.acquire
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
            // oxlint-disable-next-line ren/no-comments -- Ren marks the brain ready when this answers. The pull comes first, so a chat Ren deleted is gone before then; the model refresh and the sync run in the background.
            yield* Effect.gen(function* () {
              const opened = yield* harness.getIfOpen
              if (Option.isSome(opened)) yield* opened.value.refreshModels
              yield* sync.flush
            }).pipe(Effect.withErrorReporting, Effect.forkDetach)
          }),
        ),
      )
      .handle("brain.pull", () =>
        handle(
          Effect.gen(function* () {
            const hotReload = yield* HotReload.Service
            yield* hotReload.push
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
            yield* fence.close("The space is shutting down. Send the message again when it has finished.")
            const opened = yield* harness.getIfOpen
            if (Option.isSome(opened))
              yield* Effect.forEach(
                yield* opened.value.sessions,
                (session) => (session.active ? session.interrupt : Effect.void),
                { discard: true },
              )
            const drained = yield* sync.flush.pipe(
              Effect.timeout(stopWithin),
              Effect.orElseSucceed(() => false),
            )
            yield* fence.retire("The space was shut down")
            return { drained }
          }),
        ),
      )
      .handle("brain.state", () => handle(Cell.state))
  }),
)

export const layer = Layer.effect(
  Cell.BrainRoutes,
  Effect.gen(function* () {
    const app = yield* HttpRouter.toHttpEffect(
      HttpApiBuilder.layer(BrainApi).pipe(Layer.provide(handlers), Layer.provide(HttpServer.layerServices)),
    )
    const context = yield* Effect.context<Services>()
    return Cell.BrainRoutes.of({
      owns,
      fetch: HttpEffect.toWebHandlerWith<Services, HttpServerRequest.HttpServerRequest | Scope.Scope>(context)(app),
    })
  }),
)
