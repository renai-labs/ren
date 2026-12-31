export * as Survey from "./survey.js"

import type { SessionFiles } from "@ren/schema/session-files"
import { Effect } from "effect"
import { existsSync } from "node:fs"
import { readdir, readFile, realpath } from "node:fs/promises"
import { join, relative, resolve } from "node:path"
import { Changes } from "./changes.js"
import { Failure } from "./failure.js"
import { Folder } from "./folder.js"
import { Git } from "./git.js"
import { History } from "./history.js"
import { LargeFiles } from "./large-files.js"
import type { References } from "./references.js"

export interface FoundRepository {
  readonly directory: string
  readonly identity: SessionFiles.Repository
  readonly settings: ReadonlyArray<Git.Setting>
  readonly isWorktree: boolean
  readonly unpushedCommits: number
  readonly changedFiles: number
  readonly commitBytes: number
  readonly references: ReadonlyArray<References.Reference>
  readonly excluded: ReadonlyArray<string>
  readonly largeFiles: ReadonlyArray<LargeFiles.LargeFile>
  readonly checkedOutLargeFiles: ReadonlyArray<{ readonly path: string; readonly id: string }>
  readonly shallow: ReadonlyArray<string>
  readonly changes: ReadonlyArray<Folder.Entry>
  readonly deleted: ReadonlyArray<string>
  readonly takenFromHead: ReadonlyArray<string>
}

export interface Found {
  // oxlint-disable-next-line ren/no-comments -- There is no such folder.
  readonly isMissing?: true
  readonly repositories: ReadonlyArray<FoundRepository>
  readonly files: ReadonlyArray<Folder.Entry>
  // oxlint-disable-next-line ren/no-comments -- git does not know them, but a bare repository is none without its own.
  readonly emptyFolders: ReadonlyArray<string>
  readonly leftBehind: ReadonlyArray<string>
  // oxlint-disable-next-line ren/no-comments -- Those of `leftBehind` that are work, and that nobody can make again.
  readonly onlyHere: ReadonlyArray<string>
  readonly ignored: ReadonlyArray<string>
}

const nothing: Found = { repositories: [], files: [], emptyFolders: [], leftBehind: [], onlyHere: [], ignored: [] }

const unfinished = [
  { file: "MERGE_HEAD", work: "merge" },
  { file: "rebase-merge", work: "rebase" },
  { file: "rebase-apply", work: "rebase" },
  { file: "CHERRY_PICK_HEAD", work: "cherry-pick" },
  { file: "REVERT_HEAD", work: "revert" },
  { file: "BISECT_LOG", work: "bisect" },
]

// oxlint-disable-next-line ren/no-comments -- `git rebase --autostash` and a merge with it keep the changes of the folder here until they end.
const setAsideFiles = ["rebase-merge/autostash", "rebase-apply/autostash", "MERGE_AUTOSTASH"]

const setAsideIn = (gitDirectory: string) =>
  Effect.forEach(setAsideFiles, (name) =>
    Failure.attempt(() => readFile(join(gitDirectory, name), "utf8")).pipe(
      Effect.map((text) => Git.linesOf(text).slice(0, 1)),
      Effect.orElseSucceed((): Array<string> => []),
    ),
  ).pipe(Effect.map((found) => found.flat()))

const isLeft = (path: string) => Boolean(Folder.leftBehindPart(path))

// oxlint-disable-next-line ren/no-comments -- An empty `.git`, or one that names a folder that is gone, is no repository.
const isRepository = (directory: string) =>
  Failure.attempt(() => readFile(join(directory, ".git"), "utf8")).pipe(
    Effect.map((text) => resolve(directory, text.replace(/^gitdir:\s*/u, "").trim(), "HEAD")),
    Effect.orElseSucceed(() => join(directory, ".git/HEAD")),
    Effect.map(existsSync),
  )

// oxlint-disable-next-line ren/no-comments -- Every branch and every commit that this worktree had, from the log of its HEAD.
const checkedOutIn = (gitDirectory: string) =>
  Failure.attempt(() => readFile(join(gitDirectory, "logs/HEAD"), "utf8")).pipe(
    Effect.map((log) => [
      ...[...log.matchAll(/\tcheckout: moving from ([^ \n]+) to ([^ \n]+)$/gmu)].flatMap((match) => match.slice(1)),
      ...[...log.matchAll(/^[0-9a-f]+ ([0-9a-f]+) /gmu)].flatMap((match) => match.slice(1)),
    ]),
    Effect.orElseSucceed((): Array<string> => []),
  )

