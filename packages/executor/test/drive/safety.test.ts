import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { closeSync, openSync, writeFileSync, writeSync } from "node:fs"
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
      expect(yield* drive.folder.waiting).toEqual([joined])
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
      yield* drive.folder.check
      yield* Effect.promise(async () => {
        await rename(join(drive.root, "a"), join(outside, "a"))
        await symlink(join(outside, "a"), join(drive.root, "a"))
      })
      yield* drive.folder.answer("a/notes.md", {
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

  it.live("a file that the storage always refuses does not keep a brain busy after its tries", () =>
    Effect.gen(function* () {
      const drive = yield* setup()
      yield* open(drive)
      yield* write(drive.root, "report.md", "mine")
      const listener = yield* TestDrive.listen(drive.folder)
      const refused = Effect.gen(function* () {
        expect(wantsOf(yield* listener.seen)).toEqual(["wantsUpload report.md"])
        expect(yield* drive.folder.isSaved).toBe(false)
        const link = drive.storage.link("report.md", { "if-match": '"never"' })
        const sent = yield* Effect.exit(drive.folder.transfer({ path: "report.md", direction: "upload", link }))
        expect(sent._tag).toBe("Failure")
      })
      yield* refused.pipe(Effect.repeat({ times: 3 }))
      expect(yield* drive.folder.isSaved).toBe(true)
      expect(yield* drive.folder.waiting).toEqual(["report.md"])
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
      expect(yield* drive.folder.waiting).toEqual([])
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
