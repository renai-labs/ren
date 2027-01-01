export * as DeviceDrives from "./drives.js"

import { DriveApi } from "@ren/hand-api/drive-api"
import { HandApi } from "@ren/hand-api/hand-api"
import type { Brain } from "@ren/schema/brain"
import type { Space } from "@ren/schema/space"
import { Clock, Context, Duration, Effect, Exit, Layer, Option, Scope, Semaphore, Stream } from "effect"
import { watch } from "node:fs"
import { mkdir, readdir, rm } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { DriveDisk } from "./disk.js"
import { DriveFolder } from "./folder.js"
import { DriveTransfer } from "./transfer.js"

export interface Waiting extends DriveApi.Ref {
  readonly files: ReadonlyArray<string>
  readonly refused: ReadonlyArray<string>
  readonly isReadable: boolean
}

export interface Interface {
  readonly download: (input: {
    readonly path: string
    readonly link: DriveApi.Link
  }) => Effect.Effect<void, DriveApi.TransferFailedError | HandApi.FileSystemError>
  readonly open: (input: DriveApi.OpenInput) => Effect.Effect<void, HandApi.FileSystemError>
  readonly work: (brain: Brain.ID, ref: DriveApi.Ref) => Stream.Stream<DriveApi.Event>
  readonly transfer: (
    input: DriveApi.Ref & Parameters<DriveFolder.Interface["transfer"]>[0],
  ) => ReturnType<DriveFolder.Interface["transfer"]>
  readonly answer: (
    input: DriveApi.Ref & { readonly path: string; readonly offer: string; readonly answer: DriveApi.Answer },
  ) => Effect.Effect<void>
  readonly fetch: (
    brain: Brain.ID,
    input: DriveApi.Ref & { readonly path: string },
  ) => Effect.Effect<void, HandApi.FileNotFoundError | DriveApi.TransferFailedError>
  readonly put: (
    input: DriveApi.Ref & { readonly path: string; readonly from: string },
  ) => Effect.Effect<
    void,
    HandApi.FileNotFoundError | HandApi.WrongKindError | HandApi.FileTooLargeError | HandApi.FileSystemError
  >
  readonly saved: (
    input: DriveApi.Ref & { readonly path: string },
  ) => Effect.Effect<{ readonly path: string }, HandApi.FileNotFoundError | DriveApi.TransferFailedError>
  // oxlint-disable-next-line ren/no-comments -- For a file that somebody deletes in the drive. The version of this device is kept for a while, because it can have changes that the drive never got.
  readonly remove: (
    input: DriveApi.Ref & { readonly path: string },
  ) => Effect.Effect<
    { readonly wasHere: boolean; readonly tag: string | null },
    HandApi.FileSystemError | DriveApi.TransferFailedError
  >
  readonly waiting: Effect.Effect<ReadonlyArray<Waiting>>
  readonly close: (ref: DriveApi.Ref) => Effect.Effect<void, HandApi.FileSystemError>
  // oxlint-disable-next-line ren/no-comments -- Takes away the copy of each space that cannot use this device any more.
  readonly keepOnly: (spaceIds: ReadonlyArray<Space.ID>) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/executor/DeviceDrives") {}

export interface Options extends DriveFolder.Options {
  readonly root: string
  // oxlint-disable-next-line ren/no-comments -- How often a brain that listens hears how the drive stands.
  readonly beatEvery?: Duration.Duration
}

const beatEvery = Duration.seconds(15)

// oxlint-disable-next-line ren/no-comments -- The system can miss a change, so the executor also looks by itself.
const lookEvery = Duration.seconds(10)

const lookSoon = Duration.seconds(1)

const unusedFor = Duration.days(14)

const nameOf = (ref: DriveApi.Ref) => `${ref.kind}:${ref.spaceId}`

interface Opened {
  readonly folder: DriveFolder.Interface
  readonly path: string
  readonly scope: Scope.Closeable
}

export const layer = (options: Options) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const folders = new Map<string, Opened>()
      const lock = yield* Semaphore.make(1)
      const parent = yield* Effect.scope

