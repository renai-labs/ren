export * as DriveFolder from "./folder.js"

import { DriveApi } from "@ren/hand-api/drive-api"
import { HandApi } from "@ren/hand-api/hand-api"
import type { Brain } from "@ren/schema/brain"
import { Drive } from "@ren/schema/drive"
import {
  Clock,
  Deferred,
  Duration,
  Effect,
  Exit,
  Latch,
  Option,
  Predicate,
  Queue,
  Schema,
  Semaphore,
  Stream,
} from "effect"
import { constants, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { copyFile, mkdir, open, readdir, rename, rm, rmdir, stat } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { DriveDisk } from "./disk.js"
import { DriveTransfer } from "./transfer.js"

export interface Options {
  // oxlint-disable-next-line ren/no-comments -- A file is saved when nobody changed it for this long, so a file that a program still writes waits.
  readonly settleFor: Duration.Duration
  // oxlint-disable-next-line ren/no-comments -- The most space that the old versions of replaced files take.
  readonly replacedBytes?: number
}

const removedFor = Duration.days(14)

// oxlint-disable-next-line ren/no-comments -- A list that Ren read before our upload does not have the file yet. No list is older than this.
const listLifetime = Duration.minutes(10)

const answerWithin = Duration.seconds(60)

// oxlint-disable-next-line ren/no-comments -- Nothing tells whether a program still has the old version of a file open, also one that was quiet for hours. This is the limit after which its late write is lost. It is longer than a weekend with a closed lid.
const keepReplacedFor = Duration.days(3)

// oxlint-disable-next-line ren/no-comments -- For each drive. Ten of the largest files fit, and a file that is replaced all day does not fill the disk.
const replacedBytes = 1024 * 1024 * 1024

// oxlint-disable-next-line ren/no-comments -- Most programs that write to an old version do it now, so a brain waits this long for them.
const writesSoon = Duration.seconds(10)

const firstRetry = Duration.seconds(30)

const longestRetry = Duration.minutes(10)

const sameHere = "This device takes it for the same file as another one, because only upper and lower case differ."

const tooLarge = "The file is larger than 100 MiB, which is the most that the drive takes."

// oxlint-disable-next-line ren/no-comments -- What the executor knows about the folder is written at most this often. Without the last entries it knows the files again by their bytes.
const saveEvery = Duration.seconds(5)

const Entry = Schema.Struct({
  path: Schema.String,
  onDisk: Schema.String,
  tag: Schema.String,
  sha256: Schema.String,
  signature: DriveDisk.Signature,
  savedAt: Schema.Number,
})
type Entry = typeof Entry.Type

const State = Schema.fromJsonString(
  Schema.Struct({
    ...DriveApi.Ref.fields,
    access: Drive.Access,
    usedAt: Schema.Number,
    entries: Schema.Array(Entry),
  }),
)

const Replaced = Schema.Struct({ id: Schema.String, path: Schema.String, sha256: Schema.String, at: Schema.Number })
type Replaced = typeof Replaced.Type
const ReplacedText = Schema.fromJsonString(Replaced)

export const stateFile = `${DriveDisk.own}/state.json`

export const readState = (folder: string) =>
  Effect.tryPromise(() => Bun.file(join(folder, stateFile)).text()).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(State)),
    Effect.option,
  )

interface Upload {
  readonly type: "upload"
  readonly path: string
  readonly onDisk: string
  readonly digest: DriveDisk.Digest
  readonly basedOn: string | null
}

interface Download {
  readonly type: "download"
  readonly path: string
  readonly sizeBytes: number
  readonly tag: string
}

// oxlint-disable-next-line ren/no-comments -- `id` stands for this version of the file in this direction. A link or an answer for another one changes nothing.
type Want = (Upload | Download) & {
  readonly id: string
  isWaitedFor: boolean
  askedBy: Brain.ID | undefined
  offered: { readonly to: Reader; readonly at: number } | undefined
  isRunning: boolean
  tries: number
  notBefore: number
}

interface Reader {
  readonly brain: Brain.ID
  readonly events: Queue.Queue<DriveApi.Event>
}

// oxlint-disable-next-line ren/no-comments -- What the drive has, as far as this device knows: the list of Ren, and what was saved, copied or deleted from here since Ren began to read it.
interface List {
  readonly access: Drive.Access
  readonly isCopied: boolean
  readonly startedAt: number
  readonly startedAfter: number
  readonly files: Map<string, DriveApi.File>
}

interface LeftOut {
  readonly reason: string
  readonly tag: string
}

export interface Progress {
  // oxlint-disable-next-line ren/no-comments -- `later`: the changes that are left wait for their next try, or the folder cannot be read.
  readonly state: "idle" | "busy" | "later"
}

const conflictName = (path: string, isTaken: (path: string) => boolean) => {
  const nameOf = (count: number) => Drive.markedPath(path, ` (kept on this device${count > 1 ? ` ${count}` : ""})`)
  const next = (count: number): string => (isTaken(nameOf(count)) ? next(count + 1) : nameOf(count))
  return next(1)
}

const unsaved = "-unsaved"

// oxlint-disable-next-line ren/no-comments -- All who wait for one file wait for the same result.
const joined = Effect.fnUntraced(function* <A, E>(waiting: Map<string, Deferred.Deferred<A, E>>, key: string) {
  const found = waiting.get(key) ?? (yield* Deferred.make<A, E>())
  waiting.set(key, found)
  return found
})

