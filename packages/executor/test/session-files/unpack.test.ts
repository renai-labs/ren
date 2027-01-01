import { expect, setDefaultTimeout } from "bun:test"
import { SessionFiles } from "@ren/schema/session-files"
import { Effect, Layer, Stream } from "effect"
import { Tar } from "effect/encoding"
import { existsSync } from "node:fs"
import { mkdir, readdir, rename, rm, symlink } from "node:fs/promises"
import { join } from "node:path"
import { testEffect } from "../lib/effect.js"
import { Chat } from "./chat.js"

const it = testEffect(Layer.empty)

setDefaultTimeout(30_000)

const archiveOf = (
  entries: ReadonlyArray<Tar.Entry>,
  format = SessionFiles.packFormat,
  repositories: ReadonlyArray<SessionFiles.Repository> = [],
  emptyFolders: ReadonlyArray<string> = [],
) =>
  Stream.fromIterable([
    Tar.file("manifest.json", JSON.stringify({ format, repositories, emptyFolders })),
    ...entries,
  ]).pipe(
    Stream.pipeThroughChannel(Tar.encode()),
    Stream.runCollect,
    Effect.map((chunks) => Bun.gzipSync(Buffer.concat(chunks))),
  )

const unpackOf = (chat: Effect.Success<typeof Chat.make>, moveId = SessionFiles.MoveID.create()) => ({
  folder: chat.arrived,
  moveId,
  link: chat.storage.link,
  withinMs: 300_000,
})

const rewrite = Effect.fnUntraced(function* (
  chat: Effect.Success<typeof Chat.make>,
  name: string,
  content: string | Uint8Array,
) {
  const packed = Bun.gunzipSync(chat.storage.objects.get("/pack.tar.gz") ?? new Uint8Array())
  const chunks = yield* Stream.make(packed).pipe(
    Stream.pipeThroughChannel(Tar.decode()),
    Stream.map((entry) => (entry.header.path.endsWith(name) ? Tar.file(entry.header.path, content) : entry)),
    Stream.pipeThroughChannel(Tar.encode<Tar.TarError, unknown, Tar.Entry<Tar.TarError>>()),
    Stream.runCollect,
  )
  chat.storage.objects.set("/pack.tar.gz", Bun.gzipSync(Buffer.concat(chunks)))
})

const twoNames = async (chat: Effect.Success<typeof Chat.make>, directory: string) => {
  await chat.git(directory, "init", "--quiet")
  await Chat.put(join(directory, "Readme.md"), "same\n")
  await Chat.put(join(directory, "README.md"), "same\n")
  const file = (await chat.git(directory, "hash-object", "-w", "Readme.md")).trim()
  await chat.git(directory, "update-index", "--add", "--cacheinfo", `100644,${file},Readme.md`)
  await chat.git(directory, "update-index", "--add", "--cacheinfo", `100644,${file},README.md`)
  await chat.git(directory, "commit", "--quiet", "--message", "two names")
}

it.live("an archive that would write outside the folder, or into .git, is refused and writes nothing there", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const outside = join(chat.root, "outside")
    yield* Effect.promise(() => mkdir(outside))
    const reasonFor = Effect.fnUntraced(function* (...entries: ReadonlyArray<Tar.Entry>) {
      chat.storage.objects.set("/pack.tar.gz", yield* archiveOf(entries))
      return yield* chat.hand.unpack(unpackOf(chat)).pipe(
        Effect.flip,
        Effect.map((error) => error.message),
      )
    })
    expect([
      yield* reasonFor(Tar.file(join(outside, "a"), "x")),
      yield* reasonFor(Tar.file("files/../../../outside/a", "x")),
      yield* reasonFor(Tar.symlink("files/out", outside)),
      yield* reasonFor(Tar.symlink("files/out", "../../../outside")),
      yield* reasonFor(Tar.symlink("files/here", "."), Tar.file("files/here/a", "x")),
      yield* reasonFor(Tar.hardlink("files/hard", "manifest.json")),
      yield* reasonFor(Tar.file("files/app/.git/hooks/post-checkout", "x")),
    ]).toEqual([
      `"${outside}/a" was refused: it is not a path in the folder`,
      '"files/../../../outside/a" was refused: it is not a path in the folder',
      '"files/out" was refused: it is a link that points out of the folder',
      '"files/out" was refused: it is a link that points out of the folder',
      '"files/here/a" was refused: a folder above it is a link or a file',
      '"files/hard" was refused: it is no file and no link',
      '"files/app/.git/hooks/post-checkout" was refused: it is not a path in the folder',
    ])
    expect(yield* Effect.promise(() => readdir(outside))).toEqual([])
    expect(existsSync(chat.arrived)).toBe(false)
  }),
)

