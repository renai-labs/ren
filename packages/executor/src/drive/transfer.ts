export * as DriveTransfer from "./transfer.js"

import { DriveApi } from "@ren/hand-api/drive-api"
import { Drive } from "@ren/schema/drive"
import { Duration, Effect, Stream } from "effect"
import { constants } from "node:fs"
import { open, rm } from "node:fs/promises"
import http from "node:http"
import https from "node:https"
import { DriveDisk } from "./disk.js"

type Reason = DriveApi.TransferFailedError["reason"]

const stallAfter = Duration.seconds(60)

const chunkBytes = 256 * 1024

const failure = (path: string, reason: Reason, message: string) =>
  new DriveApi.TransferFailedError({ path, reason, message })

const full = new Set(["ENOSPC", "EDQUOT"])

// oxlint-disable-next-line ren/no-comments -- Never the message of the cause: it can have the link, and whoever has the link has the file.
export const failed = (path: string, message: string) => (cause: unknown) => {
  if (cause instanceof DriveApi.TransferFailedError) return cause
  if (cause instanceof DriveDisk.Refused) return failure(path, "failed", cause.message)
  if (full.has(DriveDisk.codeOf(cause))) return failure(path, "noSpace", "The disk of this device is full.")
  return failure(path, "failed", message)
}

const refused = (path: string, status: number) => {
  if (status === 401 || status === 403) return failure(path, "linkExpired", "The link to the file has expired.")
  if (status === 404) return failure(path, "failed", "The file is no longer in the drive.")
  if (status === 409 || status === 412) return failure(path, "changed", "Somebody else changed the file in the drive.")
  if (status === 413) return failure(path, "tooLarge", "The file is too large for the drive.")
  return failure(path, "failed", `The storage answered ${status}.`)
}

export const tagOf = (header: string | null | undefined) => (header ?? "").replace(/^W\//u, "").replaceAll('"', "")

export interface Downloaded {
  readonly file: string
  readonly sha256: string
  readonly tag: string
}

// oxlint-disable-next-line ren/no-comments -- Writes the whole file under another name. The caller gives it its real name only after that, so nobody reads half a file.
export const download = (input: {
  readonly path: string
  readonly link: DriveApi.Link
  readonly to: string
}): Effect.Effect<Downloaded, DriveApi.TransferFailedError> => {
  const lost = failed(input.path, "The connection broke during the download.")
  const stalled = () => failure(input.path, "failed", "The download stopped.")
  return Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: (signal) => fetch(input.link.url, { headers: input.link.headers ?? {}, signal }),
      catch: lost,
    }).pipe(Effect.timeoutOrElse({ duration: stallAfter, orElse: () => Effect.fail(stalled()) }))
    if (!response.ok) return yield* refused(input.path, response.status)
    const expected = Number(response.headers.get("content-length") ?? Number.NaN)
    if (expected > Drive.maxFileBytes) return yield* failure(input.path, "tooLarge", "The file is larger than 100 MiB.")
    const sha256 = new Bun.CryptoHasher("sha256")
    const handle = yield* Effect.acquireRelease(
      Effect.tryPromise({ try: () => open(input.to, "wx", 0o644), catch: lost }),
      (file) => Effect.promise(() => file.close().catch(() => undefined)),
    )
    const total = { bytes: 0 }
    const body = response.body
    if (body)
      yield* Stream.fromReadableStream({ evaluate: () => body, onError: lost }).pipe(
        Stream.timeoutOrElse({ duration: stallAfter, orElse: () => Stream.fail(stalled()) }),
        Stream.runForEach((bytes) =>
          Effect.tryPromise({
            try: async () => {
              total.bytes += bytes.length
              if (total.bytes > Drive.maxFileBytes)
                throw failure(input.path, "tooLarge", "The file is larger than 100 MiB.")
              sha256.update(bytes)
              await handle.writeFile(bytes)
            },
            catch: lost,
          }),
        ),
      )
    if (!Number.isNaN(expected) && total.bytes !== expected)
      return yield* failure(input.path, "failed", "The download ended before the end of the file.")
    yield* Effect.tryPromise({ try: () => handle.sync(), catch: lost })
    return { file: input.to, sha256: sha256.digest("hex"), tag: tagOf(response.headers.get("etag")) }
  }).pipe(
    Effect.scoped,
    Effect.onError(() => Effect.promise(() => rm(input.to, { force: true }))),
  )
}

const send = (
  link: DriveApi.Link,
  sizeBytes: number,
  signal: AbortSignal,
  write: (send: (bytes: Uint8Array) => Promise<void>) => Promise<void>,
) =>
  new Promise<{ readonly status: number; readonly tag: string }>((resolve, reject) => {
    const url = new URL(link.url)
    const request = (url.protocol === "https:" ? https : http).request(
      url,
      {
        method: "PUT",
        headers: { ...link.headers, "content-length": sizeBytes },
        signal,
        timeout: Duration.toMillis(stallAfter),
      },
      (response) => {
        response.resume()
        response.once("end", () => resolve({ status: response.statusCode ?? 0, tag: tagOf(response.headers.etag) }))
        response.once("error", reject)
      },
    )
    request.once("error", reject)
    request.once("timeout", () => request.destroy(new Error("The upload stopped.")))
    write(
      (bytes) => new Promise((sent, broken) => request.write(bytes, (error) => (error ? broken(error) : sent()))),
    ).then(
      () => request.end(),
      (cause: unknown) => {
        request.destroy()
        reject(cause instanceof Error ? cause : new Error("The file could not be read."))
      },
    )
  })

// oxlint-disable-next-line ren/no-comments -- Sends exactly the version that `sha256` names. The last bytes go out only when all bytes had that hash, and the storage drops an upload that is too short. So a file that a program writes at this moment never arrives half new and half old.
export const upload = (input: {
  readonly path: string
  readonly link: DriveApi.Link
  readonly from: string
  readonly sha256: string
  readonly sizeBytes: number
}): Effect.Effect<string, DriveApi.TransferFailedError> =>
  Effect.tryPromise({
    try: async (signal) => {
      const changed = () => failure(input.path, "changed", "The file changed on this device during the upload.")
      await using handle = await open(input.from, constants.O_RDONLY | constants.O_NOFOLLOW).catch((cause: unknown) => {
        if (["ENOENT", "ELOOP", "ENOTDIR"].includes(DriveDisk.codeOf(cause))) throw changed()
        throw cause
      })
      const answer = await send(input.link, input.sizeBytes, signal, async (write) => {
        const sha256 = new Bun.CryptoHasher("sha256")
        for (let offset = 0; offset < input.sizeBytes;) {
          const buffer = new Uint8Array(Math.min(chunkBytes, input.sizeBytes - offset))
          // oxlint-disable-next-line no-await-in-loop -- The bytes of one file are sent in order.
          const read = await handle.read(buffer, 0, buffer.length, offset)
          if (read.bytesRead === 0) throw changed()
          const bytes = buffer.subarray(0, read.bytesRead)
          offset += read.bytesRead
          sha256.update(bytes)
          if (offset === input.sizeBytes && sha256.digest("hex") !== input.sha256) throw changed()
          // oxlint-disable-next-line no-await-in-loop -- As above.
          await write(bytes)
        }
      })
      if (answer.status < 200 || answer.status > 299) throw refused(input.path, answer.status)
      return answer.tag
    },
    catch: failed(input.path, "The connection broke during the upload."),
  })
