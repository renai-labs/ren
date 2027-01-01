import { expect, setDefaultTimeout } from "bun:test"
import { SessionFiles } from "@ren/schema/session-files"
import { Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { existsSync } from "node:fs"
import { chmod, mkdir, readdir, truncate } from "node:fs/promises"
import { join } from "node:path"
import { testEffect } from "../lib/effect.js"
import { Chat } from "./chat.js"

const it = testEffect(Layer.empty)

// oxlint-disable-next-line ren/no-comments -- A program that writes one letter over the whole file, then another one, without an end. It writes already when this returns.
const writing = Effect.fnUntraced(function* (file: string, size: number) {
  const first = yield* Effect.promise(() => Bun.file(file).slice(0, 1).text())
  const writer = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.spawn([
        process.execPath,
        "-e",
        `const { openSync, writeSync } = require("node:fs")
        const file = openSync(process.argv[1], "r+")
        for (let at = 0; ; at++) writeSync(file, Buffer.alloc(${size}, at % 2 ? "c" : "b"), 0, ${size}, 0)`,
        file,
      ]),
    ),
    (child) =>
      Effect.promise(() => {
        child.kill()
        return child.exited
      }),
  )
  yield* Effect.promise(async () => {
    // ast-grep-ignore: no-test-sleep -- the writer is another process that never stops, and only its file shows that it began
    while ((await Bun.file(file).slice(0, 1).text()) === first) await Bun.sleep(1)
  })
  return writer
})

setDefaultTimeout(30_000)

it.live("more than the limit is refused before anything is sent", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await Chat.put(join(chat.chat, "video.mp4"), "")
      await truncate(join(chat.chat, "video.mp4"), 500_000_001)
    })
    expect(yield* chat.hand.pack(chat.pack).pipe(Effect.flip)).toMatchObject({
      reason: "tooLarge",
      sizeBytes: 500_000_001,
    })
    expect(chat.storage.requests).toEqual([])
    expect(yield* Effect.promise(() => readdir(join(chat.root, "old")))).toEqual(["ses_1"])
  }),
)

it.live("the same fingerprint sends nothing, and an edit gives another one", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await Chat.put(join(chat.chat, "app/b.txt"), "two\n")
    })
    const first = yield* chat.hand.pack(chat.pack)
    const again = yield* chat.hand.pack({ ...chat.pack, unless: first.fingerprint })
    expect([again.isSent, again.fingerprint]).toEqual([false, first.fingerprint])
    yield* Effect.promise(() => Chat.put(join(chat.chat, "app/b.txt"), "2wo\n"))
    expect((yield* chat.hand.pack({ ...chat.pack, unless: first.fingerprint })).isSent).toBe(true)
    expect(chat.storage.requests).toEqual(["PUT /pack.tar.gz", "PUT /pack.tar.gz"])
  }),
)

it.live("a pack of files that did not change reads no commit and copies no file again", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const log = join(chat.root, "calls")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await Chat.put(join(chat.chat, "app/b.txt"), "two\n")
      await Chat.put(log, "")
      await Chat.put(
        join(chat.root, "bin/git"),
        `#!/bin/sh\necho "$@" >> '${log}'\nexec '${Bun.which("git") ?? "git"}' "$@"\n`,
      )
      await chmod(join(chat.root, "bin/git"), 0o755)
    })
    const hand = chat.handWith({ PATH: `${chat.root}/bin:${process.env.PATH ?? ""}` })
    const bundles = Effect.promise(async () => (await Bun.file(log).text()).match(/bundle create/gu)?.length ?? 0)
    const first = yield* hand.pack(chat.pack)
    expect(yield* bundles).toBe(1)
    yield* hand.pack({ ...chat.pack, unless: first.fingerprint })
    expect(yield* bundles).toBe(1)
  }),
)

