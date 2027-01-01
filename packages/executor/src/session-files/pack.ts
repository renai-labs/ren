export * as Pack from "./pack.js"

import { SessionFilesApi } from "@ren/hand-api/session-files-api"
import { SessionFiles } from "@ren/schema/session-files"
import { Effect, Schema, Stream } from "effect"
import { Tar } from "effect/encoding"
import { copyFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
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

export const make = (git: Git.Run) => {
  const survey = Survey.make(git)

  // oxlint-disable-next-line ren/no-comments -- The bundle is made in a repository of its own that borrows the objects, so nothing is written to the chat's repository or to the repository of a worktree.
  const collect = Effect.fnUntraced(function* (repository: Survey.FoundRepository, directory: string) {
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
          Stream.mapEffect((entry) => Archive.entriesOf("", entry)),
          Stream.flatMap(Stream.fromIterable),
        ),
      ),
    )
    return references
  })

  const send = Effect.fnUntraced(function* (input: SessionFilesApi.PackInput, folder: string, outgoing: string) {
    const found = yield* survey(folder)
    if (input.mustExist && found.isMissing)
      return yield* new SessionFilesApi.PackFailedError({ reason: "noFolder", message: `${folder} does not exist` })
    const size = Survey.sizeOf(found)
    if (size > input.maxBytes) return yield* tooLarge(size, input.maxBytes)
    yield* Failure.attempt(() => mkdir(outgoing, { recursive: true }))
    const directoryOf = (index: number) => join(outgoing, String(index))
    const references = yield* Effect.forEach(found.repositories, (repository, index) =>
      collect(repository, directoryOf(index)),
    )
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
      olderFolders: yield* Folder.olderBeside(folder),
    }
    if (input.unless === fingerprint) return { ...packed, isSent: false, sizeBytes: 0 }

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
          Stream.mapEffect((entry) => Archive.entriesOf("files/", entry)),
          Stream.flatMap(Stream.fromIterable),
        ),
      ),
      Archive.encode,
      Archive.compress,
      (bytes) => Archive.save(archive, bytes),
    )
    const sizeBytes = (yield* Failure.attempt(() => stat(archive))).size
    if (sizeBytes > input.maxBytes) return yield* tooLarge(sizeBytes, input.maxBytes)
    yield* Storage.upload(input.link, archive, sizeBytes)
    return { ...packed, isSent: true, sizeBytes }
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
      Effect.andThen(send(input, folder, `${folder}.outgoing-${crypto.randomUUID()}`)),
      Effect.ensuring(Effect.ignore(remove)),
    )
  })
}