      const look = Effect.fnUntraced(function* (path: string, folder: DriveFolder.Interface) {
        const changed = folder.changed
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const watcher = watch(path, { recursive: true }, (_event, name) => {
              if (!name?.startsWith(DriveDisk.own) && name !== DriveDisk.list) changed.openUnsafe()
            })
            watcher.on("error", () => undefined)
            return watcher
          }),
          (watcher) => Effect.sync(() => watcher.close()),
        ).pipe(Effect.ignoreCause)
        yield* Effect.gen(function* () {
          const [took, isAgain] = yield* folder.check.pipe(
            Effect.catch((error) =>
              Effect.logWarning(`The drive folder ${path} could not be read`, error).pipe(Effect.as(false)),
            ),
            Effect.timed,
          )
          // oxlint-disable-next-line ren/no-comments -- A look reads the whole folder. In a large one, where each file that arrives is a change, it must not run all the time.
          const rest = Duration.min(Duration.times(took, 4), lookEvery)
          if (isAgain) return yield* Effect.sleep(Duration.max(lookSoon, rest))
          yield* changed.await.pipe(Effect.timeoutOption(lookEvery), Effect.andThen(Effect.sleep(rest)))
          yield* changed.close
        }).pipe(Effect.forever)
      })

      const start = Effect.fnUntraced(function* (ref: DriveApi.Ref, path: string) {
        const opened = folders.get(nameOf(ref))
        if (opened?.path === path) return opened.folder
        if (opened) yield* Scope.close(opened.scope, Exit.void)
        const folder = yield* DriveFolder.make(path, ref, options)
        const scope = yield* Scope.fork(parent)
        yield* Scope.addFinalizer(scope, Effect.ignore(folder.flush))
        yield* look(path, folder).pipe(Scope.provide(scope), Effect.withErrorReporting, Effect.forkIn(scope))
        folders.set(nameOf(ref), { folder, path, scope })
        return folder
      })

      // oxlint-disable-next-line ren/no-comments -- The folders from before a restart of the executor. Their files can still wait for the drive.
      const known = Effect.gen(function* () {
        const names = yield* Effect.promise(() => readdir(options.root).catch(() => []))
        return yield* Effect.forEach(names, (name) => {
          const path = join(options.root, name)
          return Effect.map(
            DriveFolder.readState(path),
            Option.map((state) => ({ path, state })),
          )
        }).pipe(Effect.map((all) => all.flatMap(Option.toArray)))
      })

      const stop = Effect.fnUntraced(function* (ref: DriveApi.Ref) {
        const opened = folders.get(nameOf(ref))
        folders.delete(nameOf(ref))
        if (opened) yield* Scope.close(opened.scope, Exit.void)
      })

      const close = Effect.fnUntraced(function* (ref: DriveApi.Ref, path: string) {
        yield* stop(ref)
        const folder = yield* DriveFolder.make(path, ref, options)
        yield* folder.close
      })

      const closeQuietly = (each: { readonly path: string; readonly state: DriveApi.Ref }) =>
        close({ spaceId: each.state.spaceId, kind: each.state.kind }, each.path).pipe(
          Effect.catch((error) => Effect.logWarning(`The drive folder ${each.path} could not be removed`, error)),
        )

      const found = (ref: DriveApi.Ref) => Option.fromNullishOr(folders.get(nameOf(ref))?.folder)

      const notOpen = (path: string) =>
        new DriveApi.TransferFailedError({
          path,
          reason: "failed",
          message: "The drive is not open on this device yet.",
        })

      const resume = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const isUnused = (each: { readonly state: { readonly usedAt: number } }) =>
          now - each.state.usedAt > Duration.toMillis(unusedFor)
        yield* Effect.forEach((yield* known).filter(isUnused), closeQuietly, { discard: true })
        // oxlint-disable-next-line ren/no-comments -- Also a folder that stayed because it has a file that the drive does not have.
        yield* Effect.forEach(
          yield* known,
          (each) =>
            start({ spaceId: each.state.spaceId, kind: each.state.kind }, each.path).pipe(
              Effect.catch((error) => Effect.logWarning(`The drive folder ${each.path} could not be opened`, error)),
            ),
          { discard: true },
        )
      })
      yield* resume.pipe(lock.withPermits(1))

      return Service.of({
        download: Effect.fnUntraced(function* (input) {
          const incoming = join(dirname(input.path), `.${crypto.randomUUID()}.incoming`)
          yield* Effect.tryPromise({
            try: () => mkdir(dirname(input.path), { recursive: true }),
            catch: DriveTransfer.failed(input.path, "The folder of the file could not be made."),
          })
          yield* DriveTransfer.download({ path: input.path, link: input.link, to: incoming })
          yield* Effect.try({
            try: () => DriveDisk.moveToFree(incoming, input.path),
            catch: DriveTransfer.failed(input.path, "There is a file with this name already."),
          }).pipe(Effect.onError(() => Effect.promise(() => rm(incoming, { force: true }))))
        }),
        open: Effect.fnUntraced(function* (input) {
          if (dirname(input.folder) !== options.root || basename(input.folder).startsWith("."))
            return yield* new HandApi.FileSystemError({
              path: input.folder,
              message: `A drive is a folder directly in ${options.root}.`,
            })
          const folder = yield* start({ spaceId: input.spaceId, kind: input.kind }, input.folder).pipe(
            lock.withPermits(1),
          )
          yield* folder.open(input)
        }),
        work: (brain, ref) =>
          Option.match(found(ref), {
            onNone: () => Stream.succeed<DriveApi.Event>({ type: "wantsList" }),
            onSome: (folder) =>
              Stream.merge(
                folder.work(brain),
                Stream.tick(options.beatEvery ?? beatEvery).pipe(
                  Stream.mapEffect(() => folder.progress),
                  Stream.map((progress): DriveApi.Event => ({ type: folder.hasList() ? progress.state : "wantsList" })),
                ),
              ),
          }),
        transfer: (input) =>
          Option.match(found(input), {
            onNone: () => Effect.fail(notOpen(input.path)),
            onSome: (folder) => folder.transfer(input),
          }),
        answer: (input) =>
          Option.match(found(input), {
            onNone: () => Effect.void,
            onSome: (folder) => folder.answer(input.path, input.offer, input.answer),
          }),
        fetch: (brain, input) =>
          Option.match(found(input), {
            onNone: () => Effect.fail(notOpen(input.path)),
            onSome: (folder) => folder.fetch(brain, input.path),
          }),
        put: (input) =>
          Option.match(found(input), {
            onNone: () =>
              Effect.fail(new HandApi.FileSystemError({ path: input.path, message: notOpen(input.path).message })),
            onSome: (folder) => folder.put(input.path, input.from),
          }),
        saved: (input) =>
          Option.match(found(input), {
            onNone: () => Effect.fail(notOpen(input.path)),
            onSome: (folder) => folder.saved(input.path),
          }),
        remove: (input) =>
          Option.match(found(input), {
            onNone: () => Effect.succeed({ wasHere: false, tag: null }),
            onSome: (folder) => folder.remove(input.path),
          }),
        waiting: Effect.suspend(() =>
          Effect.forEach(
            folders.values(),
            (each) =>
              each.folder.waiting.pipe(
                Effect.map((waiting) => ({ ...waiting, isReadable: true })),
                Effect.catch((error) =>
                  Effect.logWarning(`The drive folder ${each.path} could not be read`, error).pipe(
                    Effect.as({ files: [], refused: [], isReadable: false }),
                  ),
                ),
                Effect.map((waiting) => ({ spaceId: each.folder.ref.spaceId, kind: each.folder.ref.kind, ...waiting })),
              ),
            { concurrency: 4 },
          ),
        ).pipe(
          Effect.map((all) =>
            all.filter((each) => each.files.length > 0 || each.refused.length > 0 || !each.isReadable),
          ),
        ),
        close: Effect.fnUntraced(function* (ref) {
          const opened = folders.get(nameOf(ref))
          if (opened) yield* close(ref, opened.path)
        }, lock.withPermits(1)),
        keepOnly: Effect.fnUntraced(function* (spaceIds) {
          const kept = new Set<string>(spaceIds)
          yield* Effect.forEach(
            (yield* known).filter((each) => !kept.has(each.state.spaceId)),
            closeQuietly,
            { discard: true },
          )
        }, lock.withPermits(1)),
      })
    }),
  )