export const make = Effect.fnUntraced(function* (root: string, ref: DriveApi.Ref, options: Options) {
  const fail = (cause: unknown) =>
    new HandApi.FileSystemError({ path: root, message: cause instanceof Error ? cause.message : String(cause) })
  const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: fail })
  const own = (name: string) => join(root, DriveDisk.own, name)
  const unreadable = (error: { readonly message: string }) => error.message.replaceAll(`${root}/`, "")
  const makeFolders = attempt(async () => {
    await mkdir(root, { recursive: true, mode: 0o700 })
    await Promise.all(["incoming", "replaced", "removed"].map((name) => mkdir(own(name), { recursive: true })))
  })
  yield* makeFolders
  yield* attempt(async () => {
    // oxlint-disable-next-line ren/no-comments -- What a stopped executor left of a download. It never had its real name.
    await Promise.all((await readdir(own("incoming"))).map((name) => rm(join(own("incoming"), name), { force: true })))
  })
  const ignoresCase = yield* attempt(() => DriveDisk.isCaseIgnored(root))
  const keyOf = (path: string) => DriveDisk.keyOf(path, { ignoresCase })
  const stored = yield* readState(root)
  if (Option.exists(stored, (state) => state.spaceId !== ref.spaceId || state.kind !== ref.kind))
    return yield* fail(new Error("This folder has the drive of another space."))

  const entries = new Map<string, Entry>(
    Option.match(stored, {
      onNone: () => [],
      onSome: (state) => state.entries.map((entry) => [keyOf(entry.path), entry]),
    }),
  )
  // oxlint-disable-next-line ren/no-comments -- Old versions of files, each with a note beside it. One without a note is from an executor that stopped at that moment.
  const replaced = new Map<string, Replaced>(
    yield* attempt(async () => {
      const names = await readdir(own("replaced"))
      return Promise.all(
        names
          .filter((name) => !name.endsWith(".json"))
          .map(async (id): Promise<[string, Replaced]> => {
            const text = await Bun.file(own(`replaced/${id}.json`))
              .text()
              .catch(() => "")
            const note = Option.getOrElse(Schema.decodeUnknownOption(ReplacedText)(text), () => ({
              id,
              path: `recovered-${id.slice(0, 8)}`,
              sha256: "",
              at: 0,
            }))
            return [id, note]
          }),
      )
    }),
  )
  const wants = new Map<string, Want>()
  const problems = new Map<string, { readonly path: string; readonly message: string }>()
  const seen = new Map<string, { readonly signature: DriveDisk.Signature; readonly at: number }>()
  const waiters = new Map<string, Deferred.Deferred<void, HandApi.FileNotFoundError | DriveApi.TransferFailedError>>()
  const readers: Array<Reader> = []
  const pages = new Map<
    string,
    {
      readonly at: number
      readonly after: number
      readonly files: Map<number, ReadonlyArray<DriveApi.File>>
      last: number | undefined
    }
  >()
  const shown = new Map<string, string>()
  // oxlint-disable-next-line ren/no-comments -- Files of the drive that this device cannot have next to another one, with the reason.
  const leftOut = new Map<string, LeftOut>()
  // oxlint-disable-next-line ren/no-comments -- Changed files that are not saved, such as one that Ren refused. They wait for their next change or the next list.
  const passedOver = new Map<string, DriveDisk.Signature>()
  // oxlint-disable-next-line ren/no-comments -- Changed files that could not be read, and when. Such an error can pass without a change of the file.
  const unread = new Map<string, { readonly signature: DriveDisk.Signature; readonly at: number }>()
  // oxlint-disable-next-line ren/no-comments -- Names that two files of this folder share. None of the two is saved or replaced.
  const shared = new Map<string, string>()
  // oxlint-disable-next-line ren/no-comments -- What this device itself did to a file of the drive, in order. A list that Ren began to read before that is older. `file` is undefined after a delete.
  const receipts = new Map<
    string,
    { readonly order: number; readonly tag: string | null; readonly file: DriveApi.File | undefined }
  >()
  // oxlint-disable-next-line ren/no-comments -- Files with an upload whose end nobody knows. The drive can have that version, so the old bytes are not the version of the drive for sure.
  const uncertain = new Map<string, number>()
  // oxlint-disable-next-line ren/no-comments -- The old versions whose bytes were compared, as they were then.
  const compared = new Map<string, DriveDisk.Signature>()
  const savers = new Map<string, Deferred.Deferred<{ readonly path: string }, DriveApi.TransferFailedError>>()
  const written = { at: 0 }
  const current: { list: List | undefined; access: Drive.Access; isDirty: boolean; order: number } = {
    list: undefined,
    order: 0,
    access: Option.match(stored, { onNone: () => "read", onSome: (state) => state.access }),
    isDirty: false,
  }
  const lock = yield* Semaphore.make(1)
  // oxlint-disable-next-line ren/no-comments -- Open when somebody must look at the folder soon.
  const changed = yield* Latch.make()

  const save = Effect.gen(function* () {
    current.isDirty = false
    const content = Schema.encodeSync(State)({
      spaceId: ref.spaceId,
      kind: ref.kind,
      access: current.access,
      usedAt: yield* Clock.currentTimeMillis,
      entries: [...entries.values()],
    })
    yield* attempt(async () => {
      const next = own("state.json.next")
      await using handle = await open(next, "w", 0o600)
      await handle.writeFile(content)
      await handle.sync()
      await rename(next, join(root, stateFile))
    })
    written.at = yield* Clock.currentTimeMillis
  })

  const saveSometimes = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    if (current.isDirty && now - written.at >= Duration.toMillis(saveEvery)) yield* save
  })

  const publish = (event: DriveApi.Event) =>
    Effect.forEach(readers, (reader) => Queue.offer(reader.events, event), { discard: true })

  const problem = Effect.fnUntraced(function* (path: string, message: string) {
    if (problems.get(keyOf(path))?.message === message) return
    problems.set(keyOf(path), { path, message })
    yield* publish({ type: "failed", path, message })
  })

  const settleWaiter = (key: string, exit: Exit.Exit<void, HandApi.FileNotFoundError | DriveApi.TransferFailedError>) =>
    Effect.suspend(() => {
      const waiter = waiters.get(key)
      waiters.delete(key)
      return waiter ? Effect.asVoid(Deferred.done(waiter, exit)) : Effect.void
    })

  const settleSaver = (key: string, exit: Exit.Exit<{ readonly path: string }, DriveApi.TransferFailedError>) =>
    Effect.suspend(() => {
      const saver = savers.get(key)
      savers.delete(key)
      return saver ? Effect.asVoid(Deferred.done(saver, exit)) : Effect.void
    })

  const record = (key: string, receipt: { readonly tag: string | null; readonly file: DriveApi.File | undefined }) => {
    current.order += 1
    receipts.set(key, { ...receipt, order: current.order })
    if (receipt.file) current.list?.files.set(key, receipt.file)
    else current.list?.files.delete(key)
  }

  const doubt = (key: string) => {
    current.order += 1
    uncertain.set(key, current.order)
  }

  const fresh = () => ({
    id: crypto.randomUUID(),
    isWaitedFor: false,
    askedBy: undefined,
    offered: undefined,
    isRunning: false,
    tries: 0,
    notBefore: 0,
  })

  const wantUpload = (upload: Omit<Upload, "type">) => {
    const key = keyOf(upload.path)
    const before = wants.get(key)
    if (before?.isRunning) return
    if (
      before?.type === "upload" &&
      before.digest.sha256 === upload.digest.sha256 &&
      before.basedOn === upload.basedOn
    ) {
      wants.set(key, { ...before, ...upload })
      return
    }
    wants.set(key, { ...fresh(), type: "upload", ...upload })
  }

  const wantDownload = (file: DriveApi.File, waited?: { readonly by: Brain.ID }) => {
    const key = keyOf(file.path)
    const before = wants.get(key)
    if (before?.type === "upload") return
    if (before) {
      if (waited) Object.assign(before, { isWaitedFor: true, askedBy: waited.by, offered: undefined, notBefore: 0 })
      return
    }
    wants.set(key, {
      ...fresh(),
      type: "download",
      path: file.path,
      sizeBytes: file.sizeBytes,
      tag: file.tag,
      isWaitedFor: Boolean(waited),
      askedBy: waited?.by,
    })
  }

  const eventOf = (want: Want): DriveApi.Event =>
    want.type === "download"
      ? { type: "wantsDownload", offer: want.id, path: want.path, tag: want.tag, isWaitedFor: want.isWaitedFor }
      : {
          type: "wantsUpload",
          offer: want.id,
          path: want.path,
          sizeBytes: want.digest.signature.sizeBytes,
          sha256: want.digest.sha256,
          basedOn: want.basedOn,
        }

  const rank = (want: Want) => {
    if (want.isWaitedFor) return 0
    return want.type === "upload" ? 1 : 2
  }
  const sizeOf = (want: Want) => (want.type === "upload" ? want.digest.signature.sizeBytes : want.sizeBytes)

  // oxlint-disable-next-line ren/no-comments -- No upload goes before the list. After a crash the last files that came have no entry, and only the list tells them from new ones.
  const isReady = (want: Want, now: number) =>
    want.notBefore <= now && (want.type === "download" || Boolean(current.list))

  // oxlint-disable-next-line ren/no-comments -- Only the first files matter now. A sort of all files for each one that arrives takes minutes in a large drive.
  const keepFirst = (first: Array<Want>, want: Want) => {
    const at = first.findIndex((other) => (rank(want) - rank(other) || sizeOf(want) - sizeOf(other)) < 0)
    if (at === -1) first.push(want)
    else first.splice(at, 0, want)
    if (!want.isWaitedFor && first.length > DriveApi.maxAtOnce) first.pop()
  }

  // oxlint-disable-next-line ren/no-comments -- Gives the next files to the brains that listen. What somebody waits for goes first, then uploads, then the copy with its small files first.
  const pump = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const last = readers.at(-1)
    const urgent: Array<Want> = []
    const others: Array<Want> = []
    const busy = { count: 0 }
    for (const want of wants.values()) {
      if (want.offered && !want.isRunning && now - want.offered.at > Duration.toMillis(answerWithin)) {
        want.tries += 1
        want.offered = undefined
        want.notBefore =
          now + Math.min(Duration.toMillis(firstRetry) * 2 ** want.tries, Duration.toMillis(longestRetry))
      }
      if (want.offered || want.isRunning) busy.count += want.isWaitedFor ? 0 : 1
      else if (isReady(want, now)) keepFirst(want.isWaitedFor ? urgent : others, want)
    }
    if (!last) return
    const newest = new Map(readers.map((reader) => [reader.brain, reader]))
    yield* Effect.forEach(
      [...urgent, ...others.slice(0, Math.max(0, DriveApi.maxAtOnce - busy.count))],
      (want) => {
        const to = (want.askedBy && newest.get(want.askedBy)) ?? last
        want.offered = { to, at: now }
        return Queue.offer(to.events, eventOf(want))
      },
      { discard: true },
    )
  })

  const isTaken = (path: string) => Boolean(lstatSync(join(root, path), { throwIfNoEntry: false }))

  // oxlint-disable-next-line ren/no-comments -- Call it inside an effect: it reads the disk, and it throws when two files share the name.
  const locate = (path: string) => {
    const known = entries.get(keyOf(path))?.onDisk
    return known && isTaken(known) ? known : DriveDisk.locate(root, path, keyOf)
  }

  // oxlint-disable-next-line ren/no-comments -- The file of this name on the disk, as it is now.
  const foundAt = (path: string): DriveDisk.Found | undefined => {
    const onDisk = locate(path)
    DriveDisk.checkParents(root, onDisk)
    const signature = DriveDisk.statOf(join(root, onDisk))
    return signature && { path, onDisk, signature }
  }

  const isSaved = (key: string, signature: DriveDisk.Signature) => {
    const entry = entries.get(key)
    return Boolean(entry && DriveDisk.isSame(entry.signature, signature))
  }

  const changedHere = (path: string) =>
    new DriveApi.TransferFailedError({
      path,
      reason: "changed",
      message: "The file changed on this device, so the version of the drive did not replace it.",
    })

  // oxlint-disable-next-line ren/no-comments -- True when nobody changed the file for a moment. A file that a program still writes waits.
  const isSettled = (key: string, signature: DriveDisk.Signature, now: number) => {
    const before = seen.get(key)
    if (before && DriveDisk.isSame(before.signature, signature))
      return now - before.at >= Duration.toMillis(options.settleFor)
    seen.set(key, { signature, at: now })
    return Duration.toMillis(options.settleFor) === 0
  }

  const forgetUpload = (key: string) => {
    const want = wants.get(key)
    if (want?.type === "upload" && !want.isRunning) wants.delete(key)
  }

  // oxlint-disable-next-line ren/no-comments -- Null: the file is gone. `changed`: a program writes to it now, so the next look comes soon.
  const digestOf = async (file: string) => {
    const digest = DriveDisk.digest(file).then((found) => found ?? ("changed" as const))
    return digest.catch((cause: unknown) => {
      if (DriveDisk.codeOf(cause) === "ENOENT") return null
      throw cause
    })
  }

  // oxlint-disable-next-line ren/no-comments -- What the bytes of a changed file mean: a version that is known, the one of the drive, or a new one that must be saved.
  const isKnown = (key: string, file: Pick<DriveDisk.Found, "onDisk">, digest: DriveDisk.Digest) => {
    const entry = entries.get(key)
    if (entry?.sha256 !== digest.sha256) return false
    // oxlint-disable-next-line ren/no-comments -- The old bytes in a new file: a program saved the same again, or a person took a change back that this executor does not remember. Only a drive that still has this version tells that nothing is lost.
    const listed = current.list?.files.get(key)
    if (current.access === "write" && (!current.list || uncertain.has(key) || (listed && listed.tag !== entry.tag)))
      return false
    entries.set(key, { ...entry, onDisk: file.onDisk, signature: digest.signature })
    current.isDirty = true
    forgetUpload(key)
    return true
  }

  const isInDrive = (key: string, file: Pick<DriveDisk.Found, "onDisk">, digest: DriveDisk.Digest) => {
    const listed = current.list?.files.get(key)
    if (listed?.tag !== digest.md5 || uncertain.has(key)) return false
    entries.set(key, {
      path: listed.path,
      onDisk: file.onDisk,
      tag: listed.tag,
      sha256: digest.sha256,
      signature: digest.signature,
      savedAt: 0,
    })
    current.isDirty = true
    if (!wants.get(key)?.isRunning) wants.delete(key)
    return true
  }

  const judge = (key: string, file: DriveDisk.Found, digest: DriveDisk.Digest) => {
    if (isKnown(key, file, digest) || isInDrive(key, file, digest)) return
    const listed = current.list?.files.get(key)
    const want = wants.get(key)
    if (current.access === "read") {
      passedOver.set(key, digest.signature)
      return
    }
    if (want?.type === "download" && !want.isRunning) wants.delete(key)
    const before = entries.get(key) ?? { path: listed?.path ?? file.path, tag: null }
    wantUpload({ path: before.path, onDisk: file.onDisk, digest, basedOn: before.tag })
  }

  const isJudged = (key: string, signature: DriveDisk.Signature) => {
    const want = wants.get(key)
    const passed = passedOver.get(key)
    return (
      (want?.type === "upload" && DriveDisk.isSame(want.digest.signature, signature)) ||
      Boolean(passed && DriveDisk.isSame(passed, signature))
    )
  }

  // oxlint-disable-next-line ren/no-comments -- True when it must look at the file again soon.
  const look = Effect.fnUntraced(function* (key: string, file: DriveDisk.Found, now: number) {
    const entry = entries.get(key)
    if (entry && DriveDisk.isSame(entry.signature, file.signature)) {
      if (entry.onDisk !== file.onDisk) entries.set(key, { ...entry, onDisk: file.onDisk })
      forgetUpload(key)
      return false
    }
    if (!isSettled(key, file.signature, now)) return true
    if (isJudged(key, file.signature)) return false
    const failed = unread.get(key)
    if (failed && DriveDisk.isSame(failed.signature, file.signature) && now - failed.at < Duration.toMillis(firstRetry))
      return false
    unread.delete(key)
    if (file.signature.sizeBytes > Drive.maxFileBytes) {
      passedOver.set(key, file.signature)
      yield* problem(file.path, tooLarge)
      return false
    }
    const digest = yield* attempt(() => digestOf(join(root, file.onDisk))).pipe(
      Effect.catch((error) => {
        unread.set(key, { signature: file.signature, at: now })
        return Effect.as(problem(file.path, unreadable(error)), null)
      }),
    )
    if (!digest || digest === "changed") return digest === "changed"
    judge(key, file, digest)
    return false
  })

  // oxlint-disable-next-line ren/no-comments -- Finds what changed on this device. Never deletes, and never takes a missing file for a file that somebody wants to delete in the drive.
  const scan = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const found = yield* attempt(() => DriveDisk.walk(root))
    yield* Effect.forEach(
      found.left.flatMap((each) =>
        Option.toArray(Schema.decodeUnknownOption(Drive.Path)(each.name.replaceAll(/\p{Cc}/gu, "\uFFFD"))).map(
          (path) => ({
            path,
            reason: each.reason,
          }),
        ),
      ),
      (each) => problem(each.path, each.reason),
      { discard: true },
    )
    const all = Map.groupBy(found.files, (file) => keyOf(file.path))
    const there = new Map<string, DriveDisk.Found>()
    shared.clear()
    for (const [key, files] of all) {
      const file = files.at(0)
      if (file && files.length === 1) there.set(key, file)
      else if (file) {
        shared.set(key, file.path)
        yield* problem(file.path, DriveDisk.sameName)
      }
    }
    const again = yield* Effect.forEach(there, ([key, file]) => look(key, file, now))
    for (const key of wants.keys()) if (!there.has(key)) forgetUpload(key)
    for (const key of seen.keys()) if (!there.has(key)) seen.delete(key)
    for (const key of unread.keys()) if (!there.has(key)) unread.delete(key)
    yield* Effect.forEach(
      savers.keys(),
      (key) => {
        const file = there.get(key)
        const entry = entries.get(key)
        if (file && entry && DriveDisk.isSame(entry.signature, file.signature))
          return settleSaver(key, Exit.succeed({ path: entry.path }))
        if (file || wants.get(key)?.isRunning) return Effect.void
        const message = "The file is not there any more."
        return settleSaver(
          key,
          Exit.fail(new DriveApi.TransferFailedError({ path: entry?.path ?? key, reason: "failed", message })),
        )
      },
      { discard: true },
    )
    return { files: there, isAgain: again.some(Boolean) }
  })

  // oxlint-disable-next-line ren/no-comments -- A program can write to the old version of a file while a new one takes its place. That change gets its own file.
  const isInside = (path: string) => {
    try {
      DriveDisk.checkParents(root, path)
      return true
    } catch {
      return false
    }
  }

  const isAsCompared = (id: string) => {
    const before = compared.get(id)
    const present = DriveDisk.statOf(own(`replaced/${id}`))
    return Boolean(before && present && DriveDisk.isSame(before, present))
  }

  const forgetReplaced = (id: string) => {
    rmSync(own(`replaced/${id}`), { force: true })
    rmSync(own(`replaced/${id}.json`), { force: true })
    replaced.delete(id)
    compared.delete(id)
  }

  const rescueOne = async (each: Replaced, now: number) => {
    const file = own(`replaced/${each.id}`)
    const isOld = now - each.at >= Duration.toMillis(keepReplacedFor)
    if (!isOld && isAsCompared(each.id)) return
    const digest = await digestOf(file)
    // oxlint-disable-next-line ren/no-comments -- A program writes to it now. The next look tries again.
    if (digest === "changed") return
    if (digest && digest.sha256 !== each.sha256) {
      const to = conflictName(isInside(each.path) ? each.path : basename(each.path), isTaken)
      DriveDisk.makeParents(root, to)
      DriveDisk.moveToFree(file, join(root, to))
    } else if (digest) {
      compared.set(each.id, digest.signature)
      if (!isOld || !isAsCompared(each.id)) return
    }
    forgetReplaced(each.id)
  }

  // oxlint-disable-next-line ren/no-comments -- The oldest go first. One that changed after its replacement stays, because no other place has its bytes.
  const freeReplaced = (now: number) => {
    const all = [...replaced.values()].map((each) => ({
      id: each.id,
      at: each.at,
      sizeBytes: DriveDisk.statOf(own(`replaced/${each.id}`))?.sizeBytes ?? 0,
    }))
    const kept = { bytes: all.reduce((sum, each) => sum + each.sizeBytes, 0) }
    for (const each of all.toSorted((left, right) => left.at - right.at)) {
      if (kept.bytes <= (options.replacedBytes ?? replacedBytes)) return
      if (now - each.at < Duration.toMillis(writesSoon) || !isAsCompared(each.id)) continue
      forgetReplaced(each.id)
      kept.bytes -= each.sizeBytes
    }
  }

  // oxlint-disable-next-line ren/no-comments -- For a file that leaves its place. The old version stays for a while, because a program can still write to it.
  const keepOld = (onDisk: string, sha256: string, at: number) => {
    const id = crypto.randomUUID()
    const note = { id, path: onDisk, sha256, at }
    writeFileSync(own(`replaced/${id}.json`), Schema.encodeSync(ReplacedText)(note), { mode: 0o600 })
    DriveDisk.keep(join(root, onDisk), own(`replaced/${id}`))
    replaced.set(id, note)
  }

  const replaceWith = (incoming: string, onDisk: string, sha256: string, at: number) => {
    keepOld(onDisk, sha256, at)
    renameSync(incoming, join(root, onDisk))
  }

  // oxlint-disable-next-line ren/no-comments -- Always before a scan, so that the scan finds the files that it makes.
  const rescue = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    yield* Effect.forEach(
      [...replaced.values()],
      (each) =>
        attempt(() => rescueOne(each, now)).pipe(Effect.catch((error) => problem(each.path, unreadable(error)))),
      { discard: true },
    )
    yield* Effect.ignore(attempt(async () => freeReplaced(now)))
  })

  const forgetOld = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    yield* attempt(async () => {
      const folders = await readdir(own("removed"))
      await Promise.all(
        folders
          .filter((name) => now - Number.parseInt(name, 10) > Duration.toMillis(removedFor))
          .map((name) => rm(own(`removed/${name}`), { recursive: true, force: true })),
      )
    })
  })

  const writeNames = Effect.suspend(() => {
    const list = current.list
    if (!list) return Effect.void
    const lines = [...list.files].map(([key, file]) => {
      const reason = problems.get(key)?.message
      if (reason) return `${file.path}\t${reason}`
      return entries.has(key) ? file.path : `${file.path}\tnot copied to this device yet`
    })
    const others = [
      ...[...leftOut].map(([path, { reason }]) => `${path}\t${reason}`),
      ...[...problems].flatMap(([key, each]) =>
        list.files.has(key) || leftOut.has(each.path) ? [] : [`${each.path}\tonly on this device: ${each.message}`],
      ),
    ]
    return attempt(async () => {
      const next = own("names.next")
      await Bun.write(next, `${[...lines, ...others].toSorted().join("\n")}\n`)
      await rename(next, join(root, DriveDisk.list))
    })
  })

  const setAside = (key: string, onDisk: string, at: number, options: { readonly isUnsaved: boolean }) =>
    attempt(async () => {
      DriveDisk.checkParents(root, onDisk)
      const to = own(`removed/${at}${options.isUnsaved ? unsaved : ""}/${onDisk}`)
      mkdirSync(dirname(to), { recursive: true })
      const entry = entries.get(key)
      if (entry && !options.isUnsaved) keepOld(onDisk, entry.sha256, at)
      if (isTaken(onDisk)) renameSync(join(root, onDisk), to)
      entries.delete(key)
      current.isDirty = true
    })

  // oxlint-disable-next-line ren/no-comments -- True for a file of the drive that must come to this device.
  const isNewer = (list: List, file: DriveApi.File, found: DriveDisk.Found | undefined) => {
    const key = keyOf(file.path)
    if (shared.has(key)) return false
    if (!found) return list.isCopied
    const entry = entries.get(key)
    if (entry?.tag === file.tag) return false
    const isClean = entry && DriveDisk.isSame(entry.signature, found.signature)
    return isClean || list.access === "read"
  }

  const reconcile = Effect.fnUntraced(function* (list: List, there: ReadonlyMap<string, DriveDisk.Found>) {
    for (const [key, file] of list.files) if (isNewer(list, file, there.get(key))) wantDownload(file)
    // oxlint-disable-next-line ren/no-comments -- An empty list can be a fault of the storage. A full folder never follows it.
    if (list.files.size === 0) return
    const gone = [...entries].filter(([key, entry]) => {
      const found = there.get(key)
      return (
        !list.files.has(key) &&
        found &&
        DriveDisk.isSame(entry.signature, found.signature) &&
        list.startedAt - entry.savedAt > Duration.toMillis(listLifetime)
      )
    })
    const at = yield* Clock.currentTimeMillis
    yield* Effect.forEach(
      gone,
      ([key, entry]) =>
        setAside(key, there.get(key)?.onDisk ?? entry.onDisk, at, { isUnsaved: false }).pipe(
          Effect.catch((error) => problem(entry.path, unreadable(error))),
        ),
      { discard: true },
    )
  })

  const check = Effect.gen(function* () {
    yield* rescue
    const result = yield* scan
    yield* saveSometimes
    yield* pump
    const now = yield* Clock.currentTimeMillis
    return result.isAgain || [...replaced.values()].some((each) => now - each.at < Duration.toMillis(writesSoon))
  }).pipe(lock.withPermits(1))

  const addReceipts = (list: List) => {
    for (const [key, receipt] of receipts)
      if (receipt.order <= list.startedAfter) receipts.delete(key)
      else if (receipt.file) list.files.set(key, receipt.file)
      else list.files.delete(key)
    for (const [key, order] of uncertain) if (order <= list.startedAfter) uncertain.delete(key)
  }

  const opened = Effect.fnUntraced(function* (list: List, left: ReadonlyMap<string, LeftOut>) {
    // oxlint-disable-next-line ren/no-comments -- Two brains can read the list at the same time. The receipts that the older list needs went with the newer one.
    if (current.list && list.startedAfter < current.list.startedAfter) return
    yield* makeFolders
    addReceipts(list)
    leftOut.clear()
    for (const [path, each] of left) leftOut.set(path, each)
    current.list = list
    current.access = list.access
    problems.clear()
    passedOver.clear()
    unread.clear()
    for (const [key, want] of wants) {
      want.notBefore = 0
      if (want.isRunning) continue
      if (want.type === "upload") {
        if (!isKnown(key, want, want.digest)) isInDrive(key, want, want.digest)
      } else if (!want.offered && !want.isWaitedFor) wants.delete(key)
    }
    yield* rescue
    const result = yield* scan
    if (result.isAgain) changed.openUnsafe()
    yield* reconcile(list, result.files)
    yield* Effect.ignore(forgetOld)
    yield* Effect.ignore(writeNames)
    yield* save
    yield* pump
    yield* Effect.forEach(leftOut, ([path, { reason }]) => publish({ type: "failed", path, message: reason }), {
      discard: true,
    })
  }, lock.withPermits(1))

  const finish = Effect.fnUntraced(function* (key: string, want: Want) {
    if (wants.get(key) === want) wants.delete(key)
    problems.delete(key)
    current.isDirty = true
  })

  // oxlint-disable-next-line ren/no-comments -- Gives a whole file its name. A version on this device that the drive does not have is never replaced.
  const place = Effect.fnUntraced(function* (
    path: string,
    file: { readonly file: string; readonly sha256: string; readonly tag: string },
  ) {
    const key = keyOf(path)
    const now = yield* Clock.currentTimeMillis
    const refused = DriveTransfer.failed(path, "The file could not be put in its folder.")
    const { onDisk, before } = yield* Effect.try({
      try: () => {
        const onDisk = locate(path)
        DriveDisk.makeParents(root, onDisk)
        return { onDisk, before: DriveDisk.statOf(join(root, onDisk)) }
      },
      catch: refused,
    })
    const target = join(root, onDisk)
    const take = (signature: DriveDisk.Signature) => {
      entries.set(key, { path, onDisk, tag: file.tag, sha256: file.sha256, signature, savedAt: now })
      record(key, { tag: file.tag, file: { path, sizeBytes: signature.sizeBytes, tag: file.tag } })
    }
    if (before && !isSaved(key, before)) {
      const entry = entries.get(key)
      const digest = yield* Effect.tryPromise({ try: () => DriveDisk.digest(target), catch: refused })
      if (digest?.sha256 === file.sha256) {
        yield* Effect.promise(() => rm(file.file, { force: true }))
        return take(digest.signature)
      }
      if (current.access === "read")
        yield* Effect.try({
          try: () => {
            const kept = conflictName(onDisk, isTaken)
            DriveDisk.checkParents(root, onDisk)
            DriveDisk.moveToFree(target, join(root, kept))
          },
          catch: refused,
        })
      else if (!entry || digest?.sha256 !== entry.sha256 || uncertain.has(key)) return yield* changedHere(path)
      else entries.set(key, { ...entry, signature: digest.signature })
    }
    yield* Effect.try({
      try: () => {
        DriveDisk.makeParents(root, onDisk)
        const known = entries.get(key)
        const present = DriveDisk.statOf(target)
        if (!present) DriveDisk.moveToFree(file.file, target)
        else if (known && DriveDisk.isSame(known.signature, present)) replaceWith(file.file, onDisk, known.sha256, now)
        else throw changedHere(path)
        const signature = DriveDisk.statOf(target)
        if (signature) take(signature)
      },
      catch: refused,
    })
  })

  // oxlint-disable-next-line ren/no-comments -- The drive has this version now. With another name, the file on this device takes that name, and the version of the other person comes to the old one.
  const uploaded = Effect.fnUntraced(function* (want: Upload & Want, tag: string, saveAs?: string) {
    const key = keyOf(want.path)
    const now = yield* Clock.currentTimeMillis
    const saved = { tag, sha256: want.digest.sha256, savedAt: now }
    const file = { path: saveAs ?? want.path, sizeBytes: want.digest.signature.sizeBytes, tag }
    yield* finish(key, want)
    uncertain.delete(key)
    record(keyOf(file.path), { tag, file })
    entries.set(key, { ...saved, path: want.path, onDisk: want.onDisk, signature: want.digest.signature })
    yield* settleSaver(key, Exit.succeed({ path: file.path }))
    if (!saveAs || keyOf(saveAs) === key) return yield* publish({ type: "saved", offer: want.id, path: want.path })
    // oxlint-disable-next-line ren/no-comments -- If the new name is taken here, the file keeps its old one until the version of the other person replaces it. The drive has both already.
    const moved = yield* Effect.try(() => {
      const from = join(root, want.onDisk)
      DriveDisk.checkParents(root, want.onDisk)
      const present = DriveDisk.statOf(from)
      const to = locate(saveAs)
      if (!present || isTaken(to)) return false
      DriveDisk.makeParents(root, to)
      DriveDisk.moveToFree(from, join(root, to))
      const signature = DriveDisk.statOf(join(root, to))
      if (!signature) return false
      // oxlint-disable-next-line ren/no-comments -- A change since the upload stays visible as a change, because the hash is the one of the upload.
      const isUnchanged = DriveDisk.isSame(present, want.digest.signature)
      entries.set(keyOf(saveAs), {
        ...saved,
        path: saveAs,
        onDisk: to,
        signature: isUnchanged ? signature : want.digest.signature,
      })
      return true
    }).pipe(Effect.orElseSucceed(() => false))
    if (moved) entries.delete(key)
    yield* publish({ type: "saved", offer: want.id, path: want.path })
    const listed = current.list?.files.get(key)
    wantDownload(listed ?? { path: want.path, sizeBytes: 0, tag: "" })
  })

  const tryAgain = Effect.fnUntraced(function* (key: string, want: Want, error: DriveApi.TransferFailedError) {
    const now = yield* Clock.currentTimeMillis
    want.isRunning = false
    want.offered = undefined
    want.tries += 1
    if (want.type === "upload" && error.reason === "failed") doubt(key)
    const isQuick = (error.reason === "linkExpired" || error.reason === "changed") && want.tries <= 3
    want.notBefore = isQuick
      ? 0
      : now + Math.min(Duration.toMillis(firstRetry) * 2 ** want.tries, Duration.toMillis(longestRetry))
    if (error.reason === "changed" && want.type === "download") {
      wants.delete(key)
      return yield* settleWaiter(key, Exit.void)
    }
    if (!isQuick) {
      yield* problem(want.path, error.message)
      yield* settleSaver(key, Exit.fail(error))
    }
    if (!isQuick || want.type === "upload") yield* settleWaiter(key, Exit.fail(error))
  })

  const transfer = (input: {
    readonly path: string
    readonly offer: string
    readonly direction: "download" | "upload"
    readonly link: DriveApi.Link
    readonly saveAs?: string | undefined
  }): Effect.Effect<{ readonly tag: string }, DriveApi.TransferFailedError> =>
    Effect.gen(function* () {
      const key = keyOf(input.path)
      const want = yield* Effect.suspend(() => {
        const found = wants.get(key)
        if (!found || found.id !== input.offer || found.type !== input.direction || found.isRunning)
          return Effect.fail(
            new DriveApi.TransferFailedError({
              path: input.path,
              reason: "changed",
              message: "This file does not wait for this transfer any more.",
            }),
          )
        found.isRunning = true
        return Effect.succeed(found)
      }).pipe(lock.withPermits(1))
      const run =
        want.type === "upload"
          ? DriveTransfer.upload({
              path: want.path,
              link: input.link,
              from: join(root, want.onDisk),
              sha256: want.digest.sha256,
              sizeBytes: want.digest.signature.sizeBytes,
            }).pipe(Effect.tap((tag) => uploaded(want, tag, input.saveAs).pipe(lock.withPermits(1))))
          : DriveTransfer.download({
              path: want.path,
              link: input.link,
              to: own(`incoming/${crypto.randomUUID()}`),
            }).pipe(
              Effect.flatMap((file) =>
                place(want.path, file).pipe(
                  Effect.onError(() => Effect.promise(() => rm(file.file, { force: true }))),
                  Effect.andThen(finish(key, want)),
                  Effect.andThen(settleWaiter(key, Exit.void)),
                  Effect.as(file.tag),
                  lock.withPermits(1),
                ),
              ),
            )
      return yield* run.pipe(
        Effect.map((tag) => ({ tag })),
        Effect.tapError((error) => tryAgain(key, want, error).pipe(lock.withPermits(1))),
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            want.isRunning = false
            want.offered = undefined
            if (want.type === "upload") doubt(key)
          }),
        ),
        Effect.ensuring(Effect.ignore(Effect.andThen(saveSometimes, pump).pipe(lock.withPermits(1)))),
      )
    })

  const answer = Effect.fnUntraced(function* (path: string, offer: string, given: DriveApi.Answer) {
    yield* Effect.gen(function* () {
      const key = keyOf(path)
      const want = wants.get(key)
      if (!want || want.id !== offer || want.isRunning) return
      if (given.type === "refused") {
        wants.delete(key)
        if (want.type === "upload") passedOver.set(key, want.digest.signature)
        const error = new DriveApi.TransferFailedError({ path, reason: "failed", message: given.message })
        yield* problem(path, given.message)
        yield* settleWaiter(key, Exit.fail(error))
        yield* settleSaver(key, Exit.fail(error))
      } else if (want.type === "upload" && want.digest.sha256 === given.sha256)
        yield* uploaded(want, given.tag, given.saveAs)
      yield* Effect.ignore(saveSometimes)
      yield* pump
    }).pipe(lock.withPermits(1))
  })

  return {
    ref,
    check,
    changed,
    // oxlint-disable-next-line ren/no-comments -- Whether a change of this device waits for the drive. A file that Ren refused has its reason, and waits for nothing.
    progress: Effect.gen(function* (): Effect.fn.Return<Progress, HandApi.FileSystemError> {
      const isAgain = yield* check
      const now = yield* Clock.currentTimeMillis
      const uploads = [...wants.values()].filter((want) => want.type === "upload")
      if (isAgain || uploads.some((want) => want.notBefore <= now)) return { state: "busy" }
      return { state: uploads.length > 0 || unread.size > 0 ? "later" : "idle" }
    }).pipe(Effect.orElseSucceed((): Progress => ({ state: "later" }))),
    open: Effect.fnUntraced(function* (input: DriveApi.OpenInput) {
      const now = yield* Clock.currentTimeMillis
      for (const [id, list] of pages) if (now - list.at > Duration.toMillis(listLifetime)) pages.delete(id)
      const list = pages.get(input.listId) ?? {
        at: now,
        after: current.order,
        files: new Map<number, ReadonlyArray<DriveApi.File>>(),
        last: undefined,
      }
      pages.set(input.listId, list)
      list.files.set(input.page, input.files)
      if (input.isLast) list.last = input.page
      if (!Predicate.isNumber(list.last) || list.files.size <= list.last) return
      pages.delete(input.listId)
      const files = new Map<string, DriveApi.File>()
      const left = new Map<string, LeftOut>()
      for (const file of [...list.files.values()].flat().toSorted((left, right) => (left.path < right.path ? -1 : 1))) {
        const key = keyOf(file.path)
        if (DriveDisk.isKeptOut(file.path)) left.set(file.path, { reason: DriveDisk.keptOut, tag: file.tag })
        else if (files.has(key)) left.set(file.path, { reason: sameHere, tag: file.tag })
        else files.set(key, file)
      }
      yield* opened(
        {
          access: input.access,
          isCopied: input.isCopied,
          startedAt: list.at,
          startedAfter: list.after,
          files,
        },
        left,
      )
    }),
    work: (brain: Brain.ID): Stream.Stream<DriveApi.Event> =>
      Stream.unwrap(
        Effect.gen(function* () {
          const events = yield* Queue.unbounded<DriveApi.Event>()
          const reader = { brain, events }
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              readers.push(reader)
              if (!current.list) Queue.offerUnsafe(events, { type: "wantsList" })
              // oxlint-disable-next-line ren/no-comments -- A brain opens the drive before it listens.
              for (const [path, { reason }] of leftOut)
                Queue.offerUnsafe(events, { type: "failed", path, message: reason })
              for (const each of problems.values()) Queue.offerUnsafe(events, { type: "failed", ...each })
            }).pipe(Effect.andThen(pump), lock.withPermits(1)),
            () =>
              Effect.sync(() => {
                readers.splice(readers.indexOf(reader), 1)
                for (const want of wants.values())
                  if (want.offered?.to === reader && !want.isRunning) want.offered = undefined
              }).pipe(Effect.andThen(pump), lock.withPermits(1)),
          )
          return Stream.fromQueue(events)
        }),
      ),
    hasList: () => Boolean(current.list),
    transfer,
    answer,
    fetch: Effect.fnUntraced(function* (brain: Brain.ID, path: string) {
      const waiter = yield* Effect.gen(function* () {
        const key = keyOf(path)
        const reason = leftOut.get(path)?.reason
        if (reason) return yield* new DriveApi.TransferFailedError({ path, reason: "failed", message: reason })
        const present = yield* Effect.try({
          try: () => foundAt(path),
          catch: DriveTransfer.failed(path, "The file cannot be read."),
        })
        const list = current.list
        const listed = list?.files.get(key)
        if (present && !(list && listed && isNewer(list, listed, present))) return Option.none()
        if (!list)
          return yield* new DriveApi.TransferFailedError({
            path,
            reason: "failed",
            message: "This device waits for the list of the drive.",
          })
        if (!listed) return yield* new HandApi.FileNotFoundError({ path })
        wantDownload(listed, { by: brain })
        if (wants.get(key)?.type !== "download") return Option.none()
        const waiting = yield* joined(waiters, key)
        yield* pump
        return Option.some(waiting)
      }).pipe(lock.withPermits(1))
      if (Option.isSome(waiter)) yield* Deferred.await(waiter.value)
    }),
    put: Effect.fnUntraced(function* (path: string, from: string) {
      const found = yield* Effect.tryPromise({
        try: () => stat(from),
        catch: (cause) =>
          DriveDisk.codeOf(cause) === "ENOENT" || DriveDisk.codeOf(cause) === "ENOTDIR"
            ? new HandApi.FileNotFoundError({ path: from })
            : fail(cause),
      })
      if (!found.isFile())
        return yield* new HandApi.WrongKindError({ path: from, actual: found.isDirectory() ? "directory" : "other" })
      if (found.size > Drive.maxFileBytes)
        return yield* new HandApi.FileTooLargeError({ path: from, sizeBytes: found.size, maxBytes: Drive.maxFileBytes })
      if (DriveDisk.isKeptOut(path)) return yield* fail(new Error(`${path}: ${DriveDisk.keptOut}`))
      const incoming = own(`incoming/${crypto.randomUUID()}`)
      yield* attempt(() => copyFile(from, incoming, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            const onDisk = yield* Effect.try({
              try: () => {
                const onDisk = locate(path)
                DriveDisk.makeParents(root, onDisk)
                if (!DriveDisk.statOf(join(root, onDisk))) DriveDisk.moveToFree(incoming, join(root, onDisk))
                // oxlint-disable-next-line ren/no-comments -- The agent shows a new version of its own file. Only a version that somebody else wrote there gets a copy.
                else
                  replaceWith(incoming, onDisk, shown.get(keyOf(path)) ?? entries.get(keyOf(path))?.sha256 ?? "", now)
                return onDisk
              },
              catch: fail,
            })
            // oxlint-disable-next-line ren/no-comments -- The file is complete, so it does not have to settle.
            const signature = yield* Effect.try({ try: () => DriveDisk.statOf(join(root, onDisk)), catch: fail })
            if (signature) seen.set(keyOf(path), { signature, at: 0 })
          }).pipe(lock.withPermits(1)),
        ),
        Effect.onError(() => Effect.promise(() => rm(incoming, { force: true }))),
      )
      yield* check
      const sha256 = wants.get(keyOf(path))
      if (sha256?.type === "upload") shown.set(keyOf(path), sha256.digest.sha256)
    }),
    remove: Effect.fnUntraced(function* (path: string) {
      const key = keyOf(path)
      // oxlint-disable-next-line ren/no-comments -- An upload that runs now would bring the file back after the drive deleted it.
      if (wants.get(key)?.isRunning)
        return yield* new DriveApi.TransferFailedError({
          path,
          reason: "changed",
          message: `${path} is copied at this moment. Try again in some seconds.`,
        })
      const other = leftOut.get(path)
      if (other) return { wasHere: false, tag: other.tag }
      if (DriveDisk.isKeptOut(path)) return { wasHere: false, tag: null }
      const here = yield* attempt(async () => foundAt(path))
      // oxlint-disable-next-line ren/no-comments -- Nobody knows yet whether the drive will delete it. The next try names the same version, never one that came meanwhile.
      const known = entries.get(key) ?? current.list?.files.get(key) ?? receipts.get(key)
      const tag = known ? known.tag : null
      const now = yield* Clock.currentTimeMillis
      if (here) yield* setAside(key, here.onDisk, now, { isUnsaved: !isSaved(key, here.signature) })
      entries.delete(key)
      wants.delete(key)
      record(key, { tag, file: undefined })
      yield* save
      return { wasHere: Boolean(here), tag }
    }, lock.withPermits(1)),
    // oxlint-disable-next-line ren/no-comments -- Waits until the drive has the file as it is now, and says under which name. The caller says that the file is complete, so it does not have to settle.
    saved: Effect.fnUntraced(function* (path: string) {
      const saver = yield* Effect.gen(function* () {
        const key = keyOf(path)
        const failed = (message: string) => new DriveApi.TransferFailedError({ path, reason: "failed", message })
        if (DriveDisk.isKeptOut(path)) return yield* failed(DriveDisk.keptOut)
        const file = yield* Effect.try({
          try: () => foundAt(path),
          catch: DriveTransfer.failed(path, "The file cannot be read."),
        })
        if (!file) return yield* new HandApi.FileNotFoundError({ path })
        seen.set(key, { signature: file.signature, at: 0 })
        passedOver.delete(key)
        unread.delete(key)
        const isChanging = yield* look(key, file, yield* Clock.currentTimeMillis)
        const entry = entries.get(key)
        if (entry && isSaved(key, file.signature)) return Effect.succeed({ path: entry.path })
        const want = wants.get(key)
        if (!isChanging && want?.type !== "upload")
          return yield* failed(problems.get(key)?.message ?? "The file cannot be saved in this drive.")
        if (want && !want.isRunning) Object.assign(want, { notBefore: 0 })
        const waiting = yield* joined(savers, key)
        yield* pump
        return Deferred.await(waiting)
      }).pipe(lock.withPermits(1))
      return yield* saver
    }),
    waiting: Effect.gen(function* () {
      yield* rescue
      const result = yield* scan
      if (result.isAgain) changed.openUnsafe()
      yield* saveSometimes
      yield* pump
      if (current.access === "read") return { files: [], refused: [] }
      const left = [...result.files].filter(([key, file]) => !isSaved(key, file.signature))
      const isRefused = ([key, file]: readonly [string, DriveDisk.Found]) => {
        const passed = passedOver.get(key)
        return Boolean(passed && DriveDisk.isSame(passed, file.signature))
      }
      return {
        files: left.filter((each) => !isRefused(each)).map(([, file]) => file.path),
        refused: [...shared.values(), ...left.filter(isRefused).map(([, file]) => file.path)],
      }
    }).pipe(lock.withPermits(1)),
    // oxlint-disable-next-line ren/no-comments -- For an executor that stops.
    flush: Effect.suspend(() => (current.isDirty ? save : Effect.void)).pipe(lock.withPermits(1)),
    // oxlint-disable-next-line ren/no-comments -- Takes the copy away. A file that the drive does not have yet stays, and so does what is known about it. People and programs go on writing here meanwhile, so it deletes only what it looked at.
    close: Effect.gen(function* () {
      yield* rescue
      const found = yield* attempt(() => DriveDisk.walk(root))
      const aside = own(`removed/${yield* Clock.currentTimeMillis}${unsaved}`)
      const removeClean = async (file: DriveDisk.Found) => {
        const key = keyOf(file.path)
        const target = join(root, file.onDisk)
        const digest = entries.has(key) ? await DriveDisk.digest(target).catch(() => undefined) : undefined
        if (!digest || digest.sha256 !== entries.get(key)?.sha256 || uncertain.has(key)) return
        DriveDisk.checkParents(root, file.onDisk)
        const to = join(aside, file.onDisk)
        mkdirSync(dirname(to), { recursive: true })
        renameSync(target, to)
        // oxlint-disable-next-line ren/no-comments -- A rename changes only the time of the last change of the name. Anything else is a write that came after the look.
        const moved = lstatSync(to)
        const { signature } = digest
        if (
          moved.size === signature.sizeBytes &&
          moved.mtimeMs === signature.modifiedAtMs &&
          moved.ino === signature.inode
        ) {
          rmSync(to)
          entries.delete(key)
        } else DriveDisk.moveToFree(to, target)
      }
      yield* Effect.forEach(
        found.files,
        // oxlint-disable-next-line ren/no-comments -- A file that cannot be moved stays, and the others go.
        (file) => Effect.ignore(attempt(() => removeClean(file))),
        { discard: true },
      )
      wants.clear()
      current.list = undefined
      const removed = yield* attempt(async () => {
        await removeEmpty(own("removed"))
        const names = await readdir(own("removed"))
        await Promise.all(
          names
            .filter((name) => !name.endsWith(unsaved))
            .map((name) => rm(own(`removed/${name}`), { recursive: true, force: true })),
        )
        return names
      })
      // oxlint-disable-next-line ren/no-comments -- A file that loses one of its names looks changed, so the old versions are compared again.
      yield* rescue
      const isGone = yield* attempt(async () => {
        await rm(join(root, DriveDisk.list), { force: true })
        await removeEmpty(root)
        const isWritten = [...replaced.keys()].some(
          (id) => isTaken(`${DriveDisk.own}/replaced/${id}`) && !isAsCompared(id),
        )
        const left = (await readdir(root)).filter((name) => name !== DriveDisk.own)
        if (left.length > 0 || isWritten || removed.some((name) => name.endsWith(unsaved))) return false
        await rm(own(""), { recursive: true, force: true })
        return rmdir(root).then(
          () => true,
          () => false,
        )
      })
      if (isGone) return
      yield* makeFolders
      yield* save
    }).pipe(lock.withPermits(1)),
  }
})

export type Interface = Effect.Success<ReturnType<typeof make>>

// oxlint-disable-next-line ren/no-comments -- Never deletes a file of a person: `rmdir` takes only a folder that is empty at that moment.
const removeEmpty = async (folder: string): Promise<void> => {
  await Promise.all(
    (await readdir(folder, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && entry.name !== DriveDisk.own)
      .map(async (entry) => {
        const inner = join(folder, entry.name)
        await removeEmpty(inner)
        await rmdir(inner).catch(() => undefined)
      }),
  )
  const left = (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.name !== DriveDisk.own)
  if (left.every((entry) => entry.isFile() && DriveDisk.isJunk(entry.name)))
    await Promise.all(left.map((entry) => rm(join(folder, entry.name), { force: true })))
}
