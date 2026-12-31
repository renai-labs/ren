export * as Folder from "./folder.js"

import { SessionFiles } from "@ren/schema/session-files"
import { Effect, Option, Schema } from "effect"
import { type BigIntStats, existsSync } from "node:fs"
import { lstat, mkdir, readdir, readFile, readlink, realpath } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { Failure } from "./failure.js"

export const isInside = (root: string, path: string) => path === root || path.startsWith(`${root}${sep}`)

// oxlint-disable-next-line ren/no-comments -- `.env.example` and its like hold no values: a repository shares them on purpose.
const staysBehind = /^(?:node_modules|\.env(?!\.(?:example|sample|template)$)(?:\..+)?)$/u

const unreadableName = String.fromCodePoint(0xfffd)

// oxlint-disable-next-line ren/no-comments -- Its name is not UTF-8, so no program finds the file by the name that git gives.
export const isUnreadable = (path: string) => path.includes(unreadableName)

// oxlint-disable-next-line ren/no-comments -- The part of the path that stays, such as `app/node_modules` for a file in it.
export const leftBehindPart = (path: string) => {
  const names = path.split("/")
  const index = names.findIndex((name) => staysBehind.test(name))
  if (index >= 0) return names.slice(0, index + 1).join("/")
  return isUnreadable(path) ? path : undefined
}

export interface Entry {
  readonly path: string
  readonly source: string
  readonly mode: number
  readonly size: number
  readonly target?: string
  readonly version: string
  // oxlint-disable-next-line ren/no-comments -- The later one of when the file was made and when its bytes last changed. A new name does not change it.
  readonly changedAt: number
}

export const versionOf = (stats: BigIntStats) => `${stats.mtimeNs}-${stats.ctimeNs}-${stats.ino}`

const found = (path: string) =>
  Failure.attempt(() => lstat(path, { bigint: true })).pipe(
    Effect.map(Option.some),
    Effect.catch((failure) =>
      failure.code === "ENOENT" || failure.code === "ENOTDIR" ? Effect.succeedNone : Effect.fail(failure),
    ),
  )

export const exists = (path: string) => Effect.map(found(path), Option.isSome)

const linkTarget = Effect.fnUntraced(function* (folder: string, source: string) {
  const target = yield* Failure.attempt(() => readlink(source))
  const written = resolve(dirname(source), target)
  const pointsTo = yield* Failure.attempt(() => realpath(source)).pipe(Effect.orElseSucceed(() => written))
  if (!isInside(folder, pointsTo)) return
  return !isAbsolute(target) && isInside(folder, written) ? target : relative(dirname(source), pointsTo) || "."
})

export const isLink = (path: string) =>
  Effect.map(found(path), (stats) => Option.isSome(stats) && stats.value.isSymbolicLink())

const isBareRepository = (directory: string) =>
  ["HEAD", "objects", "refs"].every((name) => existsSync(join(directory, name)))

const plainSetting =
  /^(?:core\.(?:repositoryformatversion|filemode|bare|ignorecase|precomposeunicode|logallrefupdates|symlinks)|extensions\.\w+)$/iu