it.live("a link that expired and a storage that is gone are typed errors without the signature", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(() => Chat.put(join(chat.chat, "a.txt"), "one\n"))
    chat.storage.answer.with = () => new Response(`${chat.secret} expired`, { status: 403 })
    const expired = yield* chat.hand.pack(chat.pack).pipe(Effect.flip)
    expect(expired.reason).toBe("linkExpired")
    yield* Effect.promise(() => chat.storage.server.stop(true))
    const gone = yield* chat.hand.pack(chat.pack).pipe(Effect.flip)
    expect([gone.reason, gone.isStorageAway, expired.isStorageAway]).toEqual(["failed", true, undefined])
    expect(`${JSON.stringify([expired, gone])} ${expired.message} ${gone.message}`).not.toContain(chat.secret)
  }),
)

it.effect("an upload that does not end stops at the limit of the caller", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(() => Chat.put(join(chat.chat, "a.txt"), "one\n"))
    const arrived = Promise.withResolvers<void>()
    chat.storage.answer.with = () => {
      arrived.resolve()
      return new Promise<Response>(() => undefined)
    }
    const packing = yield* Effect.forkChild(Effect.flip(chat.hand.pack({ ...chat.pack, withinMs: 60_000 })))
    yield* Effect.promise(() => arrived.promise)
    yield* TestClock.adjust("60 seconds")
    expect(yield* Fiber.join(packing)).toMatchObject({ reason: "tooSlow", message: "It took longer than 1m" })
    expect(yield* Effect.promise(() => readdir(join(chat.root, "old")))).toEqual(["ses_1"])
  }),
)

it.live("no hook and no fsmonitor of the repository or of the user's git runs", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const ran = join(chat.root, "ran")
    const script = join(chat.root, "home/hooks/post-index-change")
    yield* Effect.promise(async () => {
      const app = await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "commit", "--quiet", "--allow-empty", "--message", "not pushed")
      await Chat.put(script, `#!/bin/sh\ntouch '${ran}'\n`)
      await chmod(script, 0o755)
      await mkdir(join(app, ".git/hooks"), { recursive: true })
      await Promise.all(
        ["post-index-change", "reference-transaction", "post-checkout"].map((name) =>
          Bun.write(join(app, ".git/hooks", name), Bun.file(script)).then(() =>
            chmod(join(app, ".git/hooks", name), 0o755),
          ),
        ),
      )
      await Chat.put(join(app, "a.txt"), "edited\n")
      await chat.git(app, "config", "core.fsmonitor", script)
      await Chat.put(
        join(chat.root, "home/.gitconfig"),
        `[core]\n\thooksPath = ${chat.root}/home/hooks\n\tfsmonitor = ${script}\n[init]\n\ttemplateDir = ${app}/.git\n`,
      )
    })
    yield* chat.move()
    expect(existsSync(ran)).toBe(false)
  }),
)

it.live("older folders of the chat beside its own one stay, and the pack names them", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const older = `${chat.chat}.before-2026-12-30T07-08-59-239Z`
    yield* Effect.promise(async () => {
      await Chat.put(join(chat.chat, "a.txt"), "now")
      await Chat.put(join(older, "a.txt"), "before")
      await Chat.put(join(`${chat.chat}.before-lunch`, "a.txt"), "of a person")
      await Chat.put(join(`${chat.chat}2.before-2026-12-30T07-08-59-239Z`, "a.txt"), "of another chat")
    })
    expect((yield* chat.hand.inspect({ folder: chat.chat })).olderFolders).toEqual([older])
    expect((yield* chat.hand.pack(chat.pack)).olderFolders).toEqual([older])
    expect(yield* Effect.promise(() => Chat.contents(older))).toEqual({ "a.txt": "before" })
  }),
)

