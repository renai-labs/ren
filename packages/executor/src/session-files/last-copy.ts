export * as LastCopy from "./last-copy.js"

import type { SessionFilesApi } from "@ren/hand-api/session-files-api"
import { SessionFiles } from "@ren/schema/session-files"
import { Effect, Schema } from "effect"
import { lstat, mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { Archive } from "./archive.js"
import { Failure } from "./failure.js"
import { Storage } from "./storage.js"

export interface Wanted {
  readonly source: string
  // oxlint-disable-next-line ren/no-comments -- Relative to the chat's folder. A repository can have begun or gone since the last copy, so only this path says which file it is.
  readonly name: string
}

export interface Whole {
  readonly at: string
  // oxlint-disable-next-line ren/no-comments -- When this version was copied first. Null: a copy from before packs said it.
  readonly from: string | null
}

// oxlint-disable-next-line ren/no-comments -- The versions that the last copy has of some files, without those that did not stand still in that copy either.
export const read = Effect.fnUntraced(
  function* (link: SessionFilesApi.Link, directory: string, wanted: ReadonlyArray<Wanted>, maxBytes: number) {
    yield* Failure.attempt(() => mkdir(directory, { recursive: true }))
    const place = { linksWithin: directory, replaces: false }
    const files = new Set(wanted.map((each) => `files/${each.name}`))
    yield* Archive.extract(
      Storage.download(link, maxBytes).pipe(Archive.decompress),
      { ...place, folder: directory },
      () => Effect.void,
      (path) => path === "manifest.json" || files.has(path) || /^repositories\/\d+\/changes\.tar$/u.test(path),
    )
    const manifest = yield* Failure.attempt(() => readFile(join(directory, "manifest.json"), "utf8")).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(SessionFiles.PackFormat))),
      Effect.mapError(() => new Failure.Failed({ message: "The last copy has no manifest" })),
    )
    const inRepositories = yield* Effect.forEach(
      manifest.repositories,
      Effect.fnUntraced(function* (repository, index) {
        const folder = join(directory, `changes-${index}`)
        const start = repository.path === "." ? "" : `${repository.path}/`
        const paths = new Map(
          wanted.flatMap((each) =>
            each.name.startsWith(start) ? [[each.name.slice(start.length), each.name] as const] : [],
          ),
        )
        if (paths.size === 0) return []
        yield* Failure.attempt(() => mkdir(folder))
        yield* Archive.extract(
          Archive.read(join(directory, "repositories", String(index), "changes.tar")),
          { ...place, folder },
          () => Effect.void,
          (path) => paths.has(path),
        )
        return [...paths].map(([path, name]) => ({ name, at: join(folder, path) }))
      }),
    )
    const torn = new Set(manifest.changed)
    const older = new Map((manifest.older ?? []).map((each) => [each.path, each.from]))
    const places = Map.groupBy(
      [
        ...wanted.map((each) => ({ name: each.name, at: join(directory, "files", each.name) })),
        ...inRepositories.flat(),
      ],
      (each) => each.name,
    )
    const isFile = (path: string) =>
      Failure.attempt(() => lstat(path)).pipe(
        Effect.map((stats) => stats.isFile()),
        Effect.orElseSucceed(() => false),
      )
    const found = yield* Effect.forEach(
      wanted.filter((each) => !torn.has(each.name)),
      Effect.fnUntraced(function* (each) {
        const [whole] = yield* Effect.filter(places.get(each.name) ?? [], (place) => isFile(place.at))
        const from = older.get(each.name) ?? manifest.madeAt ?? null
        return whole ? [[each.source, { at: whole.at, from } satisfies Whole] as const] : []
      }),
    )
    return new Map<string, Whole>(found.flat())
  },
  Effect.catchTag("UnpackFailedError", (error) => Effect.fail(new Failure.Failed({ message: error.message }))),
)
