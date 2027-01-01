export * as Storage from "./storage.js"

import type { SessionFilesApi } from "@ren/hand-api/session-files-api"
import { Effect, Stream } from "effect"
import { Failure } from "./failure.js"

export const linkExpired = "linkExpired"

// oxlint-disable-next-line ren/no-comments -- The storage is away. It says nothing about the files or about this machine.
export const isAway = "storageIsAway"

const refusals = new Set([401, 403, 404, 410])

// oxlint-disable-next-line ren/no-comments -- The link is a secret, so no error has the text of fetch: only its code and the status.
const ask = (link: SessionFilesApi.Link, request: BunFetchRequestInit) =>
  Effect.tryPromise({
    try: (signal) => fetch(link.url, { ...request, signal }),
    catch: (cause) =>
      new Failure.Failed({
        message: `Ren’s storage did not answer: ${Failure.codeOf(cause) ?? "no connection"}`,
        code: isAway,
      }),
  }).pipe(
    Effect.flatMap((response) =>
      response.ok
        ? Effect.succeed(response)
        : Effect.promise(async () => response.body?.cancel()).pipe(
            Effect.andThen(
              Effect.fail(
                refusals.has(response.status)
                  ? new Failure.Failed({ message: "The link to Ren’s storage has expired", code: linkExpired })
                  : new Failure.Failed({ message: `Ren’s storage answered ${response.status}`, code: isAway }),
              ),
            ),
          ),
    ),
  )

// oxlint-disable-next-line ren/no-comments -- A storage link takes no upload without a length, so the header says it for a stream.
export const upload = (link: SessionFilesApi.Link, path: string, sizeBytes: number) =>
  Effect.flatMap(
    ask(link, {
      method: "PUT",
      headers: { ...link.headers, "content-length": String(sizeBytes) },
      body: Bun.file(path).stream(),
    }),
    (response) => Effect.promise(async () => response.body?.cancel()),
  )

export const download = (link: SessionFilesApi.Link, freeBytes: number) =>
  Stream.unwrap(
    Effect.map(ask(link, { headers: link.headers ?? {} }), (response) => {
      if (Number(response.headers.get("content-length") ?? "0") > freeBytes)
        return Stream.fail(new Failure.Failed({ message: "The disk has no space for the files", code: "ENOSPC" }))
      return response.body
        ? Stream.fromReadableStream<Uint8Array, Failure.Failed>({
            evaluate: () => response.body ?? new ReadableStream(),
            onError: () => new Failure.Failed({ message: "The download from Ren’s storage stopped", code: isAway }),
          })
        : Stream.empty
    }),
  )
