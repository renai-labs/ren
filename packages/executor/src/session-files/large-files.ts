export * as LargeFiles from "./large-files.js"

import { Effect, Stream } from "effect"
import { stat } from "node:fs/promises"
import { join, resolve } from "node:path"
import { Archive } from "./archive.js"
import { Failure } from "./failure.js"
import { Folder } from "./folder.js"
import { Git } from "./git.js"

export interface LargeFile {
  readonly id: string
  readonly source: string
  readonly size: number
}

const maxPointerBytes = 1024

const pointer =
  /^([0-9a-f]{40,64}) blob \d+\nversion https:\/\/git-lfs[^\n]*\n(?:ext[^\n]*\n)*oid sha256:([0-9a-f]{64})\nsize (\d+)$/gmu

const readBlobs = Effect.fnUntraced(function* (run: Git.Run, at: Git.Options, blobs: ReadonlyArray<string>) {
  if (blobs.length === 0) return []
  const contents = yield* run(["cat-file", "--batch"], { ...at, input: blobs.map((blob) => `${blob}\n`).join("") })
  return [...contents.matchAll(pointer)].map((match) => ({
    blob: match.at(1) ?? "",
    id: match.at(2) ?? "",
    size: Number(match.at(3)),
  }))
})

// oxlint-disable-next-line ren/no-comments -- What the small blobs among these objects point to in Git LFS.
export const pointersOf = Effect.fnUntraced(function* (run: Git.Run, at: Git.Options, objects: ReadonlyArray<string>) {
  if (objects.length === 0) return []
  const types = yield* run(["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"], {
    ...at,
    input: objects.map((object) => `${object}\n`).join(""),
  })
  const small = Git.linesOf(types).flatMap((line) => {
    const [object = "", type, size] = line.split(" ")
    return type === "blob" && Number(size) < maxPointerBytes ? [object] : []
  })
  return yield* readBlobs(run, at, small)
})

export const idOf = Effect.fnUntraced(function* (path: string) {
  const hasher = new Bun.CryptoHasher("sha256")
  yield* Stream.runForEach(Archive.read(path), (chunk) => Effect.sync(() => hasher.update(chunk)))
  return hasher.digest("hex")
})

export const pathOf = (id: string) => join("lfs/objects", id.slice(0, 2), id.slice(2, 4), id)

// oxlint-disable-next-line ren/no-comments -- A commit has only the pointer of a file in Git LFS. These are the bytes that the unpushed commits and the index name and that this machine has, but not the ones of a file that moves from the folder itself.
export const find = Effect.fnUntraced(function* (
  run: Git.Run,
  at: Git.Options,
  options: {
    readonly commonDirectory: string
    readonly tips: ReadonlyArray<string>
    readonly excluded: ReadonlyArray<string>
    readonly staged: ReadonlyArray<string>
    readonly movedPointers: ReadonlySet<string>
  },
) {
  const configured = (yield* run(["config", "--get", "lfs.storage"], at).pipe(Git.orNothing)).trim()
  const storage = resolve(options.commonDirectory, configured || "lfs")
  if (!(yield* Folder.exists(join(storage, "objects")))) return []
  const objects =
    options.tips.length === 0
      ? ""
      : yield* run(["rev-list", "--objects", `--filter=blob:limit=${maxPointerBytes}`, ...options.tips, "--stdin"], {
          ...at,
          input: options.excluded.map((commit) => `^${commit}\n`).join(""),
        })
  const pointers = yield* pointersOf(
    run,
    at,
    Git.linesOf(objects).map((line) => line.split(" ").at(0) ?? ""),
  )
  const ids = new Set(
    [...options.staged, ...pointers.map((each) => each.id)].filter((id) => !options.movedPointers.has(id)),
  )
  const found = yield* Effect.forEach(ids, (id): Effect.Effect<ReadonlyArray<LargeFile>> => {
    const source = join(storage, "objects", id.slice(0, 2), id.slice(2, 4), id)
    return Failure.attempt(() => stat(source)).pipe(
      Effect.map((stats) => [{ id, source, size: stats.size }]),
      Effect.orElseSucceed(() => []),
    )
  })
  return found.flat()
})
