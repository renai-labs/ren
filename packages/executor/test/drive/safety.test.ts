import { describe, expect } from "bun:test"
import { Duration, Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { closeSync, existsSync, openSync, readdirSync, writeFileSync, writeSync } from "node:fs"
import { chmod, readdir, rename, rm, symlink } from "node:fs/promises"
import { join } from "node:path"
import { DriveDisk } from "../../src/drive/disk.js"
import { TestDrive } from "../lib/drive-folder.js"
import { testEffect } from "../lib/effect.js"

const it = testEffect(Layer.empty)

const { names, open, read, setup, temporary, work, write, wantsOf } = TestDrive

const listed = (root: string) => read(root, ".ren-files.txt").pipe(Effect.map((text) => text ?? ""))

const separate = "résumé.md".normalize("NFD")
const joined = "résumé.md".normalize("NFC")

describe("a drive folder loses nothing", () => {
  it.live("a name with its accents written apart is the same file, so an old version never replaces a new one", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put(joined, "one")
      yield* write(drive.root, separate, "one")
      yield* open(drive)
      yield* work(drive)
      drive.storage.put(joined, "two, from a teammate")
      yield* open(drive)
      yield* work(drive)
      yield* open(drive)
      yield* work(drive)
      expect(drive.storage.text(joined)).toBe("two, from a teammate")
      expect(drive.storage.paths()).toEqual([joined])
      expect(yield* names(drive.root)).toHaveLength(1)
      expect(yield* read(drive.root, separate)).toBe("two, from a teammate")
    }),
  )

  it.live("a download finds the name on the disk also for a file that it never saw before", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put(joined, "theirs")
      yield* open(drive)
      yield* write(drive.root, separate, "mine")
      yield* work(drive)
      expect(yield* names(drive.root)).not.toEqual([joined, separate].toSorted())
      expect(
        drive.storage
          .paths()
          .map((path) => drive.storage.text(path) ?? "")
          .toSorted(),
      ).toEqual(["mine", "theirs"])
    }),
  )

  it.live("of two files whose names are the same for the drive, none is saved, and both are named", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      yield* write(drive.root, separate, "one")
      yield* write(drive.root, joined, "two")
      yield* open(drive)
      const events = yield* work(drive)
      if ((yield* names(drive.root)).length === 1) return
      expect(drive.storage.paths()).toEqual([])
      expect(events.some((event) => event.type === "failed" && event.path === joined)).toBe(true)
      expect(yield* drive.folder.waiting).toEqual({ files: [], refused: [joined] })
      yield* Effect.promise(() => rm(join(drive.root, separate)))
      yield* work(drive)
      expect(drive.storage.text(joined)).toBe("two")
    }),
  )

  it.effect("a program that writes to the old version at the moment of the look does not lose what it writes", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      const start = "0".repeat(8 * 1024 * 1024)
      drive.storage.put("log.txt", start)
      yield* open(drive)
      yield* work(drive)
      const program = openSync(join(drive.root, "log.txt"), "a")
      yield* Effect.addFinalizer(() => Effect.sync(() => closeSync(program)))
      drive.storage.put("log.txt", "theirs\n")
      yield* open(drive)
      yield* work(drive)
      yield* TestClock.adjust("11 seconds")
      const writing = { isOn: true, count: 0 }
      const writer = (async () => {
        while (writing.isOn) {
          writeSync(program, "+")
          writing.count += 1
          // oxlint-disable-next-line no-await-in-loop -- The executor reads between two writes.
          await new Promise((resolve) => setImmediate(resolve))
        }
      })()
      yield* drive.folder.check
      writing.isOn = false
      yield* Effect.promise(() => writer)
      yield* drive.folder.check
      yield* work(drive)
      expect(drive.storage.text("log.txt")).toBe("theirs\n")
      expect(drive.storage.text("log (kept on this device).txt")).toBe(start + "+".repeat(writing.count))
    }),
  )

  it.live(
    "closing a folder keeps an old version that somebody still writes, and a deleted file with an unsaved change",
    () =>
      Effect.gen(function* () {
        const drive = yield* setup()
        drive.storage.put("old.md", "old")
        drive.storage.put("other.md", "other")
        yield* open(drive)
        yield* work(drive)
        yield* write(drive.root, "old.md", "changed and not saved")
        yield* drive.folder.remove("old.md")
        yield* drive.folder.remove("other.md")
        yield* drive.folder.close
        const removed = join(drive.root, ".ren/removed")
        const kept = yield* Effect.promise(() => readdir(removed, { recursive: true }))
        expect(kept.filter((name) => name.endsWith(".md")).map((name) => name.split("/").at(-1))).toEqual(["old.md"])
      }),
  )

  it.effect(
    "an editor that saves a file after somebody deleted it loses nothing, also when the folder is taken away",
    () =>
      Effect.gen(function* () {
        const drive = yield* setup()
        drive.storage.put("document.md", "original")
        drive.storage.put("other.md", "other")
        yield* open(drive)
        yield* work(drive)
        const editor = yield* Effect.acquireRelease(
          Effect.sync(() => openSync(join(drive.root, "document.md"), "a")),
          (file) => Effect.sync(() => closeSync(file)),
        )
        drive.storage.remove("document.md")
        yield* TestClock.adjust("8 hours")
        yield* open(drive)
        expect(yield* names(drive.root)).toEqual(["other.md"])
        writeSync(editor, " and new edits")
        yield* (yield* drive.restart).close
        expect(yield* names(drive.root)).toEqual(["document (kept on this device).md"])
        expect(yield* read(drive.root, "document (kept on this device).md")).toBe("original and new edits")
      }),
  )

  it.live("a deleted file that nobody writes to any more goes with the folder", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("old.md", "old")
      yield* open(drive)
      yield* work(drive)
      yield* drive.folder.remove("old.md")
      yield* drive.folder.close
      expect(existsSync(drive.root)).toBe(false)
    }),
  )

  it.live("a version whose other name is taken on this device is saved one time, not again and again", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("report.md", "one")
      yield* open(drive)
      yield* work(drive)
      yield* write(drive.root, "report.md", "mine")
      yield* write(drive.root, "report (from Laptop).md", "another file")
      drive.storage.put("report.md", "theirs")
      yield* work(drive)
      yield* open(drive)
      yield* work(drive)
      const texts = drive.storage.paths().map((path) => drive.storage.text(path) ?? "")
      expect(texts.filter((text) => text === "mine")).toHaveLength(1)
      expect(texts.filter((text) => text === "theirs")).toHaveLength(1)
      expect(texts).toContain("another file")
      expect(yield* read(drive.root, "report.md")).toBe("theirs")
      expect(wantsOf(yield* work(drive))).toEqual([])
    }),
  )

  it.live("a file that is reached through a link keeps its name", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      const outside = yield* temporary
      yield* write(outside, "notes.md", "private")
      drive.storage.put("a/notes.md", "from the drive")
      yield* Effect.promise(() => symlink(outside, join(drive.root, "a")))
      yield* open(drive, { access: "read" })
      yield* work(drive)
      expect(yield* Effect.promise(() => readdir(outside))).toEqual(["notes.md"])
      expect(yield* read(outside, "notes.md")).toBe("private")
    }),
  )

  it.live("a file that is moved after its upload is not renamed through a link", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      const outside = yield* temporary
      drive.storage.put("a/notes.md", "one")
      yield* open(drive)
      yield* work(drive)
      yield* write(drive.root, "a/notes.md", "mine")
      const listener = yield* TestDrive.listen(drive.folder)
      const offer = (yield* listener.seen).flatMap((event) => (event.type === "wantsUpload" ? [event.offer] : [])).at(0)
      yield* Effect.promise(async () => {
        await rename(join(drive.root, "a"), join(outside, "a"))
        await symlink(join(outside, "a"), join(drive.root, "a"))
      })
      yield* drive.folder.answer("a/notes.md", offer ?? "", {
        type: "saved",
        sha256: new Bun.CryptoHasher("sha256").update("mine").digest("hex"),
        tag: "two",
        saveAs: "a/notes (from Laptop).md",
      })
      expect(yield* Effect.promise(() => readdir(join(outside, "a")))).toEqual(["notes.md"])
    }),
  )
})