it.live("a changed file does not go through a link that a commit has", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const outside = join(chat.root, "outside")
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await mkdir(outside)
      await chat.git(app, "init", "--quiet")
      await symlink(outside, join(app, "out"))
      await chat.git(app, "add", "--all")
      await chat.git(app, "commit", "--quiet", "--message", "a link")
    })
    yield* chat.hand.pack(chat.pack)
    const changes = yield* Stream.make(Tar.file("out/a", "x")).pipe(
      Stream.pipeThroughChannel(Tar.encode()),
      Stream.runCollect,
    )
    yield* rewrite(chat, "changes.tar", Buffer.concat(changes))
    expect((yield* chat.hand.unpack(unpackOf(chat)).pipe(Effect.flip)).message).toBe(
      '"out/a" was refused: a folder above it is a link or a file',
    )
    expect(yield* Effect.promise(() => readdir(outside))).toEqual([])
  }),
)

it.live("an older folder of the chat gets a new name, and each later call gives the same answer", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await Chat.put(join(chat.chat, "app/a.txt"), "edited\n")
      await Chat.put(join(chat.arrived, "a.txt"), "old\n")
      await Chat.put(join(chat.arrived, ".env"), "KEY=old\n")
    })
    const packed = yield* chat.hand.pack(chat.pack)
    const input = unpackOf(chat)
    const prepare = chat.hand.prepare({ ...input, repositories: packed.repositories, variables: chat.variables })
    const unpack = chat.hand.unpack(input)
    yield* prepare
    const [first, second] = yield* Effect.all([unpack, unpack], { concurrency: "unbounded" })
    const older = first.renamedFolder ?? ""
    expect(older).toMatch(/ses_1\.before-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/u)
    expect(second).toEqual(first)
    expect(yield* Effect.promise(() => Chat.contents(older))).toEqual({ ".env": "KEY=old\n", "a.txt": "old\n" })

    yield* Effect.promise(() => rename(chat.arrived, `${chat.arrived}.incoming-${input.moveId}`))
    yield* prepare
    expect(yield* unpack).toEqual(first)
    yield* prepare
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({ "app/a.txt": "edited\n" })
    expect((yield* Effect.promise(() => readdir(join(chat.root, "new")))).length).toBe(2)
    expect(chat.storage.requests).toEqual(["PUT /pack.tar.gz", "GET /pack.tar.gz"])
  }),
)

it.live("a move after one that Ren did not end still says where the person's own folder is", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await Chat.put(join(chat.chat, "work.txt"), "work")
      await Chat.put(join(chat.arrived, "own.txt"), "of the person")
    })
    const first = yield* chat.move()
    const second = yield* chat.move()
    const own = first.unpacked.renamedFolder ?? ""
    expect(second.unpacked.olderFolders).toEqual([own, second.unpacked.renamedFolder ?? ""])
    expect(yield* Effect.promise(() => Chat.contents(own))).toEqual({ "own.txt": "of the person" })
    yield* Effect.promise(() => rm(own, { recursive: true }))
    const third = yield* chat.move()
    expect(third.unpacked.olderFolders).toEqual([
      second.unpacked.renamedFolder ?? "",
      third.unpacked.renamedFolder ?? "",
    ])
  }),
)

it.live("a chat's folder that is gone is not an empty one", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    expect(yield* chat.hand.inspect({ folder: chat.chat })).toMatchObject({ isMissing: true })
    expect(yield* chat.hand.pack({ ...chat.pack, mustExist: true }).pipe(Effect.flip)).toMatchObject({
      reason: "noFolder",
    })
    expect(chat.storage.requests).toEqual([])
    yield* Effect.promise(() => mkdir(chat.chat, { recursive: true }))
    expect(yield* chat.hand.inspect({ folder: chat.chat })).not.toHaveProperty("isMissing")
  }),
)

