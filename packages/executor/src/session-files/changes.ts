export * as Changes from "./changes.js"

import { Effect } from "effect"
import { join } from "node:path"
import { Folder } from "./folder.js"
import { Git } from "./git.js"
import { LargeFiles } from "./large-files.js"

const kindOf = { "1": "tracked", u: "conflict", "?": "new", "!": "ignored" } as const

interface Change {
  readonly path: string
  readonly kind: (typeof kindOf)[keyof typeof kindOf] | "unseen"
  readonly isStaged: boolean
  readonly isEdited: boolean
}

const isKind = (type: string): type is keyof typeof kindOf => type in kindOf

// oxlint-disable-next-line ren/no-comments -- Records of `git status --porcelain=v2 -z`: 8 fields before the path of a changed file, 10 before the path of a file with a conflict.
const readStatus = (output: string) =>
  Git.linesOf(output, "\0").flatMap((record): Array<Change> => {
    const type = record.slice(0, 1)
    if (!isKind(type)) return []
    const kind = kindOf[type]
    if (kind === "new" || kind === "ignored") return [{ kind, path: record.slice(2), isStaged: false, isEdited: true }]
    const fields = record.split(" ")
    const state = fields.at(1) ?? ""
    const path = fields.slice(kind === "tracked" ? 8 : 10).join(" ")
    return [{ kind, path, isStaged: !state.startsWith("."), isEdited: !state.endsWith(".") }]
  })

// oxlint-disable-next-line ren/no-comments -- Records of `git ls-files -v -s -z`: the flag, the mode, the object and the stage, then a tab and the path. A small letter is a file that git was told to assume unchanged, and S one that it was told to skip.
const readIndex = (output: string) =>
  Git.linesOf(output, "\0").map((record) => {
    const [flag = "", mode = "", object = ""] = record.split(" ", 3)
    return {
      path: record.slice(record.indexOf("\t") + 1),
      object,
      isModule: mode === "160000",
      isUnseen: /^[a-zS]$/u.test(flag),
    }
  })

const isLeft = (path: string) => Boolean(Folder.leftBehindPart(path))