const packWhile = Effect.fnUntraced(function* (chat: Effect.Success<typeof Chat.make>, script: string) {
  yield* Effect.promise(async () => {
    await Chat.put(
      join(chat.root, "bin/git"),
      `#!/bin/sh\ncase "$*" in *'bundle create'*)\ncd '${chat.chat}'\n${script}\ncd - >/dev/null;; esac\nexec '${Bun.which("git") ?? "git"}' "$@"\n`,
    )
    await chmod(join(chat.root, "bin/git"), 0o755)
  })
  const moveId = SessionFiles.MoveID.create()
  const packed = yield* chat.handWith({ PATH: `${chat.root}/bin:${process.env.PATH ?? ""}` }).pack(chat.pack)
  const input = { folder: chat.arrived, moveId, repositories: packed.repositories, variables: chat.variables }
  yield* chat.hand.prepare(input)
  yield* chat.hand.unpack({ folder: chat.arrived, moveId, link: chat.storage.link, withinMs: 60_000 })
  return { packed, contents: yield* Effect.promise(() => Chat.contents(chat.arrived)) }
})

it.live("a file that gets a new name while the folder is packed arrives, in a repository and outside one", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n", "plan.md": "the plan\n" })
      await Chat.put(join(chat.chat, "app/draft.md"), "a draft\n")
      await Chat.put(join(chat.chat, "notes.md"), "notes\n")
    })
    const made = yield* packWhile(
      chat,
      "[ -e notes.md ] && mv notes.md final.md && mv app/plan.md app/kept.md && mv app/draft.md app/last.md",
    )
    expect(made.contents).toEqual({
      "app/a.txt": "one\n",
      "app/kept.md": "the plan\n",
      "app/last.md": "a draft\n",
      "final.md": "notes\n",
    })
    expect(made.packed.onlyHere).toEqual([])
  }),
)

it.live("files that come and go while the folder is packed do not stop the pack", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await Chat.put(join(chat.chat, "tmp/0"), "of a build\n")
      await Chat.put(join(chat.chat, "notes.md"), "notes\n")
    })
    const made = yield* packWhile(chat, "rm tmp/*; echo of a build > tmp/$$")
    expect(made.contents["notes.md"]).toBe("notes\n")
    expect(made.packed.onlyHere).toEqual([])
  }),
)

it.live("a file that a program writes all the time is packed with its size, and the pack names it", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const size = 4_000_000
    const table = join(chat.chat, "table.db")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await Chat.put(table, "a".repeat(size))
    })
    const writer = yield* writing(table, size)
    const packed = yield* chat.hand.pack(chat.pack)
    expect(writer.exitCode).toBe(null)
    expect(packed.isSent).toBe(true)
    const named = ["table.db, which changed while it was copied"]
    expect([packed.onlyHere, packed.leftBehind]).toEqual([named, named])
  }),
)