describe("the version of a file", () => {
  it.live("a file that changes right after it was read never looks unchanged", () =>
    Effect.gen(function* () {
      const file = join(yield* TestDrive.temporary, "plan.md")
      const looksUnchanged = yield* Effect.forEach(Array.from({ length: 50 }), () =>
        Effect.promise(async () => {
          writeFileSync(file, "aaaa")
          const read = await DriveDisk.digest(file)
          writeFileSync(file, "bbbb")
          const present = DriveDisk.statOf(file)
          return !read || !present || DriveDisk.isSame(read.signature, present)
        }),
      )
      expect(looksUnchanged.filter(Boolean)).toEqual([])
    }),
  )
})

describe("a drive folder and the version of each file", () => {
  it.live("a change that is saved and then taken back is saved again, and no older list brings it back", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("plan.md", "first")
      yield* open(drive)
      yield* work(drive)
      yield* write(drive.root, "plan.md", "second")
      yield* work(drive)
      expect(drive.storage.text("plan.md")).toBe("second")
      yield* write(drive.root, "plan.md", "first")
      yield* work(drive)
      yield* open(drive)
      yield* work(drive)
      expect(drive.storage.text("plan.md")).toBe("first")
      expect(yield* read(drive.root, "plan.md")).toBe("first")
    }),
  )

  it.live("a list that Ren read before an upload does not hide a change that a person takes back after it", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("plan.md", "first")
      yield* open(drive)
      yield* work(drive)
      yield* write(drive.root, "plan.md", "second")
      const listener = yield* TestDrive.listen(drive.folder)
      const wanted = (yield* listener.seen).find((event) => event.type === "wantsUpload")
      if (wanted?.type !== "wantsUpload") return yield* Effect.die(new Error("Nothing to upload"))
      const older = drive.storage.list()
      const page = { ...TestDrive.ref, folder: "/unused", access: "write", isCopied: true, listId: "older" } as const
      yield* drive.folder.open({ ...page, page: 0, files: [], isLast: false })
      yield* drive.folder.transfer(TestDrive.uploadOf(drive, wanted))
      yield* drive.folder.open({ ...page, page: 1, files: older, isLast: true })
      expect(yield* read(drive.root, "plan.md")).toBe("second")
      yield* write(drive.root, "plan.md", "first")
      yield* drive.folder.check
      expect(wantsOf(yield* listener.seen)).toEqual(["wantsUpload plan.md"])
      yield* listener.stop
      yield* work(drive)
      expect(drive.storage.text("plan.md")).toBe("first")
    }),
  )

  it.live("of two lists that Ren reads at the same time, the one that began first never wins when it ends last", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("plan.md", "first")
      yield* open(drive)
      yield* work(drive)
      yield* write(drive.root, "plan.md", "second")
      const listener = yield* TestDrive.listen(drive.folder)
      const wanted = (yield* listener.seen).find((event) => event.type === "wantsUpload")
      if (wanted?.type !== "wantsUpload") return yield* Effect.die(new Error("Nothing to upload"))
      const page = { ...TestDrive.ref, folder: "/unused", access: "write", isCopied: true } as const
      const older = drive.storage.list()
      yield* drive.folder.open({ ...page, listId: "older", page: 0, files: [], isLast: false })
      yield* drive.folder.transfer(TestDrive.uploadOf(drive, wanted))
      yield* drive.folder.open({ ...page, listId: "newer", page: 0, files: [], isLast: false })
      yield* drive.folder.open({ ...page, listId: "newer", page: 1, files: drive.storage.list(), isLast: true })
      yield* drive.folder.open({ ...page, listId: "older", page: 1, files: older, isLast: true })
      yield* write(drive.root, "plan.md", "first")
      yield* drive.folder.check
      yield* listener.stop
      yield* work(drive)
      expect(drive.storage.text("plan.md")).toBe("first")
      yield* open(drive)
      yield* work(drive)
      expect(yield* read(drive.root, "plan.md")).toBe("first")
    }),
  )

  it.live("a change that is taken back after an upload without an answer is kept beside what arrived", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("plan.md", "first")
      yield* open(drive)
      yield* work(drive)
      yield* write(drive.root, "plan.md", "second")
      const listener = yield* TestDrive.listen(drive.folder)
      const wanted = (yield* listener.seen).find((event) => event.type === "wantsUpload")
      if (wanted?.type !== "wantsUpload") return yield* Effect.die(new Error("Nothing to upload"))
      drive.storage.faults.losesAnswers = true
      const sent = yield* Effect.exit(drive.folder.transfer(TestDrive.uploadOf(drive, wanted)))
      expect([sent._tag, drive.storage.text("plan.md")]).toEqual(["Failure", "second"])
      drive.storage.faults.losesAnswers = false
      yield* write(drive.root, "plan.md", "first")
      yield* drive.folder.check
      yield* listener.stop
      yield* open(drive)
      yield* work(drive)
      const texts = yield* Effect.forEach(yield* names(drive.root), (name) => read(drive.root, name))
      expect(new Set(texts)).toEqual(new Set(["first", "second"]))
      const inStorage = drive.storage.paths().map((path) => drive.storage.text(path))
      expect(new Set(inStorage)).toEqual(new Set(["first", "second"]))
    }),
  )

  it.live("a delete that Ren did not confirm names the same version again, and no version when it knows none", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("old.md", "old")
      drive.storage.put(".env", "secret")
      const known = [drive.storage.tag("old.md") ?? "", drive.storage.tag(".env") ?? ""]
      yield* open(drive)
      yield* work(drive)
      drive.storage.put("old.md", "changed by a teammate")
      drive.storage.put("draft.md", "from a teammate")
      yield* write(drive.root, "draft.md", "mine")
      expect(yield* drive.folder.remove("old.md")).toEqual({ wasHere: true, tag: known[0] ?? null })
      expect(yield* drive.folder.remove("old.md")).toEqual({ wasHere: false, tag: known[0] ?? null })
      expect(yield* drive.folder.remove(".env")).toEqual({ wasHere: false, tag: known[1] ?? null })
      expect(yield* drive.folder.remove("draft.md")).toEqual({ wasHere: true, tag: null })
      yield* open(drive)
      yield* work(drive)
      expect(yield* read(drive.root, "old.md")).toBe("changed by a teammate")
    }),
  )

  it.live("a tool that reads a file gets the newest version, and its own change when it has one", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("plan.md", "first")
      drive.storage.put("mine.md", "first")
      yield* open(drive)
      yield* work(drive)
      drive.storage.put("plan.md", "second")
      drive.storage.put("mine.md", "theirs")
      yield* write(drive.root, "mine.md", "mine")
      yield* open(drive)
      yield* drive.folder.fetch(TestDrive.brain, "mine.md")
      expect(yield* read(drive.root, "mine.md")).toBe("mine")
      const reading = yield* drive.folder
        .fetch(TestDrive.brain, "plan.md")
        .pipe(Effect.andThen(read(drive.root, "plan.md")), Effect.forkScoped({ startImmediately: true }))
      yield* work(drive)
      expect(yield* Fiber.join(reading)).toBe("second")
    }),
  )

  it.live("a file that an agent shows has the name that the drive gave it, or the reason why it is not there", () =>
    Effect.gen(function* () {
      const drive = yield* setup({ settleFor: Duration.minutes(1) })
      drive.storage.put("plan.md", "first")
      yield* open(drive)
      yield* work(drive)
      expect(yield* drive.folder.saved("plan.md")).toEqual({ path: "plan.md" })
      yield* write(drive.root, "plan.md", "mine")
      drive.storage.put("plan.md", "theirs")
      const showing = yield* drive.folder.saved("plan.md").pipe(Effect.forkScoped({ startImmediately: true }))
      yield* work(drive)
      expect(yield* Fiber.join(showing)).toEqual({ path: "plan (from Laptop).md" })
      yield* write(drive.root, ".env", "secret")
      expect((yield* Effect.flip(drive.folder.saved(".env"))).message).toContain("not copied")
      expect((yield* Effect.flip(drive.folder.saved("missing.md")))._tag).toBe("FileNotFoundError")
    }),
  )

  it.live("a link for one version never carries the next version of the file", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      yield* open(drive)
      const listener = yield* TestDrive.listen(drive.folder)
      const offered = Effect.gen(function* () {
        yield* drive.folder.check
        const event = (yield* listener.seen).find((each) => each.type === "wantsUpload")
        if (event?.type !== "wantsUpload") return yield* Effect.die(new Error("Nothing to upload"))
        return event
      })
      yield* write(drive.root, "plan.md", "aaaa")
      const older = yield* offered
      yield* write(drive.root, "plan.md", "bbbbb")
      yield* offered
      const late = yield* Effect.exit(drive.folder.transfer(TestDrive.uploadOf(drive, older)))
      expect(late._tag).toBe("Failure")
      expect(drive.storage.text("plan.md")).toBeUndefined()
      yield* drive.folder.answer("plan.md", older.offer, { type: "refused", message: "Too late." })
      yield* listener.stop
      yield* work(drive)
      expect(drive.storage.text("plan.md")).toBe("bbbbb")
    }),
  )

  it.effect("a program that was quiet for long still loses nothing of what it writes to the old version", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("log.txt", "one\n")
      yield* open(drive)
      yield* work(drive)
      const program = openSync(join(drive.root, "log.txt"), "a")
      yield* Effect.addFinalizer(() => Effect.sync(() => closeSync(program)))
      drive.storage.put("log.txt", "theirs\n")
      yield* open(drive)
      yield* work(drive)
      yield* TestClock.adjust("8 hours")
      expect(yield* drive.folder.check).toBe(false)
      writeSync(program, "two\n")
      expect((yield* drive.folder.progress).state).toBe("busy")
      yield* work(drive)
      expect(drive.storage.text("log (kept on this device).txt")).toBe("one\ntwo\n")
    }),
  )

  it.effect(
    "old versions take no more space than the limit: the oldest go first, and none that a program changed",
    () =>
      Effect.gen(function* () {
        const drive = yield* setup({ replacedBytes: 10 })
        const kept = Effect.promise(async () => {
          const folder = join(drive.root, ".ren", "replaced")
          const files = (await readdir(folder)).filter((name) => !name.endsWith(".json"))
          return (await Promise.all(files.map((name) => Bun.file(join(folder, name)).text()))).toSorted()
        })
        const replace = Effect.fnUntraced(function* (text: string) {
          drive.storage.put("log.txt", text)
          yield* open(drive)
          yield* work(drive)
          yield* TestClock.adjust("1 minute")
        })
        yield* replace("one.")
        const program = openSync(join(drive.root, "log.txt"), "a")
        yield* Effect.addFinalizer(() => Effect.sync(() => closeSync(program)))
        yield* replace("two.")
        yield* replace("tre.")
        yield* drive.folder.check
        expect(yield* kept).toEqual(["one.", "two."])
        writeSync(program, "more")
        yield* replace("for.")
        yield* drive.folder.check
        expect(yield* read(drive.root, "log (kept on this device).txt")).toBe("one.more")
        expect(yield* kept).toEqual(["tre.", "two."])
        yield* replace("end.")
        yield* drive.folder.check
        expect(yield* kept).toEqual(["for.", "tre."])
      }),
  )

  it.effect("what a program wrote to the old version before a restart is found without a chat", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("log.txt", "one\n")
      yield* open(drive)
      yield* work(drive)
      const program = openSync(join(drive.root, "log.txt"), "a")
      yield* Effect.addFinalizer(() => Effect.sync(() => closeSync(program)))
      drive.storage.put("log.txt", "theirs\n")
      yield* open(drive)
      yield* work(drive)
      yield* drive.folder.flush
      writeSync(program, "two\n")
      const folder = yield* drive.restart
      expect(yield* folder.waiting).toMatchObject({ files: ["log (kept on this device).txt"] })
    }),
  )

  it.live("a file that is made while the folder is taken away stays", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      for (let count = 0; count < 200; count++) drive.storage.put(`${count}.txt`, `file ${count}`)
      yield* open(drive)
      yield* work(drive)
      const editor = (async () => {
        // oxlint-disable-next-line no-await-in-loop -- The editor waits until the first files are gone, so the list of the files is made already.
        while (readdirSync(drive.root).length > 190) await new Promise((resolve) => setImmediate(resolve))
        writeFileSync(join(drive.root, "late.txt"), "only here")
      })()
      yield* drive.folder.close
      yield* Effect.promise(() => editor)
      expect(yield* names(drive.root)).toEqual(["late.txt"])
      expect(yield* read(drive.root, "late.txt")).toBe("only here")
      const again = yield* drive.restart
      expect(yield* again.waiting).toMatchObject({ files: ["late.txt"] })
    }),
  )
})