export const find = Effect.fnUntraced(function* (
  git: Git.Run,
  at: Git.Options,
  options: {
    readonly folder: string
    readonly path: string
    readonly base: string | null
    readonly disabledFilters: ReadonlySet<string>
  },
) {
  const flags = ["--untracked-files=all", "--ignored=matching", "--no-renames", "--ignore-submodules=all"]
  const status = readStatus(yield* git(["status", "--porcelain=v2", "-z", ...flags], at)).filter(
    (each) => join(options.path, each.path) !== Folder.markPath,
  )
  const index = readIndex(yield* git(["ls-files", "-v", "-s", "-z"], at))
  // oxlint-disable-next-line ren/no-comments -- A path that ends with a slash is another repository, which has its own place in the pack.
  const changed = status.filter((each) => each.kind !== "ignored" && !each.path.endsWith("/"))
  const seen = new Set(changed.map((each) => each.path))
  const candidates = [
    ...changed,
    ...index
      .filter((each) => each.isUnseen && !each.isModule && !seen.has(each.path))
      .map((each): Change => ({ kind: "unseen", path: each.path, isStaged: false, isEdited: true })),
  ]

  const notPushed = options.base
    ? yield* git(["diff-index", "--cached", "--name-only", "--no-renames", "--diff-filter=AMT", "-z", options.base], at)
    : index.map((each) => `${each.path}\0`).join("")
  const asked = `${notPushed}${candidates.map((each) => `${each.path}\0`).join("")}`
  const attributes = Git.linesOf(
    asked ? yield* git(["check-attr", "--stdin", "-z", "filter"], { ...at, input: asked }) : "",
    "\0",
  )
  const filterOf = new Map(
    attributes.flatMap((value, position) =>
      position % 3 === 2 ? [[attributes.at(position - 2) ?? "", value] as const] : [],
    ),
  )
  const isFiltered = (path: string) => {
    const filter = filterOf.get(path) ?? ""
    return filter !== "lfs" && options.disabledFilters.has(filter)
  }

  const edited = candidates.filter((each) => each.isEdited)
  const editedPaths = new Set(edited.map((each) => each.path))
  const objects = new Map(index.map((each) => [each.path, each.object]))
  const large = Git.linesOf(notPushed, "\0").flatMap((path) =>
    filterOf.get(path) === "lfs" && !isLeft(path) ? [{ path, object: objects.get(path) ?? "" }] : [],
  )
  const pointers = new Map(
    (yield* LargeFiles.pointersOf(
      git,
      at,
      large.map((each) => each.object),
    )).map((each) => [each.blob, each]),
  )
  // oxlint-disable-next-line ren/no-comments -- Without git-lfs, the folder has the pointer and not the bytes, and git sees an edit in a file that has the committed bytes.
  const withBytes = yield* Effect.forEach(
    large,
    Effect.fnUntraced(function* (each) {
      const pointer = pointers.get(each.object)
      const source = join(at.directory, each.path)
      const result = yield* Folder.examine(options.folder, source, each.path)
      if (!pointer || result.status !== "found" || result.entry.size !== pointer.size) return []
      if (editedPaths.has(each.path) && (yield* LargeFiles.idOf(source)) !== pointer.id) return []
      return [{ path: each.path, id: pointer.id, entry: result.entry }]
    }),
  )
  const largeFiles = withBytes.flat()
  const movingAsLarge = new Set(largeFiles.map((each) => each.path))
  const examined = yield* Effect.forEach(
    edited.filter((each) => !isLeft(each.path) && !movingAsLarge.has(each.path)),
    (each) =>
      Folder.examine(options.folder, join(at.directory, each.path), each.path).pipe(
        Effect.map((result) => ({ kind: each.kind, path: each.path, result })),
      ),
  )
  const found = examined.flatMap((each) => (each.result.status === "found" ? [each.result.entry] : []))
  return {
    ignored: status.filter((each) => each.kind === "ignored").map((each) => each.path.replace(/\/$/u, "")),
    // oxlint-disable-next-line ren/no-comments -- Folders whose files git does not list, because they should be repositories.
    foreign: [
      ...index.filter((each) => each.isModule).map((each) => each.path),
      ...status.filter((each) => each.path.endsWith("/")).map((each) => each.path.slice(0, -1)),
    ],
    changedFiles: changed.length,
    changes: [...found.filter((entry) => !isFiltered(entry.path)), ...largeFiles.map((each) => each.entry)],
    deleted: examined
      .filter((each) => each.result.status === "missing" && ["tracked", "conflict"].includes(each.kind))
      .map((each) => each.path),
    takenFromHead: changed
      .filter((each) => each.kind === "conflict" || (each.isStaged && isLeft(each.path)))
      .map((each) => each.path),
    // oxlint-disable-next-line ren/no-comments -- Staged, and then edited again: the folder no longer has these bytes.
    stagedLargeFiles: large.flatMap((each) =>
      movingAsLarge.has(each.path) ? [] : (pointers.get(each.object)?.id ?? []),
    ),
    largeFiles: largeFiles.map((each) => ({ path: each.path, id: each.id })),
    onlyHere: [
      ...candidates.map((each) => each.path).filter(Folder.isUnreadable),
      ...found.filter((entry) => isFiltered(entry.path)).map((entry) => entry.path),
    ],
    leftBehind: [
      ...candidates.flatMap((each) => Folder.leftBehindPart(each.path) ?? []),
      ...examined.filter((each) => each.result.status === "leftBehind").map((each) => each.path),
      ...found.filter((entry) => isFiltered(entry.path)).map((entry) => entry.path),
    ],
  }
})