it.live("a repository that came from another address of its remote tells that address again", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      const directory = await chat.clone("app", { "a.txt": "one" })
      await chat.git(directory, "remote", "set-url", "origin", "git@git.test:app.git")
    })
    const moveId = SessionFiles.MoveID.create()
    const repositories = (yield* chat.hand.inspect({ folder: chat.chat })).repositories
    expect(repositories).toMatchObject([{ url: "git@git.test:app.git" }])
    yield* chat.hand.prepare({
      folder: chat.arrived,
      moveId,
      repositories: repositories.map(SessionFiles.forCloud),
      variables: chat.variables,
    })
    yield* chat.hand.pack(chat.pack)
    yield* chat.hand.unpack(unpackOf(chat, moveId))
    const there = join(chat.arrived, "app")
    expect((yield* Effect.promise(() => chat.git(there, "remote", "get-url", "origin"))).trim()).not.toContain("git@")
    const found = (yield* chat.hand.inspect({ folder: chat.arrived })).repositories
    expect(found).toMatchObject([{ url: "https://git.test/app.git", ownUrl: "git@git.test:app.git" }])
    expect(found.map(SessionFiles.forOwner)).toMatchObject([{ url: "git@git.test:app.git" }])
    yield* Effect.promise(() => chat.git(there, "remote", "set-url", "origin", "https://git.test/fork.git"))
    expect((yield* chat.hand.inspect({ folder: chat.arrived })).repositories[0]).not.toHaveProperty("ownUrl")
  }),
)

it.live("an unpack after one that stopped in the middle gives only what is in the pack", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "commit", "--quiet", "--allow-empty", "--message", "not pushed")
      await Chat.put(join(app, "b.txt"), "two\n")
      await Chat.put(join(chat.chat, "loose.txt"), "loose\n")
    })
    const input = unpackOf(chat)
    const incoming = `${chat.arrived}.incoming-${input.moveId}`
    const packed = yield* chat.hand.pack(chat.pack)
    yield* chat.hand.prepare({ ...input, repositories: packed.repositories, variables: chat.variables })
    yield* Effect.promise(async () => {
      await chat.git(join(incoming, "app"), "branch", "stopped")
      await Promise.all(
        ["app/a.txt", "app/left.txt", "app/.git/index.lock", "left/over.txt"].map((path) =>
          Chat.put(join(incoming, path), "half"),
        ),
      )
      await Chat.put(join(`${incoming}.pack`, "manifest.json"), "half")
    })
    yield* chat.hand.unpack(input)
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual(
      yield* Effect.promise(() => Chat.contents(chat.chat)),
    )
    const branches = (directory: string) => Effect.promise(() => chat.git(directory, "branch", "--verbose"))
    expect(yield* branches(join(chat.arrived, "app"))).toBe(yield* branches(app))
    expect(yield* Effect.promise(() => readdir(join(chat.root, "new")))).toEqual(["ses_1"])
  }),
)

it.live("two names that are one file on this machine stop the unpack, in a repository and outside one", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await twoNames(chat, app)
    })
    const isFolding = existsSync(join(app, "rEADME.md"))
    const outcome = chat.hand
      .unpack(unpackOf(chat))
      .pipe(Effect.match({ onSuccess: () => "arrived", onFailure: (error) => [error.reason, error.paths] }))
    yield* chat.hand.pack(chat.pack)
    expect(yield* outcome).toEqual(isFolding ? ["sameName", ["app/README.md", "app/Readme.md"]] : "arrived")
    chat.storage.objects.set(
      "/pack.tar.gz",
      yield* archiveOf([Tar.file("files/a/Readme.md", "1"), Tar.file("files/a/README.md", "2")]),
    )
    expect(yield* outcome).toEqual(isFolding ? ["sameName", ["a/Readme.md", "a/README.md"]] : "arrived")
  }),
)

it.live("two folders that are one folder on this machine stop the unpack, and nothing of the chat changes", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const isFolding = existsSync(chat.root.toUpperCase())
    yield* Effect.promise(() => Chat.put(join(chat.arrived, "own.txt"), "of the person"))
    const outcomeOf = Effect.fnUntraced(function* (names: ReadonlyArray<string>, emptyFolders: ReadonlyArray<string>) {
      chat.storage.objects.set(
        "/pack.tar.gz",
        yield* archiveOf(
          names.map((name) => Tar.file(`files/${name}`, name)),
          SessionFiles.packFormat,
          [],
          emptyFolders,
        ),
      )
      return yield* chat.hand.unpack({ ...unpackOf(chat), staysAside: true }).pipe(
        Effect.match({
          onSuccess: () => "arrived",
          onFailure: (error) => `${error.reason} ${error.paths?.join(" and ")}`,
        }),
      )
    })
    const expected = (paths: string) => (isFolding ? `sameName ${paths}` : "arrived")
    expect(yield* outcomeOf(["Reports/a.txt", "reports/b.txt"], [])).toEqual(expected("Reports and reports"))
    expect(yield* outcomeOf(["x/Reports/y/a.txt", "x/reports/z/b.txt"], [])).toEqual(
      expected("x/Reports and x/reports"),
    )
    expect(yield* outcomeOf(["Reports/a.txt"], ["reports/in"])).toEqual(expected("Reports and reports"))
    expect(yield* outcomeOf(["Reports/a.txt", "Reports/b.txt"], ["Reports/in"])).toBe("arrived")
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({ "own.txt": "of the person" })
  }),
)