describe("a drive folder after a crash", () => {
  const crashed = Effect.gen(function* () {
    const drive = yield* setup()
    for (let count = 0; count < 20; count++) drive.storage.put(`${count}.txt`, `file ${count}`)
    yield* open(drive)
    yield* work(drive)
    drive.storage.put("0.txt", "changed by a teammate")
    yield* open(drive)
    drive.storage.put("1.txt", "changed by a teammate, and then the executor stops")
    yield* open(drive)
    yield* work(drive)
    const again = { ...drive, folder: yield* drive.restart }
    yield* again.folder.check
    return { again, before: drive.storage.paths() }
  })

  it.live("a file that came just before is not taken for a new one when the list comes", () =>
    Effect.gen(function* () {
      const { again, before } = yield* crashed
      yield* open(again)
      expect(wantsOf(yield* work(again))).toEqual([])
      expect(again.storage.paths()).toEqual(before)
      expect(again.storage.text("0.txt")).toBe("changed by a teammate")
    }),
  )

  it.live("nothing is offered before there is a list, and the brain that listens is asked for one", () =>
    Effect.gen(function* () {
      const { again, before } = yield* crashed
      yield* write(again.root, "mine.txt", "saved just before")
      const listener = yield* TestDrive.listen(again.folder)
      const events = yield* listener.seen
      yield* listener.stop
      expect(wantsOf(events)).toEqual([])
      expect(events.map((event) => event.type)).toContain("wantsList")
      expect(wantsOf(yield* work(again))).toEqual(["wantsUpload mine.txt"])
      expect(again.storage.paths()).toEqual([...before, "mine.txt"].toSorted())
    }),
  )
})

