export * as Unpack from "./unpack.js"

import { SessionFilesApi } from "@ren/hand-api/session-files-api"
import { SessionFiles } from "@ren/schema/session-files"
import { Clock, DateTime, Effect, Option, Schema } from "effect"
import { constants, copyFile, lstat, mkdir, readdir, readFile, rename, rm, statfs, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Archive } from "./archive.js"
import { Failure } from "./failure.js"
import { Folder } from "./folder.js"
import { Git } from "./git.js"
import { LargeFiles } from "./large-files.js"
import { References } from "./references.js"
import { Storage } from "./storage.js"

const freeBytes = Effect.fnUntraced(function* (folder: string) {
  const disk = yield* Failure.attempt(() => statfs(folder))
  return disk.bavail * disk.bsize
})

const stashName = "refs/ren/stash/"

const indexName = "refs/ren/index"

const readReferences = (path: string) =>
  Failure.attempt(() => readFile(path, "utf8")).pipe(
    Effect.flatMap((text) =>
      Effect.forEach(Git.linesOf(text), (line) => {
        const object = line.slice(0, line.indexOf(" "))
        const name = line.slice(object.length + 1)
        return References.isObject(object) && References.isName(name) && /^refs\/(?:heads|tags|ren)\//u.test(name)
          ? Effect.succeed({ object, name })
          : Effect.fail(new Failure.Failed({ message: `${JSON.stringify(line)} is no branch and no tag` }))
      }),
    ),
  )

const formatOf = (references: ReadonlyArray<{ readonly object: string }>) =>
  references.some((each) => each.object.length === 64) ? ["--object-format=sha256"] : []

const placeLargeFiles = Effect.fnUntraced(function* (from: string, gitDirectory: string) {
  if (!(yield* Folder.exists(from))) return
  yield* Failure.attempt(async () => {
    const names = (await readdir(from)).filter((name) => /^[0-9a-f]{64}$/u.test(name))
    await Promise.all(
      names.map(async (name) => {
        const place = join(gitDirectory, LargeFiles.pathOf(name))
        await mkdir(dirname(place), { recursive: true })
        await rename(join(from, name), place)
      }),
    )
  })
})

// oxlint-disable-next-line ren/no-comments -- The bytes of a file in Git LFS are packed once, as the file itself. The copy is the version of the commit, which the first edit would take away.
const keepLargeFiles = Effect.fnUntraced(function* (list: string, directory: string) {
  const listed = yield* Failure.attempt(() => readFile(list, "utf8"))
  yield* Effect.forEach(
    Git.linesOf(listed, "\0"),
    Effect.fnUntraced(function* (line) {
      const id = line.slice(0, line.indexOf(" "))
      const path = line.slice(id.length + 1)
      if (!References.isObject(id)) return yield* Folder.refused(path, "it has no name in Git LFS")
      yield* Folder.check(path)
      yield* Folder.makeParents(directory, path)
      const source = join(directory, path)
      if ((yield* LargeFiles.idOf(source)) !== id)
        return yield* new Failure.Failed({ message: `${path} changed while it was packed` })
      yield* Failure.attempt(async () => {
        const place = join(directory, ".git", LargeFiles.pathOf(id))
        await mkdir(dirname(place), { recursive: true })
        await copyFile(source, place, constants.COPYFILE_FICLONE)
      })
    }),
    { discard: true },
  )
})

const sameName = (paths: ReadonlyArray<string>) =>
  new SessionFilesApi.UnpackFailedError({
    reason: "sameName",
    message: `${paths.join(" and ")} are one file on this machine`,
    paths,
  })

// oxlint-disable-next-line ren/no-comments -- Two different names that this file system keeps as one, such as Readme.md and README.md on a Mac. Also of folders: the files of Reports and reports would come together in one.
const makeNames = Effect.fnUntraced(function* (folder: string) {
  const probe = join(folder, ".ren-Name")
  yield* Failure.attempt(() => writeFile(probe, ""))
  const isFolding = yield* Folder.exists(join(folder, ".ren-nAME"))
  yield* Failure.attempt(() => rm(probe))
  const names = new Map<string, string>()
  const claimName = (path: string) =>
    Effect.suspend(() => {
      const name = isFolding ? path.normalize("NFC").toLowerCase() : path
      const other = names.get(name)
      if (other && other !== path) return Effect.fail(sameName([other, path]))
      names.set(name, path)
      return Effect.void
    })
  const claim = (path: string): ReturnType<typeof claimName> =>
    Effect.suspend(() => {
      const above = dirname(path)
      return above === "." || names.get(above) === above
        ? claimName(path)
        : Effect.andThen(claim(above), claimName(path))
    })
  return { claim, claimName }
})

