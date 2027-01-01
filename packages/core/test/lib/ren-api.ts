export * as RenApiTest from "./ren-api.js"

import {
  ArtifactConflictError,
  ArtifactFailedError,
  ArtifactInvalidError,
  ArtifactNotFoundError,
  legacyHandError,
  LinkRefusedError,
  MoveRefusedError,
} from "@ren/brain-api/errors"
import { FilesApi } from "@ren/brain-api/files-api"
import { CallingBrain, RenApi } from "@ren/brain-api/ren-api"
import { SyncApi } from "@ren/brain-api/sync-api"
import { Effect, Layer, Option } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Artifacts } from "../../src/artifacts.js"
import { Brains } from "../../src/brains.js"
import { SessionSync } from "../../src/session-sync.js"

export type Around = <A, E, R>(endpoint: string, effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>

const noDevice = new FilesApi.LinkRefusedError({
  reason: "notAllowed",
  message: "This chat has no device that this space can use.",
})

const handlers = (around: Around) =>
  Layer.mergeAll(
    HttpApiBuilder.group(RenApi, "models", (group) =>
      Effect.map(Brains.Service, (brain) =>
        group.handle("models.refresh", () =>
          around("models.refresh", Effect.flatMap(CallingBrain, brain.refreshModels)),
        ),
      ),
    ),
    HttpApiBuilder.group(RenApi, "hands", (group) =>
      Effect.map(Brains.Service, (brain) =>
        group
          .handle("hands.access", (request) =>
            around(
              "hands.access",
              Effect.flatMap(CallingBrain, (caller) =>
                brain.accessHand(caller, request.params.id, {
                  unreachable: request.query.unreachable === "true",
                  features: request.query.features?.split(",") ?? [],
                }),
              ),
            ),
          )
          .handle("hands.offers", () => Effect.succeed([]))
          .handle("hands.move", () =>
            Effect.fail(new MoveRefusedError({ message: "This Ren moves no chats", reason: "notInMenu" })),
          )
          .handle("hands.renew", (request) =>
            around(
              "hands.renew",
              Effect.flatMap(CallingBrain, (caller) => brain.renewHand(caller, request.params.id)).pipe(
                Effect.catchTag("MachineRows.Contended", () =>
                  Effect.succeed(HttpServerResponse.empty({ status: 503 })),
                ),
              ),
            ),
          )
          .handle("environments.access", (request) =>
            around(
              "environments.access",
              Effect.flatMap(CallingBrain, (caller) =>
                brain.accessHand(caller, request.params.id, { unreachable: request.query.unreachable === "true" }),
              ).pipe(Effect.mapError(legacyHandError)),
            ),
          )
          .handle("environments.release", (request) =>
            around(
              "environments.release",
              Effect.flatMap(CallingBrain, (caller) => brain.renewHand(caller, request.params.id)).pipe(
                Effect.catchTag("MachineRows.Contended", () =>
                  Effect.succeed(HttpServerResponse.empty({ status: 503 })),
                ),
              ),
            ),
          ),
      ),
    ),
    HttpApiBuilder.group(RenApi, "artifacts", (group) =>
      Effect.map(Effect.serviceOption(Artifacts.Service), (found) => {
        const artifacts = Option.getOrElse(found, (): Artifacts.Interface => {
          const none = Effect.die(new Error("This test serves no artifacts"))
          return {
            upload: () => none,
            deploy: () => none,
            status: () => none,
            read: () => none,
            download: () => none,
            stop: () => none,
            list: () => none,
            get: () => none,
            update: () => none,
            archive: () => none,
          }
        })
        const failed = (error: { readonly message: string }) => new ArtifactFailedError({ message: error.message })
        return group
          .handle("artifacts.upload", (request) =>
            Effect.flatMap(CallingBrain, (caller) => artifacts.upload(caller, request.params.id)).pipe(
              Effect.catchTags({
                "Primitive.NotFound": (error) => Effect.fail(new ArtifactNotFoundError({ message: error.message })),
                "Primitive.Conflict": (error) => Effect.fail(new ArtifactConflictError({ message: error.message })),
                "Artifacts.Failed": (error) => Effect.fail(failed(error)),
              }),
            ),
          )
          .handle("artifacts.download", (request) =>
            Effect.flatMap(CallingBrain, (caller) => artifacts.download(caller, request.params.id)).pipe(
              Effect.mapError((error) =>
                error._tag === "Primitive.NotFound"
                  ? new ArtifactNotFoundError({ message: error.message })
                  : failed(error),
              ),
            ),
          )
          .handle("artifacts.status", (request) =>
            Effect.flatMap(CallingBrain, (caller) =>
              artifacts.status(caller, request.params.id, request.params.deploymentId),
            ).pipe(Effect.mapError((error) => new ArtifactNotFoundError({ message: error.message }))),
          )
          .handle("artifacts.deploy", (request) =>
            Effect.flatMap(CallingBrain, (caller) => artifacts.deploy(caller, request.params.id, request.payload)).pipe(
              Effect.catchTags({
                "Primitive.NotFound": (error) => Effect.fail(new ArtifactNotFoundError({ message: error.message })),
                "Primitive.Conflict": (error) => Effect.fail(new ArtifactConflictError({ message: error.message })),
                "Primitive.Invalid": (error) => Effect.fail(new ArtifactInvalidError({ message: error.message })),
              }),
            ),
          )
          .handle("artifacts.read", (request) =>
            Effect.flatMap(CallingBrain, (caller) => artifacts.read(caller, request.params.id)).pipe(
              Effect.mapError((error) => new ArtifactNotFoundError({ message: error.message })),
            ),
          )
          .handle("artifacts.stop", (request) =>
            Effect.flatMap(CallingBrain, (caller) => artifacts.stop(caller, request.params.id, request.query)).pipe(
              Effect.catchTags({
                "Primitive.NotFound": (error) => Effect.fail(new ArtifactNotFoundError({ message: error.message })),
                "Primitive.Conflict": (error) => Effect.fail(new ArtifactConflictError({ message: error.message })),
                "Primitive.Invalid": (error) => Effect.fail(new ArtifactInvalidError({ message: error.message })),
              }),
            ),
          )
      }),
    ),
    HttpApiBuilder.group(RenApi, "files", (group) =>
      Effect.succeed(
        group
          .handle("files.list", () => Effect.fail(noDevice))
          .handle("files.link", () => Effect.fail(noDevice))
          .handle("files.remove", () => Effect.fail(noDevice)),
      ),
    ),
    HttpApiBuilder.group(RenApi, "checkpoints", (group) =>
      Effect.succeed(
        group
          .handle("checkpoints.start", () =>
            Effect.fail(new LinkRefusedError({ message: "This Ren keeps no copies", reason: "notAllowed" })),
          )
          .handle("checkpoints.finish", () => Effect.void),
      ),
    ),
    HttpApiBuilder.group(RenApi, "token", (group) =>
      Effect.map(Brains.Service, (brain) =>
        group.handle("token.refresh", () =>
          around("token.refresh", Effect.flatMap(CallingBrain, brain.refreshBrainToken)),
        ),
      ),
    ),
    HttpApiBuilder.group(RenApi, "pull", (group) =>
      Effect.map(Brains.Service, (brain) =>
        group.handle("pull", (request) =>
          around(
            "pull",
            Effect.flatMap(CallingBrain, (caller) => brain.pull(caller, request.payload)).pipe(
              Effect.catchTag("MachineRows.Contended", () => Effect.succeed(HttpServerResponse.empty({ status: 503 }))),
            ),
          ),
        ),
      ),
    ),
  )

const forgetful = HttpApiBuilder.group(SyncApi, "sync", (group) =>
  Effect.succeed(
    group
      .handle("sync.checkpoints", () => Effect.succeed({ sessions: [] }))
      .handle("sync.startUpload", () => Effect.succeed({ upload: 1 }))
      .handle("sync.uploadMessages", () => Effect.void)
      .handle("sync.commit", () => Effect.void)
      .handle("sync.restore", () => Effect.succeed({ chats: [] }))
      .handle("sync.messages", () => Effect.succeed({ messages: [], next: null })),
  ),
)

// oxlint-disable-next-line ren/no-comments -- Sync into Postgres, as the server's sync handler does, for tests that restore chats.
const remembering = HttpApiBuilder.group(SyncApi, "sync", (group) =>
  Effect.map(Effect.all({ sync: SessionSync.Service, brains: Brains.Service }), (services) =>
    group
      .handle("sync.checkpoints", () =>
        Effect.map(Effect.flatMap(CallingBrain, services.sync.checkpoints), (sessions) => ({ sessions })),
      )
      .handle("sync.startUpload", (request) =>
        Effect.flatMap(CallingBrain, (caller) =>
          services.sync.startUpload(caller, request.params.id, request.payload),
        ).pipe(Effect.map((upload) => ({ upload }))),
      )
      .handle("sync.uploadMessages", (request) =>
        Effect.flatMap(CallingBrain, (caller) =>
          services.sync.uploadMessages(caller, request.params.id, request.params.upload, request.payload.messages),
        ),
      )
      .handle("sync.commit", (request) =>
        Effect.flatMap(CallingBrain, (caller) =>
          services.sync.commit(caller, request.params.id, request.params.upload, request.payload),
        ),
      )
      .handle("sync.restore", (request) =>
        Effect.gen(function* () {
          const caller = yield* CallingBrain
          return {
            chats: yield* services.sync.restore(caller, request.payload.sessionId, (chat) =>
              services.brains.directoryOf(caller, chat),
            ),
          }
        }).pipe(
          Effect.catchTag("MachineRows.Contended", () => Effect.succeed(HttpServerResponse.empty({ status: 503 }))),
        ),
      )
      .handle("sync.messages", (request) =>
        Effect.flatMap(CallingBrain, (caller) =>
          services.sync.messages(caller, request.params.id, {
            limit: request.query.limit,
            ...("afterSeq" in request.query &&
              "afterId" in request.query && { after: { seq: request.query.afterSeq, id: request.query.afterId } }),
          }),
        ),
      ),
  ),
)

export const layer = (around: Around = (_endpoint, effect) => effect) =>
  Layer.mergeAll(
    HttpApiBuilder.layer(RenApi).pipe(Layer.provide(handlers(around))),
    HttpApiBuilder.layer(SyncApi).pipe(Layer.provide(forgetful)),
  ).pipe(Layer.provide(Brains.brainAuthentication))

export const layerSynced = (around: Around = (_endpoint, effect) => effect) =>
  Layer.mergeAll(
    HttpApiBuilder.layer(RenApi).pipe(Layer.provide(handlers(around))),
    HttpApiBuilder.layer(SyncApi).pipe(Layer.provide(remembering), Layer.provide(SessionSync.layer)),
  ).pipe(Layer.provide(Brains.brainAuthentication))