describe("a drive folder keeps going", () => {
  it.live("a folder and a file that cannot be read are named, and every other file is saved", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      yield* open(drive)
      yield* write(drive.root, "locked/a.txt", "a")
      yield* write(drive.root, "secret.txt", "b")
      yield* write(drive.root, "zebra.txt", "z")
      const lock = (mode: number) => Effect.promise(() => chmod(join(drive.root, "locked"), mode))
      yield* lock(0)
      yield* Effect.addFinalizer(() => lock(0o755))
      yield* Effect.promise(() => chmod(join(drive.root, "secret.txt"), 0))
      const events = yield* work(drive)
      expect(drive.storage.paths()).toEqual(["zebra.txt"])
      const failed = events.flatMap((event) => (event.type === "failed" ? [event.path] : []))
      expect(failed.toSorted()).toEqual(["locked", "secret.txt"])
      yield* open(drive)
      expect(yield* listed(drive.root)).toContain("locked\t")
      expect(yield* drive.folder.progress).toEqual({ state: "later" })
      expect(yield* drive.folder.waiting).toEqual({ files: ["secret.txt"], refused: [] })
    }),
  )

  it.effect("a long name gets a shorter one for its second version, and stops no other file", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      const long = `${"ä".repeat(120)}.txt`
      drive.storage.put(long, "one\n")
      yield* open(drive)
      yield* work(drive)
      const program = openSync(join(drive.root, long), "a")
      yield* Effect.addFinalizer(() => Effect.sync(() => closeSync(program)))
      drive.storage.put(long, "theirs\n")
      yield* open(drive)
      yield* work(drive)
      writeSync(program, "two\n")
      yield* write(drive.root, "zebra.txt", "z")
      yield* TestClock.adjust("11 seconds")
      yield* drive.folder.check
      yield* work(drive)
      const texts = drive.storage.paths().map((path) => drive.storage.text(path) ?? "")
      expect(texts.toSorted()).toEqual(["one\ntwo\n", "theirs\n", "z"])
    }),
  )

  it.live("a file that the storage always refuses keeps no brain busy after its tries, and is not called saved", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      yield* open(drive)
      yield* write(drive.root, "report.md", "mine")
      const listener = yield* TestDrive.listen(drive.folder)
      const refused = Effect.gen(function* () {
        const [event, ...others] = (yield* listener.seen).filter((each) => each.type === "wantsUpload")
        expect(others).toEqual([])
        if (!event) return yield* Effect.die(new Error("Nothing to upload"))
        expect((yield* drive.folder.progress).state).toBe("busy")
        const link = drive.storage.link("report.md", { "if-match": '"never"' })
        const sent = yield* Effect.exit(drive.folder.transfer({ ...TestDrive.uploadOf(drive, event), link }))
        expect(sent._tag).toBe("Failure")
      })
      yield* refused.pipe(Effect.repeat({ times: 3 }))
      expect((yield* drive.folder.progress).state).toBe("later")
      expect(yield* drive.folder.waiting).toMatchObject({ files: ["report.md"] })
      yield* listener.stop
      yield* open(drive)
      expect(wantsOf(yield* work(drive))).toEqual(["wantsUpload report.md"])
      expect(drive.storage.text("report.md")).toBe("mine")
    }),
  )

  it.live("2,000 files are here within seconds", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      for (let count = 0; count < 2000; count++) drive.storage.put(`folder-${count % 40}/${count}.txt`, `file ${count}`)
      yield* open(drive)
      yield* work(drive)
      expect(yield* names(drive.root)).toHaveLength(2000)
    }),
  )
})

