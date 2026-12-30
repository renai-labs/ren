export * as DriveFolder from "./folder.js"

import { DriveApi } from "@ren/hand-api/drive-api"
import { HandApi } from "@ren/hand-api/hand-api"
import type { Brain } from "@ren/schema/brain"
import { Drive } from "@ren/schema/drive"
import { Clock, Deferred, Duration, Effect, Exit, Option, Predicate, Queue, Schema, Semaphore, Stream } from "effect"
import { constants, lstatSync, mkdirSync, rmSync } from "node:fs"
import { copyFile, mkdir, open, readdir, rename, rm, rmdir, stat } from "node:fs/promises"
import { dirname, join } from "node:path"
import { DriveDisk } from "./disk.js"
import { DriveTransfer } from "./transfer.js"

export interface Options {
  // oxlint-disable-next-line ren/no-comments -- A file is saved when nobody changed it for this long, so a file that a program still writes waits.
  readonly settleFor: Duration.Duration
}

const removedFor = Duration.days(14)

// oxlint-disable-next-line ren/no-comments -- A list that Ren read before our upload does not have the file yet. No list is older than this.
const listLifetime = Duration.minutes(10)

const answerWithin = Duration.seconds(60)

const keepReplacedFor = Duration.seconds(10)

const firstRetry = Duration.seconds(30)

const longestRetry = Duration.minutes(10)

const tooLarge = "The file is larger than 100 MiB, which is the most that the drive takes."

const Entry = Schema.Struct({
  path: Schema.String,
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
    replaced: Schema.Array(
      Schema.Struct({ id: Schema.String, path: Schema.String, sha256: Schema.String, at: Schema.Number }),
    ),
  }),
)
type Replaced = (typeof State.Type)["replaced"][number]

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

