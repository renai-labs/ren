export * as Prepare from "./prepare.js"

import { SessionFilesApi } from "@ren/hand-api/session-files-api"
import type { SessionFiles } from "@ren/schema/session-files"
import { Effect, Option } from "effect"
import { mkdir, readdir, rm } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { Failure } from "./failure.js"
import { Folder } from "./folder.js"
import { Git } from "./git.js"
import { References } from "./references.js"

export const make = (git: Git.Run) => {
  const download = Effect.fnUntraced(function* (
    incoming: string,
    repository: SessionFiles.Repository & { readonly url: string },
    variables: Readonly<Record<string, string>>,
  ) {
    if (!Git.isDownloadable(repository.url))
      return yield* new Failure.Failed({ message: "Its address is not one of a git server" })
    yield* Git.checkCommits(repository)
    if (repository.path !== ".") yield* Folder.check(repository.path)
    yield* Folder.makeParents(incoming, `${repository.path}/.`)
    const directory = join(incoming, repository.path)
    yield* Git.removeLocks(directory)
    yield* Git.init(git, directory, ...Git.formatOf(repository))
    const plain = { directory, repository: "worktree", variables } as const
    const at = { ...plain, settings: (yield* Git.readPrograms(git, plain)).withoutHooks }
    yield* git(["config", "remote.origin.url", repository.url], at)
    if (repository.ownUrl) yield* git(["config", Git.ownUrlSetting, repository.ownUrl], at)
    yield* git(["config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"], at)
    const listed = Git.linesOf(
      yield* git(["ls-remote", "--symref", "origin", "HEAD", "refs/heads/*", "refs/tags/*"], at),
    )
    const onRemote = listed.flatMap((line): Array<References.Reference> => {
      const [object = "", name = ""] = line.split("\t")
      if (name.endsWith("^{}") || !References.isObject(object) || !References.isName(name)) return []
      return [{ object, name: name.replace(/^refs\/heads\//u, "refs/remotes/origin/") }]
    })
    const commits = Git.remoteCommitsOf(repository)
    const fetch = Effect.fnUntraced(function* (objects: ReadonlyArray<string>) {
      const missing = yield* Git.missingOf(git, at, [...new Set(objects)])
      if (missing.length === 0) return
      yield* git(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--stdin", "origin"], {
        ...at,
        input: missing.map((object) => `${object}\n`).join(""),
      })
    })
    yield* fetch(onRemote.map((each) => each.object))
    yield* fetch(commits).pipe(Effect.ignore)
    const lost = yield* Git.missingOf(git, at, commits)
    if (lost.length > 0) return yield* Git.lostBy(repository.path, lost.join(", "))
    yield* References.write(join(directory, ".git"), [
      ...onRemote,
      ...commits.map((commit) => ({ object: commit, name: `refs/ren/remote/${commit}` })),
    ])
    const main = listed.flatMap((line) => /^ref: refs\/heads\/([^\t]+)\tHEAD$/u.exec(line)?.at(1) ?? []).at(0)
    if (main) yield* git(["symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${main}`], at)
    const base = repository.base
    if (!base) return
    yield* git(["update-ref", "--no-deref", "HEAD", base], at)
    yield* git(["read-tree", "--reset", "-u", base], at)
  })

  return Effect.fnUntraced(function* (input: SessionFilesApi.PrepareInput, folder: string) {
    const incoming = yield* Folder.incomingOf(folder, input.moveId)
    const isUnpacked =
      Option.isSome(yield* Folder.readMark(folder, input.moveId)) ||
      Option.isSome(yield* Folder.readMark(incoming, input.moveId))
    if (isUnpacked) return
    yield* Failure.attempt(async () => {
      await mkdir(incoming, { recursive: true })
      const siblings = await readdir(dirname(folder))
      await Promise.all(
        siblings
          .filter(
            (name) =>
              name.startsWith(`${basename(folder)}.incoming-`) &&
              /^smv_\w+(?:\.pack)?$/u.test(name.slice(basename(folder).length + 10)) &&
              name !== basename(incoming),
          )
          .map((name) => rm(join(dirname(folder), name), { recursive: true, force: true })),
      )
    })
    yield* Effect.forEach(
      input.repositories.toSorted((one, other) => (one.path < other.path ? -1 : 1)),
      (repository) => {
        const url = repository.url
        if (!url) return Effect.void
        return download(incoming, { ...repository, url }, input.variables ?? {}).pipe(
          Effect.mapError(
            (failure) =>
              new SessionFilesApi.RepositoryFailedError({
                path: repository.path,
                url: Git.withoutLogin(url),
                message: failure.message,
              }),
          ),
        )
      },
      { discard: true },
    )
  })
}