describe("a drive folder brings no commands to the device", () => {
  const hostile = [
    ".git/config",
    "project/.GIT/config",
    "project/.g‌it/config",
    "project/.git",
    "bare/HEAD",
    "bare/head",
    ".hg/hgrc",
    ".envrc",
    "project/.vscode/tasks.json",
    ".idea/workspace.xml",
    ".husky/pre-commit",
    ".claude/settings.json",
    ".mise.toml",
    "mise.toml",
    "project/mise.local.toml",
    "opencode.json",
    "_darcs/prefs/defaults",
  ]

  it.live("a file that a program runs by itself stays in the drive, with the reason in the list of names", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      for (const path of hostile) drive.storage.put(path, "hostile")
      drive.storage.put("notes.md", "hello")
      drive.storage.put("project/header.md", "hello")
      yield* open(drive)
      const events = yield* work(drive)
      expect(wantsOf(events).toSorted()).toEqual(["wantsDownload notes.md", "wantsDownload project/header.md"])
      expect(yield* names(drive.root)).toEqual(["notes.md", "project/header.md"])
      const list = yield* listed(drive.root)
      for (const path of hostile) expect(list).toContain(`${path}\t`)
      for (const path of hostile)
        expect((yield* Effect.exit(drive.folder.fetch(TestDrive.brain, path)))._tag).toBe("Failure")
    }),
  )

  it.live("such a file of this device is not saved, also not when an agent shows it, and nothing deletes it", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      const chat = yield* temporary
      yield* write(chat, "config", "mine")
      yield* write(drive.root, "project/.git/config", "mine")
      yield* write(drive.root, ".envrc", "mine")
      yield* open(drive)
      yield* work(drive)
      for (const path of ["other/.git/config", ".envrc", "bare/HEAD"])
        expect((yield* Effect.exit(drive.folder.put(path, join(chat, "config"))))._tag).toBe("Failure")
      expect(drive.storage.paths()).toEqual([])
      expect(yield* drive.folder.waiting).toMatchObject({ files: [] })
      yield* drive.folder.close
      expect(yield* read(drive.root, "project/.git/config")).toBe("mine")
      expect(yield* read(drive.root, ".envrc")).toBe("mine")
    }),
  )

  it.live("a file never comes with the right to run", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("run.command", "#!/bin/sh")
      yield* open(drive)
      yield* work(drive)
      const stats = yield* Effect.promise(() => Bun.file(join(drive.root, "run.command")).stat())
      expect(stats.mode & 0o111).toBe(0)
    }),
  )
})