it.live("files that stay aside change nothing of the chat until the call that puts them in place", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await Chat.put(join(chat.arrived, "own.txt"), "of the person")
    })
    const packed = yield* chat.hand.pack(chat.pack)
    const input = unpackOf(chat)
    yield* chat.hand.prepare({ ...input, repositories: packed.repositories, variables: chat.variables })
    const aside = chat.hand.unpack({ ...input, staysAside: true })
    expect(yield* aside).toEqual({ renamedFolder: null, olderFolders: [], leftBehind: [] })
    expect(yield* aside).toEqual({ renamedFolder: null, olderFolders: [], leftBehind: [] })
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({ "own.txt": "of the person" })
    const unpacked = yield* chat.hand.unpack(input)
    expect(yield* aside).toEqual(unpacked)
    expect(yield* Effect.promise(() => Chat.contents(unpacked.renamedFolder ?? ""))).toEqual({
      "own.txt": "of the person",
    })
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({ "app/a.txt": "one\n" })
    expect(yield* Effect.promise(() => chat.git(join(chat.arrived, "app"), "status", "--porcelain"))).toBe("")
    expect(chat.storage.requests).toEqual(["PUT /pack.tar.gz", "GET /pack.tar.gz"])
  }),
)

it.live("a move after one that stopped between its two renames says where the person's own folder is", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await Chat.put(join(chat.chat, "work.txt"), "work")
      await Chat.put(join(chat.arrived, "own.txt"), "of the person")
    })
    const first = yield* chat.move()
    yield* Effect.promise(() => rename(chat.arrived, `${chat.arrived}.incoming-${SessionFiles.MoveID.create()}`))
    const second = yield* chat.move()
    expect(second.unpacked).toEqual({
      renamedFolder: null,
      olderFolders: [first.unpacked.renamedFolder ?? ""],
      leftBehind: [],
    })
  }),
)

it.live("a pack of a newer format, a damaged pack and an expired link are typed errors", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const reason = chat.hand.unpack(unpackOf(chat)).pipe(
      Effect.flip,
      Effect.map((error) => error.reason),
    )
    chat.storage.objects.set(
      "/pack.tar.gz",
      yield* archiveOf([Tar.hardlink("new/kind", "a")], SessionFiles.packFormat + 1),
    )
    expect(yield* reason).toBe("newerFormat")
    chat.storage.objects.set("/pack.tar.gz", (yield* archiveOf([Tar.file("files/a", "x".repeat(9999))])).slice(0, 80))
    expect(yield* reason).toBe("failed")
    chat.storage.objects.clear()
    expect(yield* reason).toBe("linkExpired")
    expect(existsSync(chat.arrived)).toBe(false)
  }),
)

it.live("a repository of the pack cannot name a folder outside, or an option in place of a commit", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const messageFor = Effect.fnUntraced(function* (path: string, remoteCommit = "a".repeat(40), references = "") {
      const repository = { path, url: null, base: null, remoteCommits: [remoteCommit], head: null, branch: "main" }
      const entries = [Tar.file("repositories/0/references", references)]
      chat.storage.objects.set("/pack.tar.gz", yield* archiveOf(entries, SessionFiles.packFormat, [repository]))
      return (yield* chat.hand.unpack(unpackOf(chat)).pipe(Effect.flip)).message
    })
    const line = `${"a".repeat(40)} refs/heads/../../x`
    expect([
      yield* messageFor("../outside"),
      yield* messageFor("app/.git/modules/x"),
      yield* messageFor("app", "--output=x"),
      yield* messageFor("app", "a".repeat(40), line),
    ]).toEqual([
      '"../outside" was refused: it is not a path in the folder',
      '"app/.git/modules/x" was refused: it is not a path in the folder',
      '"--output=x" is not the name of a commit',
      `"${line}" is no branch and no tag`,
    ])
    expect(existsSync(join(chat.root, "new/outside"))).toBe(false)
  }),
)

it.live("a file keeps its new name when only the size of the letters changed and the index has both names", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await twoNames(chat, app)
    })
    yield* chat.hand.pack(chat.pack)
    yield* rewrite(chat, "deleted", "Readme.md")
    yield* chat.hand.unpack(unpackOf(chat))
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({ "app/README.md": "same\n" })
  }),
)
