export * as Archive from "./archive.js"

import type { SessionFilesApi } from "@ren/hand-api/session-files-api"
import { Effect, Predicate, Stream } from "effect"
import { Tar } from "effect/encoding"
import { constants, type FileHandle, lstat, open, rm, symlink } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { Failure } from "./failure.js"
import { Folder } from "./folder.js"

const unreadable = (cause: unknown) => {
  if (cause instanceof Failure.Failed) return cause
  const code = Failure.codeOf(cause)
  return new Failure.Failed({ message: cause instanceof Error ? cause.message : String(cause), ...(code && { code }) })
}

export const read = (path: string, length?: number) =>
  Stream.unwrap(
    Effect.acquireRelease(
      Failure.attempt(() => open(path, constants.O_RDONLY | constants.O_NOFOLLOW)),
      (handle) => Effect.promise(() => handle.close()),
    ).pipe(
      Effect.map((handle) =>
        Stream.fromAsyncIterable<Uint8Array, Failure.Failed>(
          handle.createReadStream({ autoClose: false, ...(length && { end: length - 1 }) }),
          unreadable,
        ),
      ),
    ),
  )

export const file = Effect.fnUntraced(function* (path: string, source: string) {
  const size = (yield* Failure.attempt(() => lstat(source))).size
  return Tar.fileStream(path, size, size === 0 ? Stream.empty : read(source, size))
})

export interface Reading {
  // oxlint-disable-next-line ren/no-comments -- The files that something wrote to since the survey. Each is in the archive, but perhaps with bytes of two versions.
  readonly unsettled: Set<string>
  // oxlint-disable-next-line ren/no-comments -- The files that were gone. They are not in the archive.
  readonly gone: Set<string>
  // oxlint-disable-next-line ren/no-comments -- The files that did not stand still before, each with the copy that goes into the archive for it. Null: it goes without this file.
  readonly copies: ReadonlyMap<string, string | null>
}

export const isGone = (failure: Failure.Failed) => failure.code === "ENOENT"

const zeros = (length: number) =>
  Stream.unfold(length, (left) =>
    Effect.succeed(left > 0 ? ([new Uint8Array(Math.min(left, 65_536)), left - 65_536] as const) : undefined),
  )

// oxlint-disable-next-line ren/no-comments -- Exactly the bytes that the header of the archive has said. What is missing is filled up, and the file counts as unsettled.
const readSettled = (entry: Folder.Entry, reading: Reading) =>
  Stream.unwrap(
    Effect.acquireRelease(
      Failure.attempt(() => open(entry.source, constants.O_RDONLY | constants.O_NOFOLLOW)),
      (handle) => Effect.promise(() => handle.close()),
    ).pipe(
      Effect.map((handle) => {
        const progress = { bytes: 0 }
        const bytes = Stream.fromAsyncIterable<Uint8Array, Failure.Failed>(
          handle.createReadStream({ autoClose: false, end: entry.size - 1 }),
          unreadable,
        ).pipe(
          Stream.tap((chunk) =>
            Effect.sync(() => {
              progress.bytes += chunk.length
            }),
          ),
        )
        const rest = Failure.attempt(() => handle.stat({ bigint: true })).pipe(
          Effect.map((stats) => {
            if (Folder.versionOf(stats) !== entry.version) reading.unsettled.add(entry.source)
            return zeros(entry.size - progress.bytes)
          }),
          Stream.unwrap,
        )
        return Stream.concat(bytes, rest)
      }),
      Effect.catchIf(isGone, () =>
        Effect.sync(() => {
          reading.unsettled.add(entry.source)
          return zeros(entry.size)
        }),
      ),
    ),
  )

// oxlint-disable-next-line ren/no-comments -- A program can write to the folder while it is packed. The caller learns of it, and decides if the archive is good.
export const entriesOf = Effect.fnUntraced(function* (prefix: string, entry: Folder.Entry, reading: Reading) {
  const path = `${prefix}${entry.path}`
  if (entry.target) return [Tar.symlink(path, entry.target)]
  const copy = reading.copies.get(entry.source)
  if (Predicate.isNull(copy)) return []
  return yield* Effect.gen(function* () {
    if (copy) {
      const copied = yield* file(path, copy)
      return [{ ...copied, header: { ...copied.header, mode: entry.mode } }]
    }
    const stats = yield* Failure.attempt(() => lstat(entry.source, { bigint: true }))
    if (Folder.versionOf(stats) !== entry.version) reading.unsettled.add(entry.source)
    const found = Tar.fileStream(path, entry.size, entry.size === 0 ? Stream.empty : readSettled(entry, reading))
    return [{ ...found, header: { ...found.header, mode: entry.mode } }]
  }).pipe(
    Effect.catchIf(isGone, () =>
      Effect.sync(() => {
        reading.gone.add(entry.source)
        return []
      }),
    ),
  )
})