it.live(
  "a file that never stands still does not replace the whole version of it in the last copy, and the new copy says so",
  () =>
    Effect.gen(function* () {
      const chat = yield* Chat.make
      const size = 4_000_000
      const [table, journal] = [join(chat.chat, "app.db"), join(chat.chat, "app.db-wal")]
      const inRepository = join(chat.chat, "app/data.db")
      const whole = { "app.db": "w".repeat(size), "app.db-wal": "wal of w", "app/data.db": "v".repeat(size) }
      yield* Effect.promise(async () => {
        await chat.clone("app", { "a.txt": "one\n" })
        await Promise.all(Object.entries(whole).map(([path, text]) => Chat.put(join(chat.chat, path), text)))
        await Chat.put(join(chat.chat, "notes.md"), "one")
      })
      const last = yield* chat.hand.pack(chat.pack)
      expect(last.leftBehind).toEqual([])
      yield* writing(table, size)
      yield* writing(inRepository, size)
      yield* Effect.promise(async () => {
        await Chat.put(journal, "wal of now")
        await Chat.put(join(chat.chat, "notes.md"), "two")
      })
      const { url } = chat.storage.link
      const next = { ...chat.pack, unless: last.fingerprint, link: { url: url.replace("/pack", "/next") } }
      expect(yield* Effect.flip(chat.hand.pack(next))).toMatchObject({
        reason: "failed",
        message: expect.stringContaining("so the last copy stays"),
      })
      expect(chat.storage.objects.has("/next.tar.gz")).toBe(false)
      const packed = yield* chat.hand.pack({ ...next, last: chat.storage.link })
      const names = ["app.db", "app.db-wal", "app/data.db"]
      const sorted = (entries: ReadonlyArray<string>) => entries.toSorted()
      const expected = names.map((name) =>
        expect.stringMatching(
          new RegExp(
            `^the newest version of ${name}, which changed while it was copied. The copy has the one of 2`,
            "u",
          ),
        ),
      )
      expect(sorted(packed.onlyHere ?? [])).toEqual(expected)
      const third = { ...next, unless: packed.fingerprint, link: { url: url.replace("/pack", "/third") } }
      const again = yield* chat.hand.pack({ ...third, last: next.link })
      expect(sorted(again.leftBehind)).toEqual(sorted(packed.leftBehind))
      const moveId = SessionFiles.MoveID.create()
      yield* chat.hand.prepare({
        folder: chat.arrived,
        moveId,
        repositories: again.repositories,
        variables: chat.variables,
      })
      const arriving = { folder: chat.arrived, moveId, link: third.link, withinMs: 300_000 }
      yield* chat.hand.unpack({ ...arriving, staysAside: true })
      const unpacked = yield* chat.hand.unpack(arriving)
      expect(sorted(unpacked.leftBehind)).toEqual(sorted(packed.leftBehind))
      const contents = yield* Effect.promise(() => Chat.contents(chat.arrived))
      expect(contents["notes.md"]).toBe("two")
      for (const [path, text] of Object.entries(whole)) expect(contents[path] === text).toBe(true)
    }),
)

it.live(
  "a file that never stands still is found in the last copy, also when its folder became a repository since",
  () =>
    Effect.gen(function* () {
      const chat = yield* Chat.make
      const size = 4_000_000
      const files = ["app.db", "tool/data.db"]
      yield* Effect.promise(() => Promise.all(files.map((path) => Chat.put(join(chat.chat, path), "w".repeat(size)))))
      const last = yield* chat.hand.pack(chat.pack)
      yield* Effect.promise(async () => {
        await chat.git(join(chat.chat, "tool"), "init", "--quiet")
        await chat.git(chat.chat, "init", "--quiet")
      })
      yield* Effect.forEach(files, (path) => writing(join(chat.chat, path), size))
      const link = { url: chat.storage.link.url.replace("/pack", "/next") }
      const packed = yield* chat.hand.pack({ ...chat.pack, unless: last.fingerprint, link, last: chat.storage.link })
      expect(packed.repositories.map((repository) => repository.path).toSorted()).toEqual([".", "tool"])
      expect(packed.leftBehind.toSorted()).toEqual(
        files.map((path) =>
          expect.stringMatching(new RegExp(`^the newest version of ${path}, .* has the one of 2`, "u")),
        ),
      )
      const moveId = SessionFiles.MoveID.create()
      const arriving = { folder: chat.arrived, moveId }
      yield* chat.hand.prepare({ ...arriving, repositories: packed.repositories, variables: chat.variables })
      yield* chat.hand.unpack({ ...arriving, link, withinMs: 300_000 })
      const contents = yield* Effect.promise(() => Chat.contents(chat.arrived))
      for (const path of files) expect(contents[path] === "w".repeat(size)).toBe(true)
    }),
)

it.live("a program that ended its work in a file while the folder was packed leaves one version of it", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await Chat.put(join(chat.chat, "table.db"), "aaaa")
      await Chat.put(join(chat.chat, "log.txt"), "1")
    })
    const made = yield* packWhile(chat, "[ -e done ] || { printf bbbb > table.db; printf 123 > log.txt; touch done; }")
    expect(made.contents).toMatchObject({ "table.db": "bbbb", "log.txt": "123" })
    expect(made.packed.onlyHere).toEqual([])
  }),
)
