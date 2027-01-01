export * as DriveCopy from "./drive-copy.js"

import type { Drive } from "@ren/schema/drive"
import type { Space } from "@ren/schema/space"
import { Clock, Deferred, Duration, Effect, Option, Schedule, Schema, Scope, Semaphore, Stream } from "effect"
import type { DriveApi } from "./drive-api.js"
import { HandClient } from "./hand-client.js"

// oxlint-disable-next-line ren/no-comments -- Ren gives no link. `isFinal`: the same question gets the same answer, such as for a file that is too large.
export class NoLink extends Schema.TaggedError<NoLink>()("DriveCopy.NoLink", {
  message: Schema.String,
  isFinal: Schema.Boolean,
}) {}

export class Failed extends Schema.TaggedError<Failed>()("DriveCopy.Failed", { message: Schema.String }) {}

export type Wanted =
  | { readonly direction: "download"; readonly kind: Drive.Kind; readonly path: string }
  | {
      readonly direction: "upload"
      readonly kind: Drive.Kind
      readonly path: string
      readonly sizeBytes: number
      readonly sha256: string
      readonly basedOn: string | null
    }

// oxlint-disable-next-line ren/no-comments -- `saved`: the drive has this file already, because an earlier upload arrived and only its answer was lost.
export type Reply =
  | { readonly type: "link"; readonly link: Required<DriveApi.Link> & { readonly saveAs?: string } }
  | { readonly type: "saved"; readonly tag: string; readonly saveAs?: string }

// oxlint-disable-next-line ren/no-comments -- What gives the links: Ren itself, or a brain that asks Ren.
export interface Ren {
  readonly list: (input: {
    readonly kind: Drive.Kind
    readonly cursor?: string
  }) => Effect.Effect<{ readonly files: ReadonlyArray<DriveApi.File>; readonly next: string | null }, NoLink>
  readonly link: (input: Wanted) => Effect.Effect<Reply, NoLink>
  readonly remove: (input: {
    readonly kind: Drive.Kind
    readonly path: string
    readonly basedOn: string | null
  }) => Effect.Effect<void, NoLink>
}

export type DeviceClient = Pick<
  HandClient.Client,
  | "drive.open"
  | "drive.work"
  | "drive.transfer"
  | "drive.answer"
  | "drive.fetch"
  | "drive.put"
  | "drive.saved"
  | "drive.remove"
>

export interface Copied {
  readonly kind: Drive.Kind
  readonly folder: string
  readonly access: Drive.Access
}

export interface FileState {
  readonly kind: Drive.Kind
  readonly path: string
  readonly state: "saving" | "waiting" | "failed"
  readonly reason: string | null
}

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Starts or renews the copy. It returns when the device has the names of all files, not when it has the files.
  readonly open: (drive: Copied) => Effect.Effect<void, Failed>
  readonly fetch: (kind: Drive.Kind, path: string) => Effect.Effect<void, Failed>
  readonly put: (kind: Drive.Kind, path: string, from: string) => Effect.Effect<void, Failed>
  // oxlint-disable-next-line ren/no-comments -- Waits until the drive has the file as it is on the device now, and returns its name there.
  readonly confirm: (kind: Drive.Kind, path: string) => Effect.Effect<string, Failed>
  // oxlint-disable-next-line ren/no-comments -- Deletes one file for everybody: first on this device, where its last version is kept for a while, and then in the drive.
  readonly remove: (kind: Drive.Kind, path: string) => Effect.Effect<void, Failed>
  // oxlint-disable-next-line ren/no-comments -- Outside a turn: waits for the end of the work. True when every change of the device is in the drive or was refused for good, and false when something is left for another try.
  readonly saved: Effect.Effect<boolean>
  readonly turnStarted: Effect.Effect<void>
  readonly turnEnded: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- The files that the device has and the drive does not have yet.
  readonly files: () => ReadonlyArray<FileState>
  // oxlint-disable-next-line ren/no-comments -- What the agent must know, each one time: such as the other name of a file.
  readonly takeNotices: () => ReadonlyArray<string>
}

// oxlint-disable-next-line ren/no-comments -- A drive up to this size is copied. From a larger one the device has only the names, and gets a file when somebody asks for it.
export const copiedUpToBytes = 1024 * 1024 * 1024

