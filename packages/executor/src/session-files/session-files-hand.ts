export * as SessionFilesHand from "./session-files-hand.js"

import { SessionFilesApi } from "@ren/hand-api/session-files-api"
import { Duration, Effect, Semaphore } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { realpath } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { Failure } from "./failure.js"
import { Folder } from "./folder.js"
import { Git } from "./git.js"
import { Pack } from "./pack.js"
import { Prepare } from "./prepare.js"
import { Storage } from "./storage.js"
import { Survey } from "./survey.js"
import { Unpack } from "./unpack.js"

// oxlint-disable-next-line ren/no-comments -- The caller stops waiting at the answer limit of a call, so the reason must leave this machine before it.
const answersEarlierBy = Duration.seconds(10)

const limitOf = (call: keyof typeof SessionFilesApi.answerWithinMs, withinMs = Number.POSITIVE_INFINITY) =>
  Duration.min(
    Duration.millis(withinMs),
    Duration.subtract(Duration.millis(SessionFilesApi.answerWithinMs[call]), answersEarlierBy),
  )

const tooSlow = (limit: Duration.Duration) => `It took longer than ${Duration.format(limit)}`

const defaultMaxUnpackedBytes = 1_000_000_000

export const make = (hand: {
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]
  readonly variables: () => Readonly<Record<string, string>>
  readonly maxUnpackedBytes?: number
  readonly searchFor?: Duration.Duration
}) => {
  const git = Git.make(hand)
  const survey = Survey.make(git, hand)
  const pack = Pack.make(git, hand)
  const prepare = Prepare.make(git)
  const unpack = Unpack.make(git, { maxUnpackedBytes: hand.maxUnpackedBytes ?? defaultMaxUnpackedBytes })
  const locks = new Map<string, Semaphore.Semaphore>()

  // oxlint-disable-next-line ren/no-comments -- Only the folder above is followed. If the chat's folder itself is a link, it leads to a folder of a person.
  const realFolder = (folder: string) =>
    Failure.attempt(() => realpath(dirname(folder))).pipe(
      Effect.map((parent) => join(parent, basename(folder))),
      Effect.orElseSucceed(() => resolve(folder)),
    )

  const oneAtATime = <A, E>(path: string, run: (folder: string) => Effect.Effect<A, E>) =>
    Effect.flatMap(realFolder(path), (folder) => {
      const lock = locks.get(folder) ?? Semaphore.makeUnsafe(1)
      locks.set(folder, lock)
      return lock.withPermit(run(folder))
    })

  return {
    inspect: Effect.fn("SessionFiles.inspect")(function* (input: { readonly folder: string }) {
      const limit = limitOf("sessionFiles.inspect")
      const folder = yield* realFolder(input.folder)
      const found = yield* survey.files(folder).pipe(
        Effect.flatMap((files) => survey.withHidden(folder, files)),
        Effect.mapError((failure) => new SessionFilesApi.SessionFilesError({ message: failure.message })),
        Effect.timeoutOrElse({
          duration: limit,
          orElse: () => Effect.fail(new SessionFilesApi.SessionFilesError({ message: tooSlow(limit) })),
        }),
      )
      return {
        repositories: found.repositories.map((repository) => ({
          path: repository.identity.path,
          url: repository.identity.url,
          ...(repository.identity.ownUrl && { ownUrl: repository.identity.ownUrl }),
          base: repository.identity.base,
          remoteCommits: repository.identity.remoteCommits ?? [],
          head: repository.identity.head,
          branch: repository.identity.branch,
          unpushedCommits: repository.unpushedCommits,
          changedFiles: repository.changedFiles,
          isWorktree: repository.isWorktree,
        })),
        isEmpty: Survey.isEmpty(found),
        ...(found.isMissing && { isMissing: true as const }),
        otherFiles: found.files.length,
        sizeBytes: Survey.sizeOf(found),
        leftBehind: Survey.leftBehindOf(found),
        olderFolders: yield* Folder.olderBeside(folder),
      }
    }),
    prepare: Effect.fn("SessionFiles.prepare")(function* (input: SessionFilesApi.PrepareInput) {
      const limit = limitOf("sessionFiles.prepare")
      yield* oneAtATime(input.folder, (folder) => prepare(input, folder)).pipe(
        Effect.catchTag("SessionFiles.Failed", (failure) =>
          Effect.fail(new SessionFilesApi.SessionFilesError({ message: failure.message })),
        ),
        Effect.timeoutOrElse({
          duration: limit,
          orElse: () => Effect.fail(new SessionFilesApi.SessionFilesError({ message: tooSlow(limit) })),
        }),
      )
    }),
    pack: Effect.fn("SessionFiles.pack")(function* (input: SessionFilesApi.PackInput) {
      const limit = limitOf("sessionFiles.pack", input.withinMs)
      return yield* oneAtATime(input.folder, (folder) => pack(input, folder)).pipe(
        Effect.catchTag("SessionFiles.Failed", (failure) =>
          Effect.fail(
            new SessionFilesApi.PackFailedError({
              reason: failure.code === Storage.linkExpired ? "linkExpired" : "failed",
              message: failure.message,
              ...(failure.code === Storage.isAway && { isStorageAway: true }),
            }),
          ),
        ),
        Effect.timeoutOrElse({
          duration: limit,
          orElse: () =>
            Effect.fail(new SessionFilesApi.PackFailedError({ reason: "tooSlow", message: tooSlow(limit) })),
        }),
      )
    }),
    unpack: Effect.fn("SessionFiles.unpack")(function* (input: SessionFilesApi.UnpackInput) {
      const limit = limitOf("sessionFiles.unpack", input.withinMs)
      const mark = yield* oneAtATime(input.folder, (folder) => unpack(input, folder)).pipe(
        Effect.catchTag("SessionFiles.Failed", (failure) => Effect.fail(unpackFailure(failure))),
        Effect.timeoutOrElse({
          duration: limit,
          orElse: () =>
            Effect.fail(new SessionFilesApi.UnpackFailedError({ reason: "tooSlow", message: tooSlow(limit) })),
        }),
      )
      return {
        renamedFolder: mark.renamedFolder,
        olderFolders: mark.olderFolders ?? [],
        leftBehind: mark.leftBehind ?? [],
      }
    }),
  }
}

const unpackFailure = (failure: Failure.Failed) => {
  if (failure.code === Storage.linkExpired)
    return new SessionFilesApi.UnpackFailedError({ reason: "linkExpired", message: failure.message })
  return new SessionFilesApi.UnpackFailedError({
    reason: Failure.isDiskFull(failure) ? "noSpace" : "failed",
    message: failure.message,
    ...(failure.code === Storage.isAway && { isStorageAway: true }),
  })
}
