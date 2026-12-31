import { describe, expect, test } from "bun:test"
import { Brain } from "@ren/schema/brain"
import { Space } from "@ren/schema/space"
import { Duration, Effect, Fiber, Layer, Queue } from "effect"
import { TestClock } from "effect/testing"
import { closeSync, openSync, writeSync } from "node:fs"
import { appendFile, readdir, rename, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DriveDisk } from "../../src/drive/disk.js"
import { DriveFolder } from "../../src/drive/folder.js"
import { TestDrive } from "../lib/drive-folder.js"
import { DriveStorage } from "../lib/drive-storage.js"
import { testEffect } from "../lib/effect.js"

const it = testEffect(Layer.empty)

const { brain, ref, temporary, setup, open, listen, work, write, read, names, wantsOf, downloadOf, uploadOf } =
  TestDrive

describe("a drive folder", () => {
  it.live("copies the drive, small files first, and saves what changes here", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("reports/large.txt", "x".repeat(5000))
      drive.storage.put("notes.md", "hello")
      yield* open(drive)
      const events = yield* work(drive)
      expect(wantsOf(events)).toEqual(["wantsDownload notes.md", "wantsDownload reports/large.txt"])
      expect(yield* read(drive.root, "notes.md")).toBe("hello")

      yield* write(drive.root, "notes.md", "hello from the laptop")
      yield* write(drive.root, "new/report.pdf", "a report")
      yield* work(drive)
      expect(drive.storage.text("notes.md")).toBe("hello from the laptop")
      expect(drive.storage.text("new/report.pdf")).toBe("a report")
      expect(wantsOf(yield* work(drive))).toEqual([])
    }),
  )

  it.live("keeps both versions when a file changed here and in the drive", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("plan.md", "first")
      yield* open(drive)
      yield* work(drive)
      yield* write(drive.root, "plan.md", "mine")
      drive.storage.put("plan.md", "theirs")
      yield* open(drive)
      yield* work(drive)
      expect(drive.storage.text("plan.md")).toBe("theirs")
      expect(drive.storage.text("plan (from Laptop).md")).toBe("mine")
      expect(yield* read(drive.root, "plan.md")).toBe("theirs")
      expect(yield* read(drive.root, "plan (from Laptop).md")).toBe("mine")
      expect(yield* names(drive.root)).toEqual(["plan (from Laptop).md", "plan.md"])
    }),
  )

  it.live("a new version of the drive does not replace a change that comes at the same moment", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("plan.md", "first")
      yield* open(drive)
      yield* work(drive)
      drive.storage.put("plan.md", "theirs")
      yield* open(drive)
      const listener = yield* listen(drive.folder)
      const offered = yield* listener.seen
      expect(wantsOf(offered)).toEqual(["wantsDownload plan.md"])
      yield* write(drive.root, "plan.md", "mine, written while the download runs")
      const [refused] = yield* Effect.forEach(offered, (event) =>
        event.type === "wantsDownload" ? Effect.flip(drive.folder.transfer(downloadOf(drive, event))) : Effect.never,
      )
      expect(refused?.reason).toBe("changed")
      expect(yield* read(drive.root, "plan.md")).toBe("mine, written while the download runs")
      yield* listener.stop
      yield* work(drive)
      expect(drive.storage.text("plan.md")).toBe("theirs")
      expect(drive.storage.text("plan (from Laptop).md")).toBe("mine, written while the download runs")
    }),
  )

  it.effect("a program that still writes to the old version of a file does not lose what it writes", () =>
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
      expect(yield* read(drive.root, "log.txt")).toBe("theirs\n")
      writeSync(program, "two\n")
      yield* TestClock.adjust("11 seconds")
      yield* drive.folder.check
      yield* work(drive)
      expect(drive.storage.text("log.txt")).toBe("theirs\n")
      expect(drive.storage.text("log (kept on this device).txt")).toBe("one\ntwo\n")
    }),
  )

  it.live("a download that breaks leaves no half file, and the old version stays", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("video.mp4", "old version")
      yield* open(drive)
      yield* work(drive)
      drive.storage.put("video.mp4", "a new and longer version")
      drive.storage.put("other.mp4", "another file")
      yield* open(drive)
      drive.storage.faults.cutDownloads = true
      const listener = yield* listen(drive.folder)
      const offered = (yield* listener.seen).filter((event) => event.type === "wantsDownload")
      expect(offered).toHaveLength(2)
      for (const event of offered) {
        const broken = yield* Effect.flip(drive.folder.transfer(downloadOf(drive, event)))
        expect(broken.reason).toBe("failed")
        expect(JSON.stringify(broken)).not.toContain("127.0.0.1")
      }
      expect(yield* read(drive.root, "video.mp4")).toBe("old version")
      expect(yield* read(drive.root, "other.mp4")).toBeUndefined()
      expect(yield* Effect.promise(() => readdir(join(drive.root, ".ren", "incoming")))).toEqual([])
      drive.storage.faults.cutDownloads = false
      yield* listener.stop
      yield* open(drive)
      yield* work(drive)
      expect(yield* read(drive.root, "video.mp4")).toBe("a new and longer version")
    }),
  )

  it.effect("a file that a program still writes waits until it is complete", () =>
    Effect.gen(function* () {
      const drive = yield* setup({ settleFor: Duration.seconds(1) })
      yield* open(drive)
      const listener = yield* listen(drive.folder)
      yield* write(drive.root, "export.csv", "a,b\n")
      yield* drive.folder.check
      yield* TestClock.adjust("2 seconds")
      yield* Effect.promise(() => appendFile(join(drive.root, "export.csv"), "1,2\n"))
      yield* drive.folder.check
      expect(wantsOf(yield* listener.seen)).toEqual([])
      yield* TestClock.adjust("2 seconds")
      yield* drive.folder.check
      expect(wantsOf(yield* listener.seen)).toEqual(["wantsUpload export.csv"])
    }),
  )

  it.live("a file that changes during its upload never arrives half old and half new", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("data.bin", "old")
      yield* open(drive)
      yield* work(drive)
      yield* write(drive.root, "data.bin", "a".repeat(600_000))
      const listener = yield* listen(drive.folder)
      const wanted = (yield* listener.seen).find((event) => event.type === "wantsUpload")
      if (wanted?.type !== "wantsUpload") return yield* Effect.die(new Error("Nothing to upload"))
      yield* write(drive.root, "data.bin", `${"a".repeat(300_000)}${"b".repeat(300_000)}`)
      const refused = yield* Effect.flip(drive.folder.transfer(uploadOf(drive, wanted)))
      expect(refused.reason).toBe("changed")
      expect(drive.storage.text("data.bin")).toBe("old")
      yield* listener.stop
      yield* work(drive)
      expect(drive.storage.text("data.bin")).toBe(`${"a".repeat(300_000)}${"b".repeat(300_000)}`)
    }),
  )

  it.live("files that are missing here are never deleted in the drive, and come back with the next list", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("a.txt", "a")
      drive.storage.put("folder/b.txt", "b")
      yield* open(drive)
      yield* work(drive)
      yield* Effect.promise(() => rm(drive.root, { recursive: true }))
      yield* Effect.exit(drive.folder.check)
      expect(drive.storage.paths()).toEqual(["a.txt", "folder/b.txt"])
      yield* open(drive)
      yield* work(drive)
      expect(yield* names(drive.root)).toEqual(["a.txt", "folder/b.txt"])
    }),
  )

  it.live("an empty list of the drive removes nothing here", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("a.txt", "a")
      yield* open(drive)
      yield* work(drive)
      yield* open(drive, { files: [] })
      expect(yield* names(drive.root)).toEqual(["a.txt"])
    }),
  )

  it.effect(
    "a file that somebody deleted in the drive leaves the folder but not the device, and a changed one stays",
    () =>
      Effect.gen(function* () {
        const drive = yield* setup()
        drive.storage.put("a.txt", "a")
        drive.storage.put("b.txt", "b")
        drive.storage.put("c.txt", "c")
        yield* open(drive)
        yield* work(drive)
        drive.storage.remove("a.txt")
        drive.storage.remove("b.txt")
        yield* write(drive.root, "b.txt", "b, changed here")
        yield* open(drive)
        expect(yield* names(drive.root)).toEqual(["a.txt", "b.txt", "c.txt"])
        yield* TestClock.adjust("11 minutes")
        yield* open(drive)
        yield* work(drive)
        expect(yield* names(drive.root)).toEqual(["b.txt", "c.txt"])
        expect(drive.storage.text("b.txt")).toBe("b, changed here")
        const removed = join(drive.root, ".ren", "removed")
        const [day] = yield* Effect.promise(() => readdir(removed))
        expect(yield* read(join(removed, day ?? ""), "a.txt")).toBe("a")
      }),
  )

  it.live("without its notes the folder knows equal files again and keeps each different one", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("same.txt", "same")
      drive.storage.put("other.txt", "theirs")
      yield* open(drive)
      yield* work(drive)
      yield* write(drive.root, "other.txt", "mine")
      yield* write(drive.root, ".ren/state.json", "{ broken")
      const again = { ...drive, folder: yield* drive.restart }
      yield* open(again)
      expect(wantsOf(yield* work(again))).not.toContain("wantsUpload same.txt")
      expect(drive.storage.paths()).toEqual(["other (from Laptop).txt", "other.txt", "same.txt"])
      expect(drive.storage.text("other.txt")).toBe("theirs")
      expect(drive.storage.text("other (from Laptop).txt")).toBe("mine")
    }),
  )

  it.live("a file that was saved just before the device slept is offered again after a restart", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      yield* open(drive)
      yield* write(drive.root, "report.pdf", "written before the lid closed")
      yield* drive.folder.check
      const again = { ...drive, folder: yield* drive.restart }
      expect(yield* again.folder.waiting).toMatchObject({ files: ["report.pdf"] })
      yield* work(again)
      expect(drive.storage.text("report.pdf")).toBe("written before the lid closed")
      expect(yield* again.folder.waiting).toMatchObject({ files: [] })
    }),
  )

  it.live("an upload that arrived without its answer makes no second file", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      yield* open(drive)
      yield* write(drive.root, "report.pdf", "a report")
      const listener = yield* listen(drive.folder)
      const wanted = (yield* listener.seen).find((event) => event.type === "wantsUpload")
      if (wanted?.type !== "wantsUpload") return yield* Effect.die(new Error("Nothing to upload"))
      drive.storage.put("report.pdf", "a report")
      const tag = drive.storage.tag("report.pdf") ?? ""
      yield* drive.folder.answer("report.pdf", wanted.offer, { type: "saved", sha256: wanted.sha256, tag })
      expect(yield* listener.seen).toContainEqual({ type: "saved", offer: wanted.offer, path: "report.pdf" })
      yield* listener.stop
      expect(wantsOf(yield* work(drive))).toEqual([])
      expect(drive.storage.paths()).toEqual(["report.pdf"])
    }),
  )

  it.live("a link never leads a file out of the folder or a secret into the drive", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      const outside = yield* temporary
      yield* write(outside, "id_rsa", "a private key")
      yield* open(drive)
      yield* Effect.promise(async () => {
        await symlink(join(outside, "id_rsa"), join(drive.root, "key.txt"))
        await symlink(outside, join(drive.root, "linked"))
      })
      yield* work(drive)
      expect(drive.storage.paths()).toEqual([])

      drive.storage.put("linked/note.txt", "from a teammate")
      drive.storage.put("key.txt", "from a teammate")
      yield* open(drive)
      yield* work(drive)
      expect(yield* Effect.promise(() => readdir(outside))).toEqual(["id_rsa"])
      expect(yield* read(outside, "id_rsa")).toBe("a private key")
    }),
  )

  it.live("a file in the drive with a name that the executor uses changes nothing here", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("a.txt", "a")
      yield* open(drive)
      yield* work(drive)
      for (const path of [".ren/state.json", ".REN/removed/x", ".ren-files.txt"]) drive.storage.put(path, "hostile")
      yield* open(drive)
      expect(wantsOf(yield* work(drive))).toEqual([])
      expect((yield* read(drive.root, ".ren-files.txt"))?.split("\n")).toContain("a.txt")
      const again = { ...drive, folder: yield* drive.restart }
      yield* open(again)
      expect(wantsOf(yield* work(again))).toEqual([])
    }),
  )

  it.live("names that differ only in upper and lower case never replace each other", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      const ignoresCase = yield* Effect.promise(() => DriveDisk.isCaseIgnored(drive.root))
      drive.storage.put("Report.txt", "one")
      drive.storage.put("report.txt", "two")
      yield* open(drive)
      const events = yield* work(drive)
      expect(yield* names(drive.root)).toEqual(ignoresCase ? ["Report.txt"] : ["Report.txt", "report.txt"])
      expect(yield* read(drive.root, "Report.txt")).toBe("one")
      expect(events.some((event) => event.type === "failed" && event.path === "report.txt")).toBe(ignoresCase)
      const listed = yield* read(drive.root, ".ren-files.txt")
      expect(listed).toContain("report.txt")
      expect(listed?.includes("only upper and lower case differ")).toBe(ignoresCase)
      yield* write(drive.root, "Report.txt", "one, changed")
      yield* work(drive)
      expect(drive.storage.text("Report.txt")).toBe("one, changed")
      expect(drive.storage.text("report.txt")).toBe("two")
    }),
  )

  it.live("a rename that changes only upper and lower case loses nothing", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("Report.txt", "one")
      yield* open(drive)
      yield* work(drive)
      yield* Effect.promise(() => rename(join(drive.root, "Report.txt"), join(drive.root, "report.txt")))
      yield* work(drive)
      yield* open(drive)
      yield* work(drive)
      expect(yield* read(drive.root, "report.txt")).toBe("one")
      expect(drive.storage.text("Report.txt")).toBe("one")
      yield* write(drive.root, "report.txt", "two")
      yield* work(drive)
      expect(drive.storage.paths().map((path) => drive.storage.text(path))).toContain("two")
    }),
  )

  it.live(
    "a drive that is only for reading gets nothing, and a file that changed here is kept beside the new version",
    () =>
      Effect.gen(function* () {
        const drive = yield* setup()
        drive.storage.put("policy.md", "first")
        yield* open(drive, { access: "read" })
        yield* work(drive)
        yield* write(drive.root, "policy.md", "changed here")
        expect(wantsOf(yield* work(drive))).toEqual([])
        expect(yield* drive.folder.waiting).toMatchObject({ files: [] })
        drive.storage.put("policy.md", "second")
        yield* open(drive, { access: "read" })
        yield* work(drive)
        expect(yield* read(drive.root, "policy.md")).toBe("second")
        expect(yield* read(drive.root, "policy (kept on this device).md")).toBe("changed here")
        expect(drive.storage.paths()).toEqual(["policy.md"])
      }),
  )

  it.live("a large drive copies nothing by itself, and a file that a tool reads goes first", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("a.txt", "a")
      drive.storage.put("b.txt", "b")
      yield* open(drive, { isCopied: false })
      const listener = yield* listen(drive.folder)
      expect(wantsOf(yield* listener.seen)).toEqual([])
      const fetching = yield* drive.folder.fetch(brain, "b.txt").pipe(Effect.forkScoped({ startImmediately: true }))
      const event = yield* Queue.take(listener.events)
      expect(event).toMatchObject({ type: "wantsDownload", path: "b.txt", isWaitedFor: true })
      if (event.type === "wantsDownload") yield* drive.folder.transfer(downloadOf(drive, event))
      yield* Fiber.join(fetching)
      expect(yield* names(drive.root)).toEqual(["b.txt"])
      expect((yield* Effect.flip(drive.folder.fetch(brain, "c.txt")))._tag).toBe("FileNotFoundError")
    }),
  )

  it.live("when the brain that listens goes away, another one gets its files", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      for (const name of ["a", "b", "c", "d", "e", "f"]) drive.storage.put(`${name}.txt`, name)
      yield* open(drive)
      const other = yield* listen(drive.folder, Brain.ID.create())
      const offered = wantsOf(yield* other.seen)
      expect(offered).toHaveLength(4)
      const newest = yield* listen(drive.folder)
      yield* other.stop
      expect(wantsOf(yield* newest.seen)).toEqual(offered)
    }),
  )

  it.live("a file that Ren refuses is named with its reason and does not stop the others", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      yield* open(drive)
      const listener = yield* listen(drive.folder)
      yield* write(drive.root, "big.zip", "too much")
      yield* drive.folder.check
      const offered = yield* listener.seen
      expect(wantsOf(offered)).toEqual(["wantsUpload big.zip"])
      const offer = offered.flatMap((event) => (event.type === "wantsUpload" ? [event.offer] : [])).at(0) ?? ""
      yield* drive.folder.answer("big.zip", offer, { type: "refused", message: "The drive is full." })
      expect(yield* listener.seen).toEqual([{ type: "failed", path: "big.zip", message: "The drive is full." }])
      expect(yield* read(drive.root, "big.zip")).toBe("too much")
      expect(yield* drive.folder.waiting).toEqual({ files: [], refused: ["big.zip"] })
    }),
  )

  it.live("a file that an agent shows is saved, and the next version of it takes its place", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      const work1 = yield* temporary
      yield* open(drive)
      yield* write(work1, "chart.html", "first")
      yield* drive.folder.put("chats/one/chart.html", join(work1, "chart.html"))
      yield* write(work1, "chart.html", "second")
      yield* drive.folder.put("chats/one/chart.html", join(work1, "chart.html"))
      yield* work(drive)
      expect(drive.storage.text("chats/one/chart.html")).toBe("second")
      expect(yield* names(drive.root)).toEqual(["chats/one/chart.html"])
      expect((yield* Effect.flip(drive.folder.put("x.txt", join(work1, "missing"))))._tag).toBe("FileNotFoundError")
    }),
  )

  it.live("a file that is deleted in the drive leaves the folder, and its unsaved change is kept for a while", () =>
    Effect.gen(function* () {
      const it = yield* setup()
      it.storage.put("old.md", "old")
      it.storage.put("kept.md", "kept")
      yield* open(it)
      yield* work(it)
      yield* write(it.root, "old.md", "changed and not saved")
      expect(yield* it.folder.remove("old.md")).toMatchObject({ wasHere: true })
      it.storage.remove("old.md")
      expect(wantsOf(yield* work(it))).toEqual([])
      expect(it.storage.paths()).toEqual(["kept.md"])
      expect(yield* names(it.root)).toEqual(["kept.md"])
      const removed = join(it.root, ".ren/removed")
      const at = (yield* Effect.promise(() => readdir(removed))).at(0) ?? ""
      expect(yield* read(removed, `${at}/old.md`)).toBe("changed and not saved")
    }),
  )

  it.live("a delete never follows a link out of the folder", () =>
    Effect.gen(function* () {
      const it = yield* setup()
      const outside = yield* temporary
      yield* write(outside, "private.txt", "private")
      yield* open(it)
      yield* Effect.promise(() => symlink(outside, join(it.root, "a")))
      expect((yield* Effect.exit(it.folder.remove("a/private.txt")))._tag).toBe("Failure")
      expect(yield* read(outside, "private.txt")).toBe("private")
    }),
  )

  it.live("closing a folder takes the copy away and keeps each file that the drive does not have", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      drive.storage.put("saved.txt", "saved")
      drive.storage.put("changed.txt", "old")
      yield* open(drive)
      yield* work(drive)
      yield* write(drive.root, "changed.txt", "new")
      yield* write(drive.root, "only-here.txt", "only here")
      yield* drive.folder.close
      expect(yield* names(drive.root)).toEqual(["changed.txt", "only-here.txt"])
      expect(yield* read(drive.root, "changed.txt")).toBe("new")
      expect(drive.storage.paths()).toEqual(["changed.txt", "saved.txt"])
    }),
  )

  it.live("a folder never takes the drive of another space", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      yield* open(drive)
      const other = { spaceId: Space.ID.create(), kind: "space" } as const
      const refused = yield* Effect.flip(DriveFolder.make(drive.root, other, { settleFor: Duration.zero }))
      expect(refused.message).toContain("another space")
    }),
  )
})

