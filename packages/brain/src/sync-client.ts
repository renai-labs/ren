export * as SyncClient from "./sync-client.js"

import { OpenCodeSync } from "@ren/opencode-transcript/opencode-sync"
import { SyncApi } from "@ren/brain-api/sync-api"
import { Duration, Effect, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"

// oxlint-disable-next-line ren/no-comments -- Long enough for the largest body that Ren takes on a slow line.
export const renAnswersWithin = Duration.seconds(30)

const remoteError = (error: { readonly message: string }) => new OpenCodeSync.RemoteError({ message: error.message })

export const make = Effect.fn("SyncClient.make")(function* (url: string, token: Effect.Effect<string>) {
  const http = yield* HttpClient.HttpClient
  const client = yield* HttpApiClient.makeWith(SyncApi, {
    baseUrl: url,
    httpClient: HttpClient.mapRequestEffect(http, (request) =>
      Effect.map(token, (value) => HttpClientRequest.bearerToken(request, value)),
    ),
  })
  const sync = client.sync
  const limited = Effect.timeout(renAnswersWithin)
  return {
    checkpoints: sync["sync.checkpoints"]().pipe(
      limited,
      Effect.map((body) => body.sessions),
      Effect.mapError(remoteError),
    ),
    startUpload: (id, parentId, base?) =>
      sync["sync.startUpload"]({
        params: { id },
        payload: { harness: "opencode", parentId, ...(base && { base }) },
      }).pipe(
        limited,
        Effect.map((body) => body.upload),
        Effect.catchTag("ForbiddenError", (error) => Effect.fail(new OpenCodeSync.Refused({ message: error.message }))),
        Effect.mapError((error) => (error._tag === "OpenCodeSync.Refused" ? error : remoteError(error))),
      ),
    uploadMessages: (upload, messages) =>
      sync["sync.uploadMessages"]({ params: upload, payload: { messages } }).pipe(
        limited,
        Effect.mapError(remoteError),
      ),
    commit: (upload, input) =>
      sync["sync.commit"]({ params: upload, payload: input }).pipe(limited, Effect.mapError(remoteError)),
    restore: (sessionId) =>
      sync["sync.restore"]({ payload: { sessionId } }).pipe(
        limited,
        Effect.map((body) => body.chats),
        Effect.mapError((error) =>
          Schema.isSchemaError(error)
            ? new OpenCodeSync.RemoteError({ message: error.message, isIncompatible: true })
            : remoteError(error),
        ),
      ),
    messages: (id, after, limit) =>
      sync["sync.messages"]({
        params: { id },
        query: { limit, ...(after && { afterSeq: after.seq, afterId: after.id }) },
      }).pipe(limited, Effect.mapError(remoteError)),
  } satisfies OpenCodeSync.Remote
})