const filesPerPage = 5000

const silentFor = Duration.seconds(45)

// oxlint-disable-next-line ren/no-comments -- A tool that reads a file waits no longer for its copy.
const fetchedWithin = Duration.minutes(5)

// oxlint-disable-next-line ren/no-comments -- An agent waits no longer for a file that it shows. The file is saved later also without it.
const confirmedWithin = Duration.minutes(1)

// oxlint-disable-next-line ren/no-comments -- After a turn, a file that never stops changing and a device that does not come back keep nobody longer than this.
const afterTurn = Duration.minutes(10)

const again = Schedule.spaced("2 seconds")

const messageOf = (error: { readonly _tag: string; readonly message?: string }) => error.message ?? error._tag

export const make = Effect.fnUntraced(function* (options: {
  readonly spaceId: Space.ID
  readonly client: Effect.Effect<DeviceClient, { readonly message: string }, Scope.Scope>
  readonly ren: Ren
}) {
  const scope = yield* Effect.scope
  // oxlint-disable-next-line ren/no-comments -- `offer` is the version that is saved now. An answer for an older one says nothing about it.
  const states = new Map<string, FileState & { readonly offer?: string }>()
  const notices: Array<string> = []
  const told = new Map<string, string>()
  const working = new Map<Drive.Kind, { readonly isSaved: Deferred.Deferred<boolean>; isRunning: boolean }>()
  const opened = new Map<Drive.Kind, Copied>()
  const turn = { isRunning: false, endedAt: yield* Clock.currentTimeMillis }
  const opening = yield* Semaphore.make(1)
  const keyOf = (kind: Drive.Kind, path: string) => `${kind}:${path}`
  const refOf = (kind: Drive.Kind) => ({ spaceId: options.spaceId, kind })
  const forget = (kind: Drive.Kind, path: string, offer: string) => {
    const known = states.get(keyOf(kind, path))
    if (!known || (known.offer ?? offer) !== offer) return
    states.delete(keyOf(kind, path))
    told.delete(keyOf(kind, path))
  }
  const failed = (kind: Drive.Kind, path: string, reason: string) => {
    const key = keyOf(kind, path)
    const known = states.get(key)
    if (!known) return
    states.set(key, { ...known, state: "failed", reason })
    // oxlint-disable-next-line ren/no-comments -- The device offers the file again and again, and the agent hears each reason one time.
    if (told.get(key) === reason) return
    told.set(key, reason)
    notices.push(`The version of ${path} on this device is not in the drive: ${reason}`)
  }

  const withDevice = <A, E extends { readonly _tag: string; readonly message?: string }>(
    use: (client: DeviceClient) => Effect.Effect<A, E>,
  ) =>
    options.client.pipe(
      Effect.mapError((error) => new Failed({ message: error.message })),
      Effect.flatMap((client) => Effect.mapError(use(client), (error) => new Failed({ message: messageOf(error) }))),
      Effect.scoped,
    )

  const save = Effect.fnUntraced(function* (
    client: DeviceClient,
    kind: Drive.Kind,
    event: Extract<DriveApi.Event, { readonly type: "wantsDownload" | "wantsUpload" }>,
  ) {
    const name = { ...refOf(kind), path: event.path }
    const isUpload = event.type === "wantsUpload"
    if (isUpload)
      states.set(keyOf(kind, event.path), {
        kind,
        path: event.path,
        state: "saving",
        reason: null,
        offer: event.offer,
      })
    const reply = yield* options.ren.link(
      isUpload
        ? {
            direction: "upload",
            kind,
            path: event.path,
            sizeBytes: event.sizeBytes,
            sha256: event.sha256,
            basedOn: event.basedOn,
          }
        : { direction: "download", kind, path: event.path },
    )
    const saveAs = reply.type === "link" ? reply.link.saveAs : reply.saveAs
    if (reply.type === "saved") {
      if (isUpload)
        yield* client["drive.answer"]({
          ...name,
          offer: event.offer,
          answer: { type: "saved", sha256: event.sha256, tag: reply.tag, ...(saveAs && { saveAs }) },
        })
    } else
      yield* client["drive.transfer"]({
        ...name,
        offer: event.offer,
        direction: isUpload ? "upload" : "download",
        link: { url: reply.link.url, headers: reply.link.headers },
        ...(saveAs && { saveAs }),
      })
    if (!isUpload) return
    forget(kind, event.path, event.offer)
    if (saveAs)
      notices.push(
        `Somebody else changed ${event.path} in the drive. Both versions are in the drive now. Yours is ${saveAs}.`,
      )
  })

  const readList = Effect.fnUntraced(function* (drive: Copied) {
    const listId = crypto.randomUUID()
    const sent = { page: 0, bytes: 0 }
    const send = (files: ReadonlyArray<DriveApi.File>, options: { readonly isLast: boolean }) =>
      withDevice((client) =>
        client["drive.open"]({
          ...refOf(drive.kind),
          folder: drive.folder,
          access: drive.access,
          listId,
          page: sent.page,
          files,
          isLast: options.isLast,
          isCopied: sent.bytes <= copiedUpToBytes,
        }),
      ).pipe(Effect.tap(() => Effect.sync(() => void (sent.page += 1))))
    // oxlint-disable-next-line ren/no-comments -- Before Ren reads the list: what the device saves after this moment is newer than the list.
    yield* send([], { isLast: false })
    const rest = yield* Stream.paginate(Option.none<string>(), (cursor) =>
      options.ren
        .list({ kind: drive.kind, ...(Option.isSome(cursor) && { cursor: cursor.value }) })
        .pipe(Effect.map((page) => [page.files, Option.map(Option.fromNullishOr(page.next), Option.some)] as const)),
    ).pipe(
      Stream.mapError((error) => new Failed({ message: error.message })),
      Stream.runFoldEffect(
        (): ReadonlyArray<DriveApi.File> => [],
        (before, file) =>
          Effect.suspend(() => {
            sent.bytes += file.sizeBytes
            return before.length < filesPerPage
              ? Effect.succeed([...before, file])
              : Effect.as(send(before, { isLast: false }), [file])
          }),
      ),
    )
    yield* send(rest, { isLast: true })
  })

  const handle = (client: DeviceClient, kind: Drive.Kind) => (event: DriveApi.Event) => {
    if (event.type === "idle" || event.type === "busy" || event.type === "later") return Effect.void
    if (event.type === "wantsList") {
      const drive = opened.get(kind)
      return drive ? readList(drive).pipe(opening.withPermits(1), Effect.ignore) : Effect.void
    }
    if (event.type === "saved") return Effect.sync(() => forget(kind, event.path, event.offer))
    if (event.type === "failed") return Effect.sync(() => failed(kind, event.path, event.message))
    return save(client, kind, event).pipe(
      Effect.catchTag("DriveCopy.NoLink", (error) => {
        if (!error.isFinal) return Effect.void
        if (states.get(keyOf(kind, event.path))?.offer === event.offer) failed(kind, event.path, error.message)
        return client["drive.answer"]({
          ...refOf(kind),
          path: event.path,
          offer: event.offer,
          answer: { type: "refused", message: error.message },
        })
      }),
      // oxlint-disable-next-line ren/no-comments -- The device offers the file again by itself.
      Effect.ignore,
    )
  }

  // oxlint-disable-next-line ren/no-comments -- Listens until the turn is over and the device says how it stands. True: everything is in the drive. False: something waits for a later try. None: the device went silent.
  const listen = Effect.fnUntraced(function* (kind: Drive.Kind) {
    const end: { isSaved: Option.Option<boolean> } = { isSaved: Option.none() }
    const client = yield* options.client
    yield* client["drive.work"](refOf(kind)).pipe(
      Stream.timeout(silentFor),
      Stream.takeWhile((event) => {
        if (turn.isRunning || (event.type !== "idle" && event.type !== "later")) return true
        end.isSaved = Option.some(event.type === "idle")
        return false
      }),
      Stream.mapEffect(handle(client, kind), { concurrency: "unbounded", unordered: true }),
      Stream.runDrain,
    )
    return end.isSaved
  }, Effect.scoped)

  const overdue: Effect.Effect<void> = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const leftMs = (turn.isRunning ? now : turn.endedAt) + Duration.toMillis(afterTurn) - now
    if (leftMs <= 0) return
    yield* Effect.sleep(Duration.millis(leftMs))
    return yield* overdue
  })

  const finish = Effect.fnUntraced(function* (
    kind: Drive.Kind,
    run: { isRunning: boolean },
  ): Effect.fn.Return<boolean> {
    const isSaved = yield* listen(kind).pipe(
      Effect.orElseSucceed(() => Option.none<boolean>()),
      Effect.tap(
        Option.match({
          onNone: () =>
            Effect.sync(() => {
              for (const [key, file] of states)
                if (file.kind === kind && file.state === "saving") states.set(key, { ...file, state: "waiting" })
            }),
          onSome: () => Effect.void,
        }),
      ),
      Effect.repeat({ until: Option.isSome, schedule: again }),
      Effect.raceFirst(Effect.as(overdue, Option.some(false))),
      Effect.map(Option.getOrElse(() => false)),
    )
    // oxlint-disable-next-line ren/no-comments -- A turn that started at the last moment found this work and began no other.
    if (turn.isRunning) return yield* finish(kind, run)
    run.isRunning = false
    if (isSaved) for (const [key, file] of states) if (file.kind === kind && file.state !== "failed") states.delete(key)
    return isSaved
  })

  const work = Effect.fnUntraced(function* (kind: Drive.Kind) {
    if (working.get(kind)?.isRunning) return
    const run = { isSaved: yield* Deferred.make<boolean>(), isRunning: true }
    working.set(kind, run)
    yield* finish(kind, run).pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          run.isRunning = false
          Deferred.doneUnsafe(run.isSaved, exit)
        }),
      ),
      Effect.forkIn(scope),
    )
  })

  return {
    open: Effect.fn("DriveCopy.open")(function* (drive) {
      opened.set(drive.kind, drive)
      yield* readList(drive).pipe(opening.withPermits(1))
      yield* work(drive.kind)
    }),
    fetch: Effect.fn("DriveCopy.fetch")(function* (kind, path) {
      // oxlint-disable-next-line ren/no-comments -- A file that the drive does not have either: the tool that asks for it says so itself.
      yield* withDevice((client) =>
        client["drive.fetch"]({ ...refOf(kind), path }).pipe(Effect.catchTag("FileNotFoundError", () => Effect.void)),
      ).pipe(
        Effect.timeoutOrElse({
          duration: fetchedWithin,
          orElse: () => Effect.fail(new Failed({ message: "The copy takes too long." })),
        }),
      )
    }),
    put: Effect.fn("DriveCopy.put")(function* (kind, path, from) {
      yield* withDevice((client) => client["drive.put"]({ ...refOf(kind), path, from }))
      yield* work(kind)
    }),
    confirm: Effect.fn("DriveCopy.confirm")(function* (kind, path) {
      yield* work(kind)
      const saved = yield* withDevice((client) => client["drive.saved"]({ ...refOf(kind), path })).pipe(
        Effect.timeoutOrElse({
          duration: confirmedWithin,
          orElse: () =>
            Effect.fail(new Failed({ message: "It is not there yet. Ren goes on with it, so show it again later." })),
        }),
      )
      return saved.path
    }),
    remove: Effect.fn("DriveCopy.remove")(function* (kind, path) {
      const here = yield* withDevice((client) => client["drive.remove"]({ ...refOf(kind), path }))
      states.delete(keyOf(kind, path))
      yield* options.ren.remove({ kind, path, basedOn: here.tag }).pipe(
        Effect.mapError(
          (error) =>
            new Failed({
              message: here.wasHere
                ? `${error.message} The file on this device is in .ren/removed in the folder of the drive now.`
                : error.message,
            }),
        ),
      )
    }),
    saved: Effect.suspend(() => Effect.forEach(working.values(), (run) => Deferred.await(run.isSaved))).pipe(
      Effect.map((all) => all.every(Boolean)),
    ),
    turnStarted: Effect.sync(() => {
      turn.isRunning = true
    }),
    turnEnded: Effect.gen(function* () {
      turn.endedAt = yield* Clock.currentTimeMillis
      turn.isRunning = false
    }),
    files: () => [...states.values()].map(({ kind, path, state, reason }) => ({ kind, path, state, reason })),
    takeNotices: () => notices.splice(0),
  } satisfies Interface
})