const small = join(tmpdir(), `ren-small-disk-${process.pid}`)

const canMount =
  process.platform === "linux" &&
  Bun.spawnSync(["sudo", "-n", "true"], { stderr: "ignore" }).exitCode === 0 &&
  Bun.spawnSync(["sh", "-c", `mkdir -p ${small} && sudo -n mount -t tmpfs -o size=256k,mode=0777 tmpfs ${small}`])
    .exitCode === 0

test.skipIf(!canMount)("a full disk keeps the old version of a file and says why", () =>
  Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => Bun.spawnSync(["sudo", "-n", "umount", small])))
    const storage = yield* DriveStorage.make
    const folder = yield* DriveFolder.make(join(small, "drive"), ref, { settleFor: Duration.zero })
    const drive = { folder, storage }
    storage.put("film.mov", "old")
    yield* open(drive)
    yield* work(drive)
    storage.put("film.mov", "x".repeat(1024 * 1024))
    yield* open(drive)
    const listener = yield* listen(folder)
    const [full] = yield* Effect.forEach(yield* listener.seen, (event) =>
      event.type === "wantsDownload" ? Effect.flip(folder.transfer(downloadOf(drive, event))) : Effect.never,
    )
    expect(full?.reason).toBe("noSpace")
    expect(yield* read(join(small, "drive"), "film.mov")).toBe("old")
    yield* write(join(small, "drive"), "note.txt", "still works")
    yield* folder.check
    expect(yield* folder.waiting).toMatchObject({ files: ["note.txt"] })
  }).pipe(Effect.scoped, Effect.runPromise),
)