type Want = (Upload | Download) & {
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

interface List {
  readonly access: Drive.Access
  readonly isCopied: boolean
  readonly startedAt: number
  readonly files: ReadonlyMap<string, DriveApi.File>
}

const conflictName = (path: string, isTaken: (path: string) => boolean) => {
  const slash = path.lastIndexOf("/") + 1
  const dot = path.lastIndexOf(".")
  const at = dot > slash ? dot : path.length
  const nameOf = (count: number) =>
    `${path.slice(0, at)} (kept on this device${count > 1 ? ` ${count}` : ""})${path.slice(at)}`
  const next = (count: number): string => (isTaken(nameOf(count)) ? next(count + 1) : nameOf(count))
  return next(1)
}

export const make = Effect.fnUntraced(function* (root: string, ref: DriveApi.Ref, options: Options) {
  const fail = (cause: unknown) =>
    new HandApi.FileSystemError({ path: root, message: cause instanceof Error ? cause.message : String(cause) })
  const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: fail })
  const own = (name: string) => join(root, DriveDisk.own, name)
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
  const replaced = new Map<string, Replaced>(
    Option.match(stored, { onNone: () => [], onSome: (state) => state.replaced.map((each) => [each.id, each]) }),
  )
  const wants = new Map<string, Want>()
  const problems = new Map<string, string>()
  const seen = new Map<string, { readonly signature: DriveDisk.Signature; readonly at: number }>()
  const waiters = new Map<string, Deferred.Deferred<void, HandApi.FileNotFoundError | DriveApi.TransferFailedError>>()
  const readers: Array<Reader> = []
  const pages = new Map<
    string,
    { readonly at: number; readonly files: Map<number, ReadonlyArray<DriveApi.File>>; last: number | undefined }
  >()
  const shown = new Map<string, string>()
  // oxlint-disable-next-line ren/no-comments -- Files of the drive that this device cannot have next to another one, with the reason.
  const leftOut = new Map<string, string>()
  // oxlint-disable-next-line ren/no-comments -- Changed files that are not saved, such as one that Ren refused. They wait for their next change or the next list.
  const passedOver = new Map<string, DriveDisk.Signature>()
  const current: { list: List | undefined; access: Drive.Access; isDirty: boolean } = {
    list: undefined,
    access: Option.match(stored, { onNone: () => "read", onSome: (state) => state.access }),
    isDirty: false,
  }
  const lock = yield* Semaphore.make(1)

  const save = Effect.gen(function* () {
    current.isDirty = false
    const content = Schema.encodeSync(State)({
      spaceId: ref.spaceId,
      kind: ref.kind,
      access: current.access,
      usedAt: yield* Clock.currentTimeMillis,
      entries: [...entries.values()],
      replaced: [...replaced.values()],
    })
    yield* attempt(async () => {
      const next = own("state.json.next")
      await using handle = await open(next, "w", 0o600)
      await handle.writeFile(content)
      await handle.sync()
      await rename(next, join(root, stateFile))
    })
  })

  const publish = (event: DriveApi.Event) =>
    Effect.forEach(readers, (reader) => Queue.offer(reader.events, event), { discard: true })

  const problem = Effect.fnUntraced(function* (path: string, message: string) {
    if (problems.get(keyOf(path)) === message) return
    problems.set(keyOf(path), message)
    yield* publish({ type: "failed", path, message })
  })

  const settleWaiter = (key: string, exit: Exit.Exit<void, HandApi.FileNotFoundError | DriveApi.TransferFailedError>) =>
    Effect.suspend(() => {
      const waiter = waiters.get(key)
      waiters.delete(key)
      return waiter ? Effect.asVoid(Deferred.done(waiter, exit)) : Effect.void
    })

  const fresh = { isWaitedFor: false, askedBy: undefined, offered: undefined, isRunning: false, tries: 0, notBefore: 0 }

  const wantUpload = (upload: Omit<Upload, "type">) => {
    const key = keyOf(upload.path)
    const before = wants.get(key)
    if (before?.isRunning) return
    if (before?.type === "upload" && before.digest.sha256 === upload.digest.sha256) {
      wants.set(key, { ...before, ...upload })
      return
    }
    wants.set(key, { ...fresh, type: "upload", ...upload })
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
      ...fresh,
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
      ? { type: "wantsDownload", path: want.path, tag: want.tag, isWaitedFor: want.isWaitedFor }
      : {
          type: "wantsUpload",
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

  // oxlint-disable-next-line ren/no-comments -- Gives the next files to the brains that listen. What somebody waits for goes first, then uploads, then the copy with its small files first.
  const pump = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    for (const want of wants.values())
      if (want.offered && !want.isRunning && now - want.offered.at > Duration.toMillis(answerWithin)) {
        want.tries += 1
        want.offered = undefined
        want.notBefore =
          now + Math.min(Duration.toMillis(firstRetry) * 2 ** want.tries, Duration.toMillis(longestRetry))
      }
    const last = readers.at(-1)
    if (!last) return
    const newest = new Map(readers.map((reader) => [reader.brain, reader]))
    const busy = [...wants.values()].filter((want) => want.offered && !want.isWaitedFor).length
    const next = [...wants.values()]
      .filter((want) => !want.offered && !want.isRunning && want.notBefore <= now)
      .toSorted((left, right) => rank(left) - rank(right) || sizeOf(left) - sizeOf(right))
    const urgent = next.filter((want) => want.isWaitedFor)
    const others = next.filter((want) => !want.isWaitedFor).slice(0, Math.max(0, DriveApi.maxAtOnce - busy))
    yield* Effect.forEach(
      [...urgent, ...others],
      (want) => {
        const to = (want.askedBy && newest.get(want.askedBy)) ?? last
        want.offered = { to, at: now }
        return Queue.offer(to.events, eventOf(want))
      },
      { discard: true },
    )
  })

  const locate = (path: string) => entries.get(keyOf(path))?.path ?? path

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

  const readDigest = (file: DriveDisk.Found) =>
    attempt(async () => {
      const digest = DriveDisk.digest(join(root, file.onDisk))
      return Option.fromNullishOr(
        await digest.catch((cause: unknown) => {
          if (DriveDisk.codeOf(cause) === "ENOENT") return null
          throw cause
        }),
      )
    }).pipe(Effect.catch((error) => Effect.as(problem(file.path, error.message), Option.none())))

  // oxlint-disable-next-line ren/no-comments -- What the bytes of a changed file mean: a version that is known, the one of the drive, or a new one that must be saved.
  const isKnown = (key: string, digest: DriveDisk.Digest) => {
    const entry = entries.get(key)
    if (entry?.sha256 !== digest.sha256) return false
    entries.set(key, { ...entry, signature: digest.signature })
    current.isDirty = true
    forgetUpload(key)
    return true
  }

  const isInDrive = (key: string, digest: DriveDisk.Digest) => {
    const listed = current.list?.files.get(key)
    if (listed?.tag !== digest.md5) return false
    entries.set(key, {
      path: listed.path,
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
    if (isKnown(key, digest) || isInDrive(key, digest)) return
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
      forgetUpload(key)
      return false
    }
    if (!isSettled(key, file.signature, now)) return true
    if (isJudged(key, file.signature)) return false
    if (file.signature.sizeBytes > Drive.maxFileBytes) {
      yield* problem(file.path, tooLarge)
      return false
    }
    const digest = yield* readDigest(file)
    if (Option.isNone(digest)) return true
    judge(key, file, digest.value)
    return false
  })

  // oxlint-disable-next-line ren/no-comments -- Finds what changed on this device. Never deletes, and never takes a missing file for a file that somebody wants to delete in the drive.
  const scan = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const found = yield* attempt(() => DriveDisk.walk(root))
    yield* Effect.forEach(
      found.left.flatMap((each) =>
        Option.toArray(Schema.decodeUnknownOption(Drive.Path)(each.name)).map((path) => ({
          path,
          reason: each.reason,
        })),
      ),
      (each) => problem(each.path, each.reason),
      { discard: true },
    )
    const there = new Map<string, DriveDisk.Found>()
    yield* Effect.forEach(
      found.files.filter((file) => !DriveDisk.isReserved(file.path)),
      (file) => {
        const key = keyOf(file.path)
        if (there.has(key))
          return problem(file.path, "Another file in this folder has the same name, written with other characters.")
        there.set(key, file)
        return Effect.void
      },
      { discard: true },
    )
    const again = yield* Effect.forEach(there, ([key, file]) => look(key, file, now))
    for (const key of wants.keys()) if (!there.has(key)) forgetUpload(key)
    for (const key of seen.keys()) if (!there.has(key)) seen.delete(key)
    return { files: there, isAgain: again.some(Boolean) }
  })

  // oxlint-disable-next-line ren/no-comments -- A program can write to the old version of a file while a new one takes its place. That change gets its own file.
  const rescue = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const due = [...replaced.values()].filter((each) => now - each.at >= Duration.toMillis(keepReplacedFor))
    yield* Effect.forEach(
      due,
      (each) =>
        attempt(async () => {
          const file = own(`replaced/${each.id}`)
          const digest = await DriveDisk.digest(file).catch(() => undefined)
          if (digest && digest.sha256 !== each.sha256) {
            const to = conflictName(each.path, (path) =>
              Boolean(lstatSync(join(root, path), { throwIfNoEntry: false })),
            )
            DriveDisk.makeParents(root, to)
            DriveDisk.moveToFree(file, join(root, to))
          } else if (digest) await rm(file, { force: true })
          replaced.delete(each.id)
          current.isDirty = true
        }),
      { discard: true },
    )
  })

  const forgetOld = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    yield* attempt(async () => {
      const folders = await readdir(own("removed"))
      await Promise.all(
        folders
          .filter((name) => now - Number(name) > Duration.toMillis(removedFor))
          .map((name) => rm(own(`removed/${name}`), { recursive: true, force: true })),
      )
    })
  })

  const writeNames = Effect.suspend(() => {
    const list = current.list
    if (!list) return Effect.void
    const lines = [...list.files].map(([key, file]) => {
      const reason = problems.get(key)
      if (reason) return `${file.path}\t${reason}`
      return entries.has(key) ? file.path : `${file.path}\tnot copied to this device yet`
    })
    const others = [...leftOut].map(([path, reason]) => `${path}\t${reason}`)
    return attempt(async () => {
      const next = own("names.next")
      await Bun.write(next, `${[...lines, ...others].toSorted().join("\n")}\n`)
      await rename(next, join(root, DriveDisk.list))
    })
  })

  const setAside = (key: string, onDisk: string, at: number) =>
    attempt(async () => {
      const to = own(`removed/${at}/${onDisk}`)
      await mkdir(dirname(to), { recursive: true })
      await rename(join(root, onDisk), to)
      entries.delete(key)
      current.isDirty = true
    })

  const reconcile = Effect.fnUntraced(function* (list: List, there: ReadonlyMap<string, DriveDisk.Found>) {
    for (const [key, file] of list.files) {
      const found = there.get(key)
      const entry = entries.get(key)
      const isClean = found && entry && DriveDisk.isSame(entry.signature, found.signature)
      if (!found) {
        if (list.isCopied) wantDownload(file)
      } else if (isClean) {
        if (entry.tag !== file.tag) wantDownload(file)
      } else if (list.access === "read" && entry?.tag !== file.tag) wantDownload(file)
    }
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
    yield* Effect.forEach(gone, ([key, entry]) => setAside(key, there.get(key)?.onDisk ?? entry.path, at), {
      discard: true,
    })
  })

  const check = Effect.gen(function* () {
    const result = yield* scan
    yield* rescue
    if (current.isDirty) yield* save
    yield* pump
    return result.isAgain || replaced.size > 0
  }).pipe(lock.withPermits(1))

  const opened = Effect.fnUntraced(function* (list: List) {
    yield* makeFolders
    current.list = list
    current.access = list.access
    problems.clear()
    passedOver.clear()
    for (const want of wants.values()) want.notBefore = 0
    for (const [key, want] of wants)
      if (want.type === "download" && !want.isRunning && !want.offered && !want.isWaitedFor) wants.delete(key)
    const result = yield* scan
    yield* reconcile(list, result.files)
    yield* forgetOld
    yield* writeNames
    yield* save
    yield* pump
  }, lock.withPermits(1))

  const finish = Effect.fnUntraced(function* (key: string, want: Want) {
    if (wants.get(key) === want) wants.delete(key)
    problems.delete(key)
    current.isDirty = true
  })

  const isTaken = (path: string) => Boolean(lstatSync(join(root, path), { throwIfNoEntry: false }))

  // oxlint-disable-next-line ren/no-comments -- Gives a whole file its name. A version on this device that the drive does not have is never replaced.
  const place = Effect.fnUntraced(function* (
    path: string,
    file: { readonly file: string; readonly sha256: string; readonly tag: string },
  ) {
    const key = keyOf(path)
    const now = yield* Clock.currentTimeMillis
    const refused = DriveTransfer.failed(path, "The file could not be put in its folder.")
    const onDisk = locate(path)
    const target = join(root, onDisk)
    const before = yield* Effect.try({ try: () => DriveDisk.statOf(target), catch: refused })
    const entry = entries.get(key)
    if (before && !(entry && DriveDisk.isSame(entry.signature, before))) {
      const digest = yield* Effect.tryPromise({ try: () => DriveDisk.digest(target), catch: refused })
      if (digest?.sha256 === file.sha256) {
        yield* Effect.promise(() => rm(file.file, { force: true }))
        entries.set(key, { path, tag: file.tag, sha256: file.sha256, signature: digest.signature, savedAt: now })
        return
      }
      if (current.access === "read")
        yield* Effect.try({
          try: () => {
            const kept = conflictName(onDisk, isTaken)
            DriveDisk.moveToFree(target, join(root, kept))
          },
          catch: refused,
        })
      else if (digest?.sha256 !== entry?.sha256 || !digest)
        return yield* new DriveApi.TransferFailedError({
          path,
          reason: "changed",
          message: "The file changed on this device, so the version of the drive did not replace it.",
        })
      else if (entry) entries.set(key, { ...entry, signature: digest.signature })
    }
    const id = crypto.randomUUID()
    yield* Effect.try({
      try: () => {
        DriveDisk.makeParents(root, onDisk)
        const known = entries.get(key)
        const present = DriveDisk.statOf(target)
        if (!present) DriveDisk.moveToFree(file.file, target)
        else if (known && DriveDisk.isSame(known.signature, present)) {
          replaced.set(id, { id, path: onDisk, sha256: known.sha256, at: now })
          DriveDisk.replace(file.file, target, own(`replaced/${id}`))
        } else
          throw new DriveApi.TransferFailedError({
            path,
            reason: "changed",
            message: "The file changed on this device, so the version of the drive did not replace it.",
          })
        const signature = DriveDisk.statOf(target)
        if (signature) entries.set(key, { path, tag: file.tag, sha256: file.sha256, signature, savedAt: now })
      },
      catch: refused,
    })
  })

  // oxlint-disable-next-line ren/no-comments -- The drive has this version now. With another name, the file on this device takes that name, and the version of the other person comes to the old one.
  const uploaded = Effect.fnUntraced(function* (want: Upload & Want, tag: string, saveAs?: string) {
    const key = keyOf(want.path)
    const now = yield* Clock.currentTimeMillis
    const saved = { tag, sha256: want.digest.sha256, savedAt: now }
    yield* finish(key, want)
    if (!saveAs || keyOf(saveAs) === key) {
      entries.set(key, { ...saved, path: want.path, signature: want.digest.signature })
      yield* publish({ type: "saved", path: want.path })
      return
    }
    entries.delete(key)
    yield* Effect.try({
      try: () => {
        const from = join(root, want.onDisk)
        const present = DriveDisk.statOf(from)
        if (!present) return
        DriveDisk.makeParents(root, saveAs)
        DriveDisk.moveToFree(from, join(root, saveAs))
        const signature = DriveDisk.statOf(join(root, saveAs))
        // oxlint-disable-next-line ren/no-comments -- A change since the upload stays visible as a change, because the hash is the one of the upload.
        if (signature)
          entries.set(keyOf(saveAs), {
            ...saved,
            path: saveAs,
            signature: DriveDisk.isSame(present, want.digest.signature) ? signature : want.digest.signature,
          })
      },
      catch: DriveTransfer.failed(want.path, "The file could not get its new name."),
    })
    yield* publish({ type: "saved", path: saveAs })
    const listed = current.list?.files.get(key)
    wantDownload(listed ?? { path: want.path, sizeBytes: 0, tag: "" })
  })

  const tryAgain = Effect.fnUntraced(function* (key: string, want: Want, error: DriveApi.TransferFailedError) {
    const now = yield* Clock.currentTimeMillis
    want.isRunning = false
    want.offered = undefined
    want.tries += 1
    const isQuick = (error.reason === "linkExpired" || error.reason === "changed") && want.tries <= 3
    want.notBefore = isQuick
      ? 0
      : now + Math.min(Duration.toMillis(firstRetry) * 2 ** want.tries, Duration.toMillis(longestRetry))
    if (error.reason === "changed" && want.type === "download") {
      wants.delete(key)
      return yield* settleWaiter(key, Exit.void)
    }
    if (!isQuick) yield* problem(want.path, error.message)
    if (!isQuick || want.type === "upload") yield* settleWaiter(key, Exit.fail(error))
  })

  const transfer = (input: {
    readonly path: string
    readonly direction: "download" | "upload"
    readonly link: DriveApi.Link
    readonly saveAs?: string | undefined
  }): Effect.Effect<{ readonly tag: string }, DriveApi.TransferFailedError> =>
    Effect.gen(function* () {
      const key = keyOf(input.path)
      const want = yield* Effect.suspend(() => {
        const found = wants.get(key)
        if (!found || found.type !== input.direction || found.isRunning)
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
          }),
        ),
        Effect.ensuring(Effect.ignore(check)),
      )
    })

  const answer = Effect.fnUntraced(function* (path: string, given: DriveApi.Answer) {
    yield* Effect.gen(function* () {
      const key = keyOf(path)
      const want = wants.get(key)
      if (!want || want.isRunning) return
      if (given.type === "refused") {
        wants.delete(key)
        if (want.type === "upload") passedOver.set(key, want.digest.signature)
        const error = new DriveApi.TransferFailedError({ path, reason: "failed", message: given.message })
        yield* problem(path, given.message)
        yield* settleWaiter(key, Exit.fail(error))
      } else if (want.type === "upload" && want.digest.sha256 === given.sha256)
        yield* uploaded(want, given.tag, given.saveAs).pipe(Effect.ignore)
    }).pipe(lock.withPermits(1))
    yield* Effect.ignore(check)
  })

  return {
    ref,
    check,
    open: Effect.fnUntraced(function* (input: DriveApi.OpenInput) {
      const now = yield* Clock.currentTimeMillis
      for (const [id, list] of pages) if (now - list.at > Duration.toMillis(listLifetime)) pages.delete(id)
      const list = pages.get(input.listId) ?? {
        at: now,
        files: new Map<number, ReadonlyArray<DriveApi.File>>(),
        last: undefined,
      }
      pages.set(input.listId, list)
      list.files.set(input.page, input.files)
      if (input.isLast) list.last = input.page
      if (!Predicate.isNumber(list.last) || list.files.size <= list.last) return
      pages.delete(input.listId)
      const files = new Map<string, DriveApi.File>()
      const others: Array<string> = []
      for (const file of [...list.files.values()].flat().toSorted((left, right) => (left.path < right.path ? -1 : 1))) {
        if (DriveDisk.isReserved(file.path)) continue
        if (files.has(keyOf(file.path))) others.push(file.path)
        else files.set(keyOf(file.path), file)
      }
      leftOut.clear()
      for (const path of others)
        leftOut.set(
          path,
          "This device takes it for the same file as another one, because only upper and lower case differ.",
        )
      yield* opened({ access: input.access, isCopied: input.isCopied, startedAt: list.at, files })
      yield* Effect.forEach(leftOut, ([path, message]) => publish({ type: "failed", path, message }), { discard: true })
    }),
    work: (brain: Brain.ID): Stream.Stream<DriveApi.Event> =>
      Stream.unwrap(
        Effect.gen(function* () {
          const events = yield* Queue.unbounded<DriveApi.Event>()
          const reader = { brain, events }
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              readers.push(reader)
              // oxlint-disable-next-line ren/no-comments -- A brain opens the drive before it listens.
              for (const [path, message] of leftOut) Queue.offerUnsafe(events, { type: "failed", path, message })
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
    transfer,
    answer,
    fetch: Effect.fnUntraced(function* (brain: Brain.ID, path: string) {
      const waiter = yield* Effect.gen(function* () {
        const key = keyOf(path)
        const onDisk = locate(path)
        const present = yield* Effect.try({
          try: () => DriveDisk.statOf(join(root, onDisk)),
          catch: DriveTransfer.failed(path, "The file cannot be read."),
        })
        if (present) return Option.none()
        const listed = current.list?.files.get(key)
        if (!listed) return yield* new HandApi.FileNotFoundError({ path })
        wantDownload(listed, { by: brain })
        const waiting =
          waiters.get(key) ?? (yield* Deferred.make<void, HandApi.FileNotFoundError | DriveApi.TransferFailedError>())
        waiters.set(key, waiting)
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
      if (DriveDisk.isReserved(path)) return yield* fail(new Error(`${path} is a name that Ren uses itself.`))
      const incoming = own(`incoming/${crypto.randomUUID()}`)
      yield* attempt(() => copyFile(from, incoming, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            const onDisk = locate(path)
            yield* Effect.try({
              try: () => {
                DriveDisk.makeParents(root, onDisk)
                const target = join(root, onDisk)
                if (!DriveDisk.statOf(target)) return DriveDisk.moveToFree(incoming, target)
                const id = crypto.randomUUID()
                // oxlint-disable-next-line ren/no-comments -- The agent shows a new version of its own file. Only a version that somebody else wrote there gets a copy.
                const known = shown.get(keyOf(path)) ?? entries.get(keyOf(path))?.sha256 ?? ""
                replaced.set(id, { id, path: onDisk, sha256: known, at: now })
                DriveDisk.replace(incoming, target, own(`replaced/${id}`))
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
      const onDisk = locate(path)
      const isHere = yield* attempt(async () => {
        if (!DriveDisk.statOf(join(root, onDisk))) return false
        DriveDisk.makeParents(root, onDisk)
        return true
      })
      if (isHere) yield* setAside(key, onDisk, yield* Clock.currentTimeMillis)
      entries.delete(key)
      wants.delete(key)
      if (current.list)
        current.list = { ...current.list, files: new Map([...current.list.files].filter(([each]) => each !== key)) }
      yield* save
      return { wasHere: isHere }
    }, lock.withPermits(1)),
    waiting: Effect.gen(function* () {
      const result = yield* scan
      if (current.isDirty) yield* save
      if (current.access === "read") return []
      return [...result.files].flatMap(([key, file]) => {
        const entry = entries.get(key)
        return entry && DriveDisk.isSame(entry.signature, file.signature) ? [] : [file.path]
      })
    }).pipe(lock.withPermits(1)),
    // oxlint-disable-next-line ren/no-comments -- Takes the copy away. A file that the drive does not have yet stays, and so does what is known about it.
    close: Effect.gen(function* () {
      const found = yield* attempt(() => DriveDisk.walk(root))
      const left = { files: found.left.length }
      yield* Effect.forEach(
        found.files,
        (file) =>
          attempt(async () => {
            const key = keyOf(file.path)
            const entry = entries.get(key)
            const target = join(root, file.onDisk)
            const digest = entry ? await DriveDisk.digest(target).catch(() => undefined) : undefined
            const present = digest ? DriveDisk.statOf(target) : undefined
            if (
              !digest ||
              !present ||
              digest.sha256 !== entry?.sha256 ||
              !DriveDisk.isSame(digest.signature, present)
            ) {
              left.files += 1
              return
            }
            rmSync(target)
            entries.delete(key)
          }),
        { discard: true },
      )
      const unsaved = yield* attempt(async () => {
        const kept = await Promise.all(
          [...replaced.values()].map(async (each) => {
            const digest = await DriveDisk.digest(own(`replaced/${each.id}`)).catch(() => undefined)
            return digest && digest.sha256 !== each.sha256
          }),
        )
        return kept.some(Boolean)
      })
      wants.clear()
      current.list = undefined
      yield* attempt(async () => {
        await rm(own("removed"), { recursive: true, force: true })
        await rm(join(root, DriveDisk.list), { force: true })
        await removeEmpty(root)
        if (left.files === 0 && !unsaved) await rm(root, { recursive: true, force: true })
        else mkdirSync(own("removed"), { recursive: true })
      })
      if (left.files > 0 || unsaved) yield* save
    }).pipe(lock.withPermits(1)),
  }
})

export type Interface = Effect.Success<ReturnType<typeof make>>

const removeEmpty = async (folder: string): Promise<void> => {
  const entries = await readdir(folder, { withFileTypes: true })
  await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && entry.name !== DriveDisk.own)
      .map(async (entry) => {
        const inner = join(folder, entry.name)
        await removeEmpty(inner)
        await rmdir(inner).catch(() => undefined)
      }),
  )
}