const shallowIn = (commonDirectory: string) =>
  Failure.attempt(() => readFile(join(commonDirectory, "shallow"), "utf8")).pipe(
    Effect.map((text) => Git.linesOf(text)),
    Effect.orElseSucceed((): Array<string> => []),
  )

const hooksIn = (commonDirectory: string) =>
  Failure.attempt(() => readdir(join(commonDirectory, "hooks"))).pipe(
    Effect.map((names) => names.filter((name) => !name.endsWith(".sample"))),
    Effect.orElseSucceed((): Array<string> => []),
  )

// oxlint-disable-next-line ren/no-comments -- What the folders below a repository need to know about it: the paths that it ignores, and the ones that it leaves to another repository.
interface Above {
  readonly ignored: ReadonlySet<string>
  readonly foreign: ReadonlySet<string>
}

export const make = (git: Git.Run) => {
  const placeOf = Effect.fnUntraced(function* (ask: History.Ask, folder: string) {
    const directories = yield* ask(["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"])
    const [gitDirectory = "", commonDirectory = ""] = Git.linesOf(directories)
    const isLinked = gitDirectory !== commonDirectory
    // oxlint-disable-next-line ren/no-comments -- git keeps a submodule of a worktree in the folder of that worktree, so all of it is the chat's.
    const isOfWorktree = /\/worktrees\/[^/]+\/modules\//u.test(commonDirectory)
    const isOfOwner = !isOfWorktree && !Folder.isInside(folder, yield* Failure.attempt(() => realpath(commonDirectory)))
    return {
      gitDirectory,
      commonDirectory,
      isOfOwner,
      isOwnBranchOnly: isLinked || isOfOwner,
      checkedOut: isLinked ? yield* checkedOutIn(gitDirectory) : [],
      shallow: yield* shallowIn(commonDirectory),
      setAside: yield* setAsideIn(gitDirectory),
      hooks: isOfOwner ? [] : yield* hooksIn(commonDirectory),
    }
  })

  const survey = Effect.fnUntraced(function* (folder: string, directory: string) {
    const bare = { directory, repository: "worktree", variables: Git.offline } as const
    const programs = yield* Git.readPrograms(git, bare)
    const settings = [...programs.withoutHooks, ...programs.withoutFilters]
    const at = { ...bare, settings }
    const ask: History.Ask = (args, input) => git(args, { ...at, ...(input && { input }) })
    const path = relative(folder, directory) || "."
    const place = yield* placeOf(ask, folder)
    const history = yield* History.read(ask, { path, ...place })
    const changes = yield* Changes.find(git, at, {
      folder,
      path,
      base: history.identity.base,
      disabledFilters: programs.disabledFilters,
    })
    const largeFiles = yield* LargeFiles.find(git, at, {
      commonDirectory: place.commonDirectory,
      tips: history.tips,
      excluded: history.excluded,
      staged: changes.stagedLargeFiles,
      movedPointers: new Set(changes.largeFiles.map((each) => each.id)),
    })
    const repository: FoundRepository = {
      directory,
      identity: history.identity,
      settings,
      isWorktree: place.isOwnBranchOnly,
      unpushedCommits: history.unpushedCommits,
      changedFiles: changes.changedFiles,
      commitBytes: history.commitBytes,
      references: history.references,
      excluded: history.excluded,
      largeFiles,
      checkedOutLargeFiles: changes.largeFiles,
      shallow: history.identity.url ? [] : place.shallow,
      changes: changes.changes,
      deleted: changes.deleted,
      takenFromHead: changes.takenFromHead,
    }
    // oxlint-disable-next-line ren/no-comments -- A commit on the new machine would have another author.
    const people = place.isOfOwner
      ? []
      : Git.linesOf(
          yield* ask(["config", "--local", "--null", "--get-regexp", "^user\\.(name|email)$"]).pipe(Git.orNothing),
          "\0",
        )
    const isIgnoredRepository = (each: string) => existsSync(join(directory, each, ".git"))
    const ignoredRepositories = changes.ignored
      .filter(isIgnoredRepository)
      .map((each) => `the repository ${join(path, each)}, which ${path} ignores`)
    return {
      above: {
        ignored: new Set(changes.ignored.map((each) => join(directory, each))),
        foreign: new Set(changes.foreign.map((each) => join(directory, each))),
      },
      found: {
        repositories: [repository],
        files: [],
        emptyFolders: [],
        ignored: changes.ignored.filter((each) => !isIgnoredRepository(each)).map((each) => join(path, each)),
        leftBehind: [
          ...unfinished
            .filter((each) => existsSync(join(place.gitDirectory, each.file)))
            .map((each) => `the unfinished ${each.work} of ${path}`),
          ...(place.setAside.length > 0
            ? [`the place of the changes that it had set aside in ${path}: they are the newest stash there now`]
            : []),
          ...people.map((each) => `the setting ${each.replace("\n", " = ")} of ${path}`),
          ...history.leftBehind,
          ...place.hooks.map((name) => `the hook ${name} of ${path}`),
          ...changes.leftBehind.map((each) => join(path, each)),
          ...ignoredRepositories,
        ],
        onlyHere: [...history.onlyHere, ...changes.onlyHere.map((each) => join(path, each)), ...ignoredRepositories],
      },
    }
  })

  const ownRepository = Effect.fnUntraced(function* (folder: string, directory: string) {
    if (yield* isRepository(directory)) return yield* survey(folder, directory)
    const git = relative(folder, join(directory, ".git"))
    return { above: undefined, found: { ...nothing, leftBehind: [`${git}, which is no repository`] } }
  })

  const looseFiles = Effect.fnUntraced(function* (folder: string, paths: ReadonlyArray<string>) {
    const examined = yield* Effect.forEach(
      paths.filter((path) => path !== Folder.markPath),
      (path) =>
        isLeft(path)
          ? Effect.succeed({ files: [], leftBehind: [path] })
          : Effect.map(Folder.examine(folder, join(folder, path), path), (result) => ({
              files: result.status === "found" ? [result.entry] : [],
              leftBehind: result.status === "leftBehind" ? [path] : [],
            })),
    )
    return {
      ...nothing,
      files: examined.flatMap((each) => each.files),
      leftBehind: examined.flatMap((each) => each.leftBehind),
      onlyHere: paths.filter(Folder.isUnreadable),
    }
  })

  const walk = (folder: string, directory: string, above: Above | undefined): Effect.Effect<Found, Failure.Failed> =>
    Effect.gen(function* () {
      const listed = yield* Failure.attempt(() => readdir(directory, { withFileTypes: true }))
      const pathOf = (child: { readonly name: string }) => relative(folder, join(directory, child.name))
      const children = listed
        .filter((child) => child.name !== ".git")
        .toSorted((one, other) => (one.name < other.name ? -1 : 1))
      const own = children.length < listed.length ? yield* ownRepository(folder, directory) : undefined
      const around = own?.above ?? (above?.foreign.has(directory) ? undefined : above)
      const loose = around ? [] : children.filter((child) => !child.isDirectory() || isLeft(child.name))
      const inside = children
        .filter((child) => child.isDirectory() && !isLeft(child.name))
        .map((child) => join(directory, child.name))
        .filter((path) => !around?.ignored.has(path))
      const parts = [
        own?.found ?? nothing,
        yield* looseFiles(folder, loose.map(pathOf)),
        ...(yield* Effect.forEach(inside, (path) => walk(folder, path, around))),
      ]
      return {
        repositories: parts.flatMap((part) => part.repositories),
        files: parts.flatMap((part) => part.files),
        emptyFolders: [
          ...parts.flatMap((part) => part.emptyFolders),
          ...(listed.length === 0 && directory !== folder ? [relative(folder, directory)] : []),
        ],
        leftBehind: [...new Set(parts.flatMap((part) => part.leftBehind))],
        onlyHere: [...new Set(parts.flatMap((part) => part.onlyHere))],
        ignored: parts.flatMap((part) => part.ignored),
      }
    })

  return Effect.fnUntraced(function* (folder: string) {
    if (yield* Folder.isLink(folder))
      return yield* new Failure.Failed({ message: "The chat’s folder is a link to another folder" })
    if (yield* Folder.exists(folder)) return yield* walk(folder, folder, undefined)
    return { ...nothing, isMissing: true } satisfies Found
  })
}

export const sizeOf = (found: Found) =>
  [
    ...found.files,
    ...found.repositories.flatMap((repository) => [...repository.changes, ...repository.largeFiles]),
  ].reduce(
    (total, entry) => total + entry.size,
    found.repositories.reduce((total, repository) => total + repository.commitBytes, 0),
  )

export const isEmpty = (found: Found) =>
  [found.repositories, found.files, found.emptyFolders, found.leftBehind, found.ignored].every(
    (each) => each.length === 0,
  )

const maxIgnored = 200

// oxlint-disable-next-line ren/no-comments -- Only ignored files can be too many to name. Everything else that stays has its name here.
export const leftBehindOf = (found: Found) => [
  ...found.leftBehind,
  ...found.ignored.slice(0, maxIgnored),
  ...(found.ignored.length > maxIgnored ? [`${found.ignored.length - maxIgnored} more ignored files`] : []),
]