// oxlint-disable-next-line ren/no-comments -- A try that stopped in the middle leaves files. All go but the repositories that were downloaded: git cleans those.
const keepRepositories = (directory: string, kept: ReadonlySet<string>): Effect.Effect<boolean, Failure.Failed> =>
  Effect.gen(function* () {
    if (kept.has(directory)) return true
    const children = yield* Failure.attempt(() => readdir(directory, { withFileTypes: true }))
    const results = yield* Effect.forEach(children, (child) => {
      const path = join(directory, child.name)
      return (child.isDirectory() ? keepRepositories(path, kept) : Effect.succeed(false)).pipe(
        Effect.tap((isKept) =>
          isKept ? Effect.void : Failure.attempt(() => rm(path, { recursive: true, force: true })),
        ),
      )
    })
    return results.some(Boolean)
  })

export const make = (git: Git.Run, limits: { readonly maxUnpackedBytes: number }) => {
  const restore = Effect.fnUntraced(function* (
    incoming: string,
    repository: SessionFiles.Repository,
    packed: string,
    { claim, claimName }: Effect.Success<ReturnType<typeof makeNames>>,
  ) {
    const directory = join(incoming, repository.path)
    const inChat = (path: string) => (repository.path === "." ? path : `${repository.path}/${path}`)
    const changes = join(packed, "changes.tar")

    yield* Git.checkCommits(repository)
    yield* Folder.makeParents(incoming, `${repository.path}/.`)
    const references = yield* readReferences(join(packed, "references"))
    if (!repository.url) yield* Git.init(git, directory, ...formatOf(references))
    else if (!(yield* Folder.exists(join(directory, ".git"))))
      return yield* new Failure.Failed({ message: `The repository ${repository.path} was not downloaded` })
    yield* Git.removeLocks(directory)
    const plain = {
      directory,
      repository: "worktree",
      variables: { ...Git.offline, GIT_LFS_SKIP_SMUDGE: "1" },
    } as const
    const at = { ...plain, settings: (yield* Git.readPrograms(git, plain)).withoutHooks }

    yield* takeCommits(at, repository, packed, references)
    yield* Effect.forEach(
      references.filter((each) => each.name.startsWith("refs/heads/")),
      (each) => claimName(inChat(`.git/${each.name}`)),
      { discard: true },
    )
    const index = references.find((each) => each.name === indexName)?.object ?? ""
    const branch = repository.branch
    if (branch) yield* git(["symbolic-ref", "HEAD", `refs/heads/${branch}`], at)
    else if (repository.head) yield* git(["update-ref", "--no-deref", "HEAD", repository.head], at)
    const upstream = `refs/remotes/origin/${branch}`
    if (branch && (yield* git(["rev-parse", "--verify", "--quiet", upstream], at).pipe(Git.orNothing)) !== "")
      yield* git(["branch", "--quiet", `--set-upstream-to=origin/${branch}`, "--", branch], at)

    const tree = yield* withoutDeleted(at, packed, index)
    const names = Git.linesOf(yield* git(["ls-tree", "-r", "-z", "--name-only", tree], at), "\0")
    yield* Effect.forEach(
      [...names, ...(yield* Archive.pathsOf(Archive.read(changes)))],
      (path) => claim(inChat(path)),
      { discard: true },
    )
    yield* git(["read-tree", "--reset", "-u", tree], at)
    yield* git(["clean", "-d", "--force", "--quiet", "-x"], at)
    yield* Archive.extract(
      Archive.read(changes),
      { folder: directory, linksWithin: incoming, replaces: true },
      () => Effect.void,
    )
    // oxlint-disable-next-line ren/no-comments -- With --reset, the index keeps the size of the pointer, and git calls the file with the bytes an edit without a look at it.
    const hasLargeFiles = (yield* Failure.attempt(() => lstat(join(packed, "large-files")))).size > 0
    yield* git(["read-tree", ...(hasLargeFiles ? [] : ["--reset"]), index], at)
    yield* placeLargeFiles(join(packed, "large"), join(directory, ".git"))
    yield* keepLargeFiles(join(packed, "large-files"), directory)

    const stashes = references.filter((each) => each.name.startsWith(stashName)).map((each) => each.object)
    if (stashes.length === 0) return
    const named = yield* git(
      ["log", "--no-walk=unsorted", "--no-show-signature", "--format=%H %s", ...stashes.toReversed()],
      at,
    )
    yield* Effect.forEach(
      Git.linesOf(named),
      (line) =>
        git(
          ["stash", "store", "--quiet", "-m", line.slice(line.indexOf(" ") + 1), line.slice(0, line.indexOf(" "))],
          at,
        ),
      { discard: true },
    )
  })

  const takeCommits = Effect.fnUntraced(function* (
    at: Git.Options,
    repository: SessionFiles.Repository,
    packed: string,
    references: ReadonlyArray<References.Reference>,
  ) {
    yield* git(["stash", "clear"], at)
    yield* git(["pack-refs", "--all", "--prune"], at)
    const shallow = yield* Failure.attempt(() => readFile(join(packed, "shallow"), "utf8"))
    if (shallow) yield* Failure.attempt(() => writeFile(join(at.directory, ".git/shallow"), shallow))
    const lost = yield* Git.missingOf(git, at, Git.remoteCommitsOf(repository))
    if (lost.length > 0) return yield* Git.lostBy(repository.path, lost.join(", "))
    yield* git(["bundle", "unbundle", join(packed, "commits.bundle")], at)
    const missing = yield* Git.missingOf(
      git,
      at,
      references.map((each) => each.object),
    )
    if (missing.length > 0) return yield* Git.lostBy(repository.path, missing.slice(0, 5).join(", "))
    // oxlint-disable-next-line ren/no-comments -- V1 and v1 can be together in this one file, also on a Mac, and nobody writes to a tag again.
    const fetched = yield* git(
      [
        "for-each-ref",
        "--format=%(objectname) %(refname)%(if)%(symref)%(then) symbolic%(end)",
        "refs/remotes",
        "refs/tags",
      ],
      at,
    )
    yield* References.write(join(at.directory, ".git"), [
      ...Git.linesOf(fetched).flatMap((line) => {
        const [object = "", name = "", symbolic] = line.split(" ")
        return symbolic ? [] : [{ object, name }]
      }),
      ...references.filter((each) => !each.name.startsWith("refs/ren/")),
    ])
  })

  // oxlint-disable-next-line ren/no-comments -- The files that the chat deleted but still has in its index are never written: on a Mac, one of them can be the older name of a file that is there.
  const withoutDeleted = Effect.fnUntraced(function* (at: Git.Options, packed: string, staged: string) {
    const deleted = yield* Failure.attempt(() => readFile(join(packed, "deleted"), "utf8"))
    if (!deleted) return staged
    const withIndex = { ...at, variables: { ...at.variables, GIT_INDEX_FILE: join(packed, "index") } }
    yield* git(["read-tree", staged], withIndex)
    yield* git(["update-index", "-z", "--force-remove", "--stdin"], { ...withIndex, input: `${deleted}\0` })
    return (yield* git(["write-tree"], withIndex)).trim()
  })

  const fill = Effect.fnUntraced(function* (input: SessionFilesApi.UnpackInput, incoming: string, packed: string) {
    yield* Failure.attempt(async () => {
      await rm(packed, { recursive: true, force: true })
      await mkdir(packed, { recursive: true })
      await mkdir(incoming, { recursive: true })
    })
    const names = yield* makeNames(packed)
    const files: Array<string> = []
    const manifest = yield* Effect.cached(
      Failure.attempt(() => readFile(join(packed, "manifest.json"), "utf8")).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(SessionFiles.PackFormat))),
        Effect.mapError(() => new Failure.Failed({ message: "The archive has no manifest" })),
        Effect.filterOrFail(
          (found) => found.format <= SessionFiles.packFormat,
          () =>
            new SessionFilesApi.UnpackFailedError({
              reason: "newerFormat",
              message: "The files were packed by a newer version of Ren. Update Ren on this machine.",
            }),
        ),
      ),
    )
    yield* Archive.extract(
      Storage.download(input.link, yield* freeBytes(packed)).pipe(
        Archive.decompress,
        Archive.atMost(limits.maxUnpackedBytes),
      ),
      { folder: packed, linksWithin: join(packed, "files"), replaces: false },
      Effect.fnUntraced(function* (path: string) {
        if (path !== "manifest.json") yield* manifest
        if (!path.startsWith("files/")) return
        const inChat = path.slice("files/".length)
        yield* names.claim(inChat)
        files.push(inChat)
      }),
    )
    const repositories = (yield* manifest).repositories
      .map((repository, index) => ({ repository, packed: join(packed, "repositories", String(index)) }))
      .toSorted((one, other) => (one.repository.path < other.repository.path ? -1 : 1))
    const paths = repositories.map((each) => each.repository.path)
    const nested = paths.filter((path) => path !== ".")
    yield* Effect.forEach(nested, Folder.check, { discard: true })
    yield* Effect.forEach(nested, names.claim, { discard: true })
    yield* keepRepositories(incoming, new Set(paths.map((path) => join(incoming, path))))
    yield* Effect.forEach(repositories, (each) => restore(incoming, each.repository, each.packed, names), {
      discard: true,
    })
    yield* Effect.forEach(
      files,
      (path) =>
        Effect.andThen(
          Folder.makeParents(incoming, path),
          Failure.attempt(() => rename(join(packed, "files", path), join(incoming, path))),
        ),
      { discard: true },
    )
    yield* Effect.forEach(
      (yield* manifest).emptyFolders ?? [],
      (path) =>
        Folder.check(path).pipe(
          Effect.andThen(names.claim(path)),
          Effect.andThen(Folder.makeParents(incoming, `${path}/.`)),
        ),
      { discard: true },
    )
    return (yield* manifest).leftBehind ?? []
  })

  const writeMark = Effect.fnUntraced(function* (incoming: string, mark: Folder.Mark) {
    yield* Folder.makeParents(incoming, Folder.markPath)
    yield* Failure.attempt(async () => {
      if (await Bun.file(join(incoming, ".git/HEAD")).exists()) {
        await mkdir(join(incoming, ".git/info"), { recursive: true })
        await writeFile(join(incoming, ".git/info/exclude"), `/${Folder.markPath}\n`)
      }
      const path = join(incoming, Folder.markPath)
      await writeFile(`${path}.new`, Schema.encodeSync(Schema.fromJsonString(Folder.Mark))(mark))
      await rename(`${path}.new`, path)
    })
  })

  // oxlint-disable-next-line ren/no-comments -- The mark names the older folder before that folder gets its new name, so a call after a crash gives the same answer.
  const finish = Effect.fnUntraced(function* (folder: string, incoming: string, moveId: SessionFiles.MoveID) {
    const older = yield* Folder.exists(folder)
    const pending = yield* Folder.readMark(incoming, moveId)
    if (!older && Option.isSome(pending)) {
      yield* Failure.attempt(() => rename(incoming, folder))
      return pending.value
    }
    const isEmpty =
      older &&
      (yield* Failure.attempt(async () => (await lstat(folder)).isDirectory() && (await readdir(folder)).length === 0))
    const now = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis))
    const renamedFolder = older && !isEmpty ? Folder.olderNameOf(folder, now) : null
    const before = yield* Folder.olderThan(folder)
    const mark: Folder.Mark = {
      moveId,
      renamedFolder,
      olderFolders: [...before, ...(renamedFolder ? [renamedFolder] : [])],
      ...(Option.isSome(pending) && pending.value.leftBehind && { leftBehind: pending.value.leftBehind }),
    }
    yield* writeMark(incoming, mark)
    yield* Failure.attempt(async () => {
      if (renamedFolder) await rename(folder, renamedFolder)
      await rename(incoming, folder)
    })
    return mark
  })

  return Effect.fnUntraced(function* (input: SessionFilesApi.UnpackInput, folder: string) {
    const incoming = yield* Folder.incomingOf(folder, input.moveId)
    const packed = `${incoming}.pack`
    const removePacked = Effect.ignore(Failure.attempt(() => rm(packed, { recursive: true, force: true })))
    return yield* Effect.gen(function* () {
      const ready = yield* Folder.readMark(folder, input.moveId)
      if (Option.isSome(ready)) return ready.value
      if (Option.isNone(yield* Folder.readMark(incoming, input.moveId)))
        yield* fill(input, incoming, packed).pipe(
          Effect.tapError((failure) =>
            failure._tag === "SessionFiles.Failed" && Failure.isDiskFull(failure)
              ? Effect.ignore(Failure.attempt(() => rm(incoming, { recursive: true, force: true })))
              : Effect.void,
          ),
          Effect.flatMap((leftBehind) =>
            Effect.flatMap(Folder.olderThan(folder), (olderFolders) =>
              writeMark(incoming, { moveId: input.moveId, renamedFolder: null, olderFolders, leftBehind }),
            ),
          ),
        )
      const isReady = yield* Folder.readMark(incoming, input.moveId)
      if (input.staysAside && Option.isSome(isReady)) return isReady.value
      return yield* finish(folder, incoming, input.moveId)
    }).pipe(Effect.ensuring(removePacked))
  })
}