export const encode = (entries: Stream.Stream<Tar.Entry<Failure.Failed>, Failure.Failed>) =>
  entries.pipe(
    Stream.pipeThroughChannel(Tar.encode<Failure.Failed, unknown, Tar.Entry<Failure.Failed>>()),
    Stream.mapError((error) =>
      Tar.isTarError(error)
        ? new Failure.Failed({ message: `A file changed while it was packed: ${error.message}` })
        : error,
    ),
  )

const through =
  (format: { readonly readable: ReadableStream<Uint8Array>; readonly writable: WritableStream }) =>
  <E>(bytes: Stream.Stream<Uint8Array, E>) =>
    Stream.fromReadableStream({
      evaluate: () => Stream.toReadableStream(bytes).pipeThrough(format),
      onError: unreadable,
    })

export const compress = <E>(bytes: Stream.Stream<Uint8Array, E>) => through(new CompressionStream("gzip"))(bytes)

export const decompress = <E>(bytes: Stream.Stream<Uint8Array, E>) => through(new DecompressionStream("gzip"))(bytes)

const maxMegabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`

// oxlint-disable-next-line ren/no-comments -- A small archive can hold a file that fills the disk.
export const atMost = (maxBytes: number) => (bytes: Stream.Stream<Uint8Array, Failure.Failed>) =>
  bytes.pipe(
    Stream.mapAccum(
      () => 0,
      (total, chunk) => [total + chunk.length, [{ total: total + chunk.length, chunk }]] as const,
    ),
    Stream.mapEffect((each) =>
      each.total > maxBytes
        ? Effect.fail(new Failure.Failed({ message: `The files are more than ${maxMegabytes(maxBytes)}` }))
        : Effect.succeed(each.chunk),
    ),
  )

const writeAll = <E>(handle: FileHandle, bytes: Stream.Stream<Uint8Array, E>) =>
  Stream.runForEach(bytes, (chunk) => Failure.attempt(() => handle.writeFile(chunk)))

const opened = (path: string, mode?: number) =>
  Effect.acquireRelease(
    Failure.attempt(() => open(path, "wx", mode)),
    (handle) => Effect.promise(() => handle.close()),
  )

export const save = <E>(path: string, bytes: Stream.Stream<Uint8Array, E>) =>
  Effect.scoped(Effect.flatMap(opened(path), (handle) => writeAll(handle, bytes)))

export interface Place {
  readonly folder: string
  readonly linksWithin: string
  readonly replaces: boolean
}

// oxlint-disable-next-line ren/no-comments -- The archive comes from another machine. Only files and links go in, below the folder, and a link must point into the chat's folder.
const put = (place: Place, entry: Tar.Entry<Tar.TarError | Failure.Failed>) =>
  Effect.gen(function* () {
    const path = entry.header.path
    yield* Folder.check(path)
    if (entry.header.type !== "File" && entry.header.type !== "Symlink")
      return yield* Folder.refused(path, "it is no file and no link")
    const target = entry.header.linkTarget ?? ""
    const destination = join(place.folder, path)
    if (entry.header.type === "Symlink" && !Folder.isInside(place.linksWithin, resolve(dirname(destination), target)))
      return yield* Folder.refused(path, "it is a link that points out of the folder")
    yield* Folder.makeParents(place.folder, path)
    if (place.replaces) yield* Failure.attempt(() => rm(destination, { force: true }))
    if (entry.header.type === "Symlink") return yield* Failure.attempt(() => symlink(target, destination))
    const handle = yield* opened(destination, entry.header.mode & 0o777)
    yield* writeAll(handle, entry.body)
  }).pipe(Effect.scoped)

const decode = (bytes: Stream.Stream<Uint8Array, Failure.Failed>) =>
  bytes.pipe(Stream.pipeThroughChannel(Tar.decode<Failure.Failed>()))

const damaged = (error: Tar.TarError) =>
  Effect.fail(new Failure.Failed({ message: `The archive is damaged: ${error.message}` }))

export const extract = (
  bytes: Stream.Stream<Uint8Array, Failure.Failed>,
  place: Place,
  check: (path: string) => Effect.Effect<void, Failure.Failed | SessionFilesApi.UnpackFailedError>,
  isWanted: (path: string) => boolean = () => true,
) =>
  decode(bytes).pipe(
    Stream.filter((entry) => isWanted(entry.header.path)),
    Stream.runForEach((entry) => Effect.andThen(check(entry.header.path), put(place, entry))),
    Effect.catchTag("TarError", damaged),
  )

export const pathsOf = (bytes: Stream.Stream<Uint8Array, Failure.Failed>) =>
  decode(bytes).pipe(
    Stream.map((entry) => entry.header.path),
    Stream.runCollect,
    Effect.catchTag("TarError", damaged),
  )
