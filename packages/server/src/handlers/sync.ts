import { CallingBrain } from "@ren/brain-api/ren-api"
import { SyncApi } from "@ren/brain-api/sync-api"
import { Brains } from "@ren/core/brains"
import { SessionSync } from "@ren/core/session-sync"
import { Effect } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

export const SyncHandler = HttpApiBuilder.group(SyncApi, "sync", (handlers) =>
  Effect.gen(function* () {
    const sync = yield* SessionSync.Service
    const brains = yield* Brains.Service
    return handlers
      .handle("sync.checkpoints", () =>
        Effect.gen(function* () {
          return { sessions: yield* sync.checkpoints(yield* CallingBrain) }
        }),
      )
      .handle("sync.startUpload", (request) =>
        Effect.gen(function* () {
          return { upload: yield* sync.startUpload(yield* CallingBrain, request.params.id, request.payload) }
        }),
      )
      .handle("sync.uploadMessages", (request) =>
        Effect.gen(function* () {
          yield* sync.uploadMessages(
            yield* CallingBrain,
            request.params.id,
            request.params.upload,
            request.payload.messages,
          )
        }),
      )
      .handle("sync.commit", (request) =>
        Effect.gen(function* () {
          yield* sync.commit(yield* CallingBrain, request.params.id, request.params.upload, request.payload)
        }),
      )
      .handle("sync.restore", (request) =>
        Effect.gen(function* () {
          const caller = yield* CallingBrain
          return {
            chats: yield* sync.restore(caller, request.payload.sessionId, (chat) => brains.directoryOf(caller, chat)),
          }
        }).pipe(
          Effect.catchTag("MachineRows.Contended", () => Effect.succeed(HttpServerResponse.empty({ status: 503 }))),
        ),
      )
      .handle("sync.messages", (request) =>
        Effect.gen(function* () {
          const query = request.query
          return yield* sync.messages(yield* CallingBrain, request.params.id, {
            limit: query.limit,
            ...("afterSeq" in query && "afterId" in query && { after: { seq: query.afterSeq, id: query.afterId } }),
          })
        }),
      )
  }),
)
