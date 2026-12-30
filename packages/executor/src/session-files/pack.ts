export * as Pack from "./pack.js"

import { SessionFilesApi } from "@ren/hand-api/session-files-api"
import { SessionFiles } from "@ren/schema/session-files"
import { Clock, Effect, Schema, Stream } from "effect"
import { Tar } from "effect/encoding"
import { copyFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises"
import { basename, dirname, join, relative } from "node:path"
import { Archive } from "./archive.js"
import { Failure } from "./failure.js"
import { Folder } from "./folder.js"
import { Git } from "./git.js"
import { References } from "./references.js"
import { Storage } from "./storage.js"
import { Survey } from "./survey.js"

// oxlint-disable-next-line ren/no-comments -- One date for every commit of an index, so an index that did not change gives the same fingerprint.
const epoch = "@0 +0000"

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u

const megabytes = (bytes: number) => `${Math.ceil(bytes / 1_000_000)} MB`

const tooLarge = (sizeBytes: number, maxBytes: number) =>
  new SessionFilesApi.PackFailedError({
    reason: "tooLarge",
    message: `The files are ${megabytes(sizeBytes)}, and at most ${megabytes(maxBytes)} can move`,
    sizeBytes,
  })

const maxPasses = 3

const entriesIn = (found: Survey.Found) => [
  ...found.files,
  ...found.repositories.flatMap((repository) => repository.changes),
]

const historyOf = (found: Survey.Found) =>
  JSON.stringify(found.repositories.map((repository) => [repository.identity, repository.references]))

export const make = (git: Git.Run, options: Survey.Options) => {
  const survey = Survey.make(git, options)

  // oxlint-disable-next-line ren/no-comments -- The bundle is made in a repository of its own that borrows the objects, so nothing is written to the chat's repository or to the repository of a worktree.
  const collect = Effect.fnUntraced(function* (
    repository: Survey.FoundRepository,
    directory: string,
    reading: Archive.Reading,
  ) {
    const settings = repository.settings
    const source = { directory: repository.directory, repository: "worktree", settings } as const
    const collected = { directory: join(directory, "collected"), repository: "bare", settings } as const
    const gitPaths = ["objects", "index", "shallow"].flatMap((name) => ["--git-path", name])
    const [objects = "", index = "", shallow = "", format = ""] = Git.linesOf(
      yield* git(["rev-parse", "--path-format=absolute", ...gitPaths, "--show-object-format"], source),
    )
    yield* Failure.attempt(() => mkdir(collected.directory, { recursive: true }))
    yield* Git.init(git, collected.directory, "--bare", `--object-format=${format}`)
    const copied = join(directory, "index")
    yield* Failure.attempt(async () => {
      await mkdir(join(collected.directory, "objects/info"), { recursive: true })
      await writeFile(join(collected.directory, "objects/info/alternates"), `${objects}\n`)
      if (await Bun.file(shallow).exists()) await copyFile(shallow, join(collected.directory, "shallow"))
      if (await Bun.file(index).exists()) await copyFile(index, copied)
    })
    const withIndex = {
      ...source,
      variables: { GIT_INDEX_FILE: copied, GIT_OBJECT_DIRECTORY: join(collected.directory, "objects") },
    }
    if (repository.takenFromHead.length > 0) {
      const taken = new Set(repository.takenFromHead)
      const inHead = repository.identity.head ? yield* git(["ls-tree", "-r", "-z", "HEAD"], source) : ""
      const none = "0".repeat(format === "sha256" ? 64 : 40)
      yield* git(["update-index", "-z", "--index-info"], {
        ...withIndex,
        input: [
          ...repository.takenFromHead.map((path) => `0 ${none}\t${path}`),
          ...Git.linesOf(inHead, "\0").filter((line) => taken.has(line.slice(line.indexOf("\t") + 1))),
        ]
          .map((line) => `${line}\0`)
          .join(""),
      })
    }
    const tree = (yield* git(["write-tree"], withIndex)).trim()
    const staged = (yield* git(
      ["commit-tree", tree, "-m", "index", ...(repository.identity.head ? ["-p", repository.identity.head] : [])],
      { ...withIndex, variables: { ...withIndex.variables, GIT_AUTHOR_DATE: epoch, GIT_COMMITTER_DATE: epoch } },
    )).trim()
    const references = [...repository.references, { name: "refs/ren/index", object: staged }]
    // oxlint-disable-next-line ren/no-comments -- The work that reads every new commit and every changed file. A pack that sends nothing leaves it out.
    const write = Effect.gen(function* () {
      yield* References.write(
        collected.directory,
        [...new Set(references.map((reference) => reference.object))].map((object) => ({
          object,
          name: `refs/ren/${object}`,
        })),
      )
      yield* git(["bundle", "create", "--quiet", "../commits.bundle", "--all", "--stdin"], {
        ...collected,
        input: repository.excluded.map((commit) => `^${commit}\n`).join(""),
      })
      yield* Archive.save(
        join(directory, "changes.tar"),
        Archive.encode(
          Stream.fromIterable(repository.changes).pipe(
            Stream.mapEffect((entry) => Archive.entriesOf("", entry, reading)),
            Stream.flatMap(Stream.fromIterable),
          ),
        ),
      )
    })
    return { references, write }
  })

  // oxlint-disable-next-line ren/no-comments -- One archive of the folder as a survey saw it, and what did not stand still meanwhile.
  const packOnce = Effect.fnUntraced(function* (
    input: SessionFilesApi.PackInput,
    folder: string,
    outgoing: string,
    restless: ReadonlySet<string>,
  ) {
    const startedAt = yield* Clock.currentTimeMillis
    const found = yield* survey.files(folder)
    if (input.mustExist && found.isMissing)
      return yield* new SessionFilesApi.PackFailedError({ reason: "noFolder", message: `${folder} does not exist` })
    const size = Survey.sizeOf(found)
    if (size > input.maxBytes) return yield* tooLarge(size, input.maxBytes)
    const reading: Archive.Reading = {
      unsettled: new Set(),
      gone: new Set(),
      restless,
      copies: join(outgoing, "copies"),
    }
    yield* Failure.attempt(() => mkdir(reading.copies, { recursive: true }))
    const directoryOf = (index: number) => join(outgoing, String(index))
    const collected = yield* Effect.forEach(found.repositories, (repository, index) =>
      collect(repository, directoryOf(index), reading),
    )
    const references = collected.map((each) => each.references)
    const repositories = found.repositories.map((repository) => repository.identity)
    const versionOf = (entry: Survey.Found["files"][number]) => [
      entry.path,
      entry.mode,
      entry.size,
      entry.target,
      entry.version,
    ]
    const fingerprint = new Bun.CryptoHasher("sha256")
      .update(
        JSON.stringify([
          SessionFiles.packFormat,
          repositories,
          references,
          found.repositories.map((repository) => [
            repository.changes.map(versionOf),
            repository.deleted,
            repository.largeFiles.map((file) => file.id),
            repository.excluded,
          ]),
          found.files.map(versionOf),
          found.emptyFolders,
        ]),
      )
      .digest("hex")
    const packed = {
      fingerprint,
      repositories,
      leftBehind: Survey.leftBehindOf(found),
      onlyHere: found.onlyHere,
      olderFolders: yield* Folder.olderBeside(folder),
    }
    if (input.unless === fingerprint) return { packed }

    const known = yield* survey.withHidden(folder, found)
    yield* Effect.forEach(collected, (each) => each.write, { discard: true })
    const archive = join(outgoing, "pack.tar.gz")
    const manifest = Schema.encodeSync(Schema.fromJsonString(SessionFiles.PackFormat))({
      format: SessionFiles.packFormat,
      repositories,
      emptyFolders: found.emptyFolders,
    })
    yield* Stream.make(Tar.file("manifest.json", manifest)).pipe(
      Stream.concat(
        Stream.fromIterable(
          found.repositories.flatMap((repository, index) => [
            ...["commits.bundle", "changes.tar"].map((name) =>
              Archive.file(`repositories/${index}/${name}`, join(directoryOf(index), name)),
            ),
            Effect.succeed(Tar.file(`repositories/${index}/deleted`, repository.deleted.join("\0"))),
            Effect.succeed(
              Tar.file(
                `repositories/${index}/references`,
                (references.at(index) ?? []).map((each) => `${each.object} ${each.name}\n`).join(""),
              ),
            ),
            Effect.succeed(
              Tar.file(
                `repositories/${index}/large-files`,
                repository.checkedOutLargeFiles.map((file) => `${file.id} ${file.path}\0`).join(""),
              ),
            ),
            Effect.succeed(
              Tar.file(`repositories/${index}/shallow`, repository.shallow.map((commit) => `${commit}\n`).join("")),
            ),
            ...repository.largeFiles.map((file) => Archive.file(`repositories/${index}/large/${file.id}`, file.source)),
          ]),
        ).pipe(Stream.mapEffect((entry) => entry)),
      ),
      Stream.concat(
        Stream.fromIterable(found.files).pipe(
          Stream.mapEffect((entry) => Archive.entriesOf("files/", entry, reading)),
          Stream.flatMap(Stream.fromIterable),
        ),
      ),
      Archive.encode,
      Archive.compress,
      (bytes) => Archive.save(archive, bytes),
    )
    const after = yield* survey.files(folder)
    const surveyed = new Set(entriesIn(found).map((entry) => entry.source))
    const isMissed = (entry: Folder.Entry) =>
      surveyed.has(entry.source) ? reading.gone.has(entry.source) : entry.changedAt < startedAt
    return {
      packed: { ...packed, leftBehind: Survey.leftBehindOf(known), onlyHere: known.onlyHere },
      archive,
      unsettled: reading.unsettled,
      // oxlint-disable-next-line ren/no-comments -- A file with a new name is in the archive under neither. A file made since the start is not of this archive, and the next one has it. A file that is gone at the end too was deleted.
      hasMissed: entriesIn(after).some(isMissed),
      hasSameHistory: historyOf(found) === historyOf(after),
      mustBeWhole: new Set(
        found.repositories.flatMap((repository) =>
          repository.checkedOutLargeFiles.map((file) => join(repository.directory, file.path)),
        ),
      ),
    }
  })

  // oxlint-disable-next-line ren/no-comments -- Only an archive with every file of the folder, each with the bytes of one version, takes the place of an older copy. So the folder is packed again after a change. A file that something writes to all the time never stands still, such as the log of a server: it goes as it was read, with its name, or such a chat would never have a copy.
  const packSettled = (
    input: SessionFilesApi.PackInput,
    folder: string,
    outgoing: string,
    before: { readonly nth: number; readonly restless: ReadonlySet<string> },
  ): Effect.Effect<SessionFilesApi.Packed, Failure.Failed | SessionFilesApi.PackFailedError> =>
    Effect.gen(function* () {
      const pass = join(outgoing, String(before.nth))
      const made = yield* packOnce(input, folder, pass, before.restless)
      if (!made.archive) return { ...made.packed, isSent: false, sizeBytes: 0 }
      const unsettled = [...made.unsettled]
      const isWhole =
        !made.hasMissed && unsettled.every((path) => before.restless.has(path) && !made.mustBeWhole.has(path))
      const names = unsettled.map((path) => relative(folder, path)).toSorted()
      if (!isWhole || (!made.hasSameHistory && before.nth < maxPasses)) {
        if (before.nth >= maxPasses)
          return yield* new Failure.Failed({
            message: `Files changed again and again while they were copied${names.length > 0 ? `: ${names.slice(0, 5).join(", ")}` : ""}`,
          })
        yield* Failure.attempt(() => rm(pass, { recursive: true, force: true }))
        return yield* packSettled(input, folder, outgoing, {
          nth: before.nth + 1,
          restless: new Set([...before.restless, ...unsettled]),
        })
      }
      const archive = made.archive
      const sizeBytes = (yield* Failure.attempt(() => stat(archive))).size
      if (sizeBytes > input.maxBytes) return yield* tooLarge(sizeBytes, input.maxBytes)
      yield* Storage.upload(input.link, archive, sizeBytes)
      const changing = names.map((name) => `${name}, which changed while it was copied`)
      return {
        ...made.packed,
        leftBehind: [...changing, ...made.packed.leftBehind],
        onlyHere: [...changing, ...made.packed.onlyHere],
        isSent: true,
        sizeBytes,
      }
    })

  return Effect.fnUntraced(function* (input: SessionFilesApi.PackInput, folder: string) {
    // oxlint-disable-next-line ren/no-comments -- A pack that was killed leaves its folder. The name has a random part that only this file makes, so no folder of a person is deleted.
    const isOfPack = (name: string) =>
      name.startsWith(`${basename(folder)}.outgoing-`) && uuid.test(name.slice(basename(folder).length + 10))
    const remove = Failure.attempt(async () => {
      const siblings = await readdir(dirname(folder)).catch(() => [])
      await Promise.all(
        siblings.filter(isOfPack).map((name) => rm(join(dirname(folder), name), { recursive: true, force: true })),
      )
    })
    return yield* remove.pipe(
      Effect.andThen(
        packSettled(input, folder, `${folder}.outgoing-${crypto.randomUUID()}`, { nth: 1, restless: new Set() }),
      ),
      Effect.ensuring(Effect.ignore(remove)),
    )
  })
}