// oxlint-disable-next-line ren/no-comments -- A repository without a working folder moves as files. Its hooks are programs, and its settings can have a login or name a program.
const isPrivateToGit = Effect.fnUntraced(function* (source: string) {
  const directory = dirname(source)
  if (basename(directory) === "hooks" && isBareRepository(dirname(directory))) return !source.endsWith(".sample")
  if (basename(source) !== "config" || !isBareRepository(directory)) return false
  const text = yield* Failure.attempt(() => readFile(source, "utf8"))
  const sections = text.split(/^\s*\[/mu).slice(1)
  return sections.some((section) => {
    const name = section.slice(0, section.indexOf("]")).trim()
    const settings = section.slice(section.indexOf("]") + 1).split("\n")
    return settings
      .map((line) => line.trim())
      .filter((line) => line && !/^[#;]/u.test(line))
      .some((line) => !plainSetting.test(`${name}.${line.replace(/\s*=.*$/u, "")}`))
  })
})

export const examine = Effect.fnUntraced(function* (folder: string, source: string, path: string) {
  const stats = yield* found(source)
  if (Option.isNone(stats) || stats.value.isDirectory()) return { status: "missing" as const }
  const entry = {
    path,
    source,
    mode: Number(stats.value.mode & 0o777n),
    size: Number(stats.value.size),
    version: versionOf(stats.value),
    changedAt: Math.max(Number(stats.value.mtimeMs), Number(stats.value.birthtimeMs)),
  }
  if (stats.value.isFile())
    return (yield* isPrivateToGit(source)) ? { status: "leftBehind" as const } : { status: "found" as const, entry }
  const target = stats.value.isSymbolicLink() ? yield* linkTarget(folder, source) : undefined
  return target ? { status: "found" as const, entry: { ...entry, size: 0, target } } : { status: "leftBehind" as const }
})

export const markPath = ".ren/moved.json"

export interface Mark extends Schema.Schema.Type<typeof Mark> {}
export const Mark = Schema.Struct({
  moveId: SessionFiles.MoveID,
  renamedFolder: Schema.NullOr(Schema.String),
  olderFolders: Schema.optionalKey(Schema.Array(Schema.String)),
  leftBehind: Schema.optionalKey(Schema.Array(Schema.String)),
})

const markIn = (folder: string) =>
  Failure.attempt(() => readFile(join(folder, markPath), "utf8")).pipe(
    Effect.map(Schema.decodeUnknownOption(Schema.fromJsonString(Mark))),
    Effect.orElseSucceed(() => Option.none<Mark>()),
  )

// oxlint-disable-next-line ren/no-comments -- The date of a rename, as part of a name. A folder that a person named has another form.
const renamedAt = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/u

export const olderNameOf = (folder: string, at: string) => `${folder}.before-${at.replaceAll(/[:.]/gu, "-")}`

export const olderBeside = (folder: string) =>
  Failure.attempt(() => readdir(dirname(folder), { withFileTypes: true })).pipe(
    Effect.map((siblings) => {
      const start = `${basename(folder)}.before-`
      return siblings
        .filter(
          (each) => each.isDirectory() && each.name.startsWith(start) && renamedAt.test(each.name.slice(start.length)),
        )
        .map((each) => join(dirname(folder), each.name))
        .toSorted()
    }),
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  )

// oxlint-disable-next-line ren/no-comments -- The folders that earlier moves renamed here, whether or not Ren ended them. A move that stopped between its two renames leaves no mark in the folder, so the names count too.
export const olderThan = Effect.fnUntraced(function* (folder: string) {
  const named = Option.getOrUndefined(yield* markIn(folder))?.olderFolders ?? []
  const isThere = yield* Effect.forEach(named, exists)
  return [...new Set([...named.filter((_, index) => isThere.at(index)), ...(yield* olderBeside(folder))])].toSorted()
})

// oxlint-disable-next-line ren/no-comments -- The mark says that the folder has all files of a move. It is written before the folder gets its name.
export const readMark = (folder: string, moveId: SessionFiles.MoveID) =>
  Effect.map(
    markIn(folder),
    Option.filter((mark) => mark.moveId === moveId),
  )

export const refused = (path: string, reason: string) =>
  new Failure.Failed({ message: `${JSON.stringify(path)} was refused: ${reason}` })

export const check = (path: string) =>
  path.includes("\0") || path.split("/").some((name) => ["", ".", "..", ".git"].includes(name.toLowerCase()))
    ? Effect.fail(refused(path, "it is not a path in the folder"))
    : Effect.void

// oxlint-disable-next-line ren/no-comments -- Makes the folders above a path one by one. A link among them could lead out of the folder, so it is refused.
export const makeParents = (folder: string, path: string) =>
  Effect.forEach(
    path.split("/").slice(0, -1),
    (_, index) =>
      Effect.gen(function* () {
        const parent = join(folder, ...path.split("/").slice(0, index + 1))
        const stats = yield* found(parent)
        if (Option.isNone(stats)) return yield* Failure.attempt(() => mkdir(parent))
        if (!stats.value.isDirectory()) return yield* refused(path, "a folder above it is a link or a file")
      }),
    { discard: true },
  )

export const incomingOf = (folder: string, moveId: SessionFiles.MoveID) =>
  /^smv_\w+$/u.test(moveId)
    ? Effect.succeed(`${folder}.incoming-${moveId}`)
    : Effect.fail(new Failure.Failed({ message: "The id of the move is not valid" }))
