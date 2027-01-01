import { expect, setDefaultTimeout } from "bun:test"
import { SessionFiles } from "@ren/schema/session-files"
import { Duration, Effect, Layer, Struct } from "effect"
import { existsSync } from "node:fs"
import { chmod, mkdir, readdir, rename, rm, symlink } from "node:fs/promises"
import { join } from "node:path"
import { testEffect } from "../lib/effect.js"
import { Chat } from "./chat.js"

const it = testEffect(Layer.empty)

setDefaultTimeout(30_000)

type Chat = Effect.Success<typeof Chat.make>

const commit = (chat: Chat, directory: string, message: string) =>
  chat.git(directory, "commit", "--quiet", "--allow-empty", "--message", message)

const forget = async (chat: Chat, name: string, branch: string) => {
  const remote = join(chat.root, "remotes", `${name}.git`)
  await chat.git(remote, "branch", "-D", branch)
  await chat.git(remote, "gc", "--quiet", "--prune=now")
}

const putLarge = (directory: string) =>
  Promise.all(
    Array.from({ length: 170 }, (_, index) =>
      Bun.write(join(directory, `large/${index}`), crypto.getRandomValues(new Uint8Array(65_536))),
    ),
  )

const references = (chat: Chat, directory: string, ...names: ReadonlyArray<string>) =>
  Effect.promise(() => chat.git(directory, "for-each-ref", "--format=%(refname) %(objectname)", ...names))

it.live("a branch that the remote deleted after the push moves with its commits", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "checkout", "--quiet", "-b", "merged")
      await commit(chat, app, "pushed, then deleted there")
      await chat.git(app, "push", "--quiet", "origin", "merged")
      await chat.git(app, "checkout", "--quiet", "main")
      await forget(chat, "app", "merged")
    })
    yield* chat.move()
    expect(yield* references(chat, join(chat.arrived, "app"), "refs/heads")).toBe(
      yield* references(chat, app, "refs/heads"),
    )
  }),
)

it.live("history that the remote has is not packed again, and the unpack says when the remote lost it", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "checkout", "--quiet", "-b", "side")
      await putLarge(app)
      await chat.git(app, "add", "--all")
      await commit(chat, app, "large and pushed")
      await chat.git(app, "push", "--quiet", "origin", "side")
      await commit(chat, app, "not pushed")
    })
    const moved = yield* chat.move()
    expect(moved.packed.sizeBytes).toBeLessThan(100_000)
    expect(yield* references(chat, join(chat.arrived, "app"), "refs/heads")).toBe(
      yield* references(chat, app, "refs/heads"),
    )
    expect(moved.packed.repositories.at(0)?.remoteCommits?.length).toBe(1)

    const input = { folder: chat.arrived, moveId: SessionFiles.MoveID.create(), variables: chat.variables }
    const repositories = moved.packed.repositories.map((each) => Struct.omit(each, ["remoteCommits"]))
    yield* Effect.promise(() => forget(chat, "app", "side"))
    yield* chat.hand.prepare({ ...input, repositories })
    const late = yield* chat.hand.unpack({ ...input, link: chat.storage.link, withinMs: 60_000 }).pipe(Effect.flip)
    const early = yield* chat.move().pipe(Effect.flip)
    expect([late._tag, early._tag]).toEqual(["UnpackFailedError", "RepositoryFailedError"])
    expect(late.message).toMatch(
      /^The remote of app no longer has the commit [0-9a-f]{40}, which this chat builds on\. Run “git fetch --prune” in app, and delete the branch that has the commit if nobody needs it\. If only a tag has it, make a branch of it\. Then try again, or move without files\.$/u,
    )
    expect(early.message).toBe(late.message)
  }),
)

it.live("a clone without its file contents moves its unpushed commit, and packs nothing of the remote", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      const other = await chat.clone("app", { "a.txt": "one\n" }, join(chat.root, "code/app"))
      await chat.git(other, "checkout", "--quiet", "-b", "side")
      await Chat.put(join(other, "b.txt"), "on side\n")
      await chat.git(other, "add", "--all")
      await commit(chat, other, "on side")
      await chat.git(other, "tag", "v1")
      await chat.git(other, "push", "--quiet", "origin", "v1")
      await chat.git(join(chat.root, "remotes/app.git"), "config", "uploadpack.allowFilter", "true")
      await chat.git(chat.chat, "clone", "--quiet", "--filter=blob:none", "https://git.test/app.git", app)
      await Chat.put(join(app, "c.txt"), "of the chat\n")
      await chat.git(app, "add", "--all")
      await commit(chat, app, "of the chat")
    })
    yield* chat.move()
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({
      "app/a.txt": "one\n",
      "app/c.txt": "of the chat\n",
    })
    expect(yield* references(chat, join(chat.arrived, "app"), "refs/heads", "refs/tags")).toBe(
      yield* references(chat, app, "refs/heads", "refs/tags"),
    )
  }),
)

it.live("tags move, also with commits that only they have, and another reference is named", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "tag", "--annotate", "--message", "of a pushed commit", "v1")
      await chat.git(app, "checkout", "--quiet", "--detach")
      await commit(chat, app, "only a tag has it")
      await chat.git(app, "tag", "try")
      await chat.git(app, "notes", "add", "--message", "a note")
      await chat.git(app, "checkout", "--quiet", "main")
    })
    const moved = yield* chat.move()
    expect(yield* references(chat, join(chat.arrived, "app"), "refs/tags")).toBe(
      yield* references(chat, app, "refs/tags"),
    )
    expect(moved.packed.leftBehind).toEqual(["the reference refs/notes/commits of app"])
  }),
)

it.live("edits of files that git was told not to look at move", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "assumed.txt": "one\n", "skipped.txt": "one\n", "absent.txt": "one\n", "run.sh": "" })
      await chat.git(app, "update-index", "--assume-unchanged", "assumed.txt")
      await chat.git(app, "update-index", "--skip-worktree", "skipped.txt", "absent.txt")
      await Chat.put(join(app, "assumed.txt"), "edited\n")
      await Chat.put(join(app, "skipped.txt"), "edited\n")
      await rm(join(app, "absent.txt"))
      await chat.git(app, "config", "core.fileMode", "false")
      await chmod(join(app, "run.sh"), 0o755)
    })
    yield* chat.move()
    expect(yield* Effect.promise(() => Chat.contents(join(chat.arrived, "app")))).toEqual({
      "absent.txt": "one\n",
      "assumed.txt": "edited\n",
      "run.sh": " (executable)",
      "skipped.txt": "edited\n",
    })
  }),
)

it.live("files in the folder of a submodule that is no repository move", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      const head = (await chat.git(app, "rev-parse", "HEAD")).trim()
      await chat.git(app, "update-index", "--add", "--cacheinfo", `160000,${head},lib/module`)
      await commit(chat, app, "a submodule")
      await Chat.put(join(app, "lib/module/src/b.txt"), "work\n")
    })
    yield* chat.move()
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({
      "app/a.txt": "one\n",
      "app/lib/module/src/b.txt": "work\n",
    })
  }),
)

it.live("a repository that is only linked from outside gives its own branch, never the owner's others", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const owner = join(chat.root, "code/app")
    const [linked, named] = [join(chat.chat, "linked"), join(chat.chat, "named")]
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" }, owner)
      await chat.git(owner, "checkout", "--quiet", "-b", "private")
      await commit(chat, owner, "of the owner")
      await Chat.put(join(owner, "a.txt"), "stash of the owner\n")
      await chat.git(owner, "stash", "--quiet")
      await chat.git(owner, "checkout", "--quiet", "-b", "shared", "main")
      await commit(chat, owner, "shared")
      await Chat.put(join(linked, "a.txt"), "one\n")
      await symlink(join(owner, ".git"), join(linked, ".git"))
      await Chat.put(join(named, "a.txt"), "one\n")
      await Chat.put(join(named, ".git"), `gitdir: ${owner}/.git\n`)
    })
    const inspection = yield* chat.hand.inspect({ folder: chat.chat })
    expect(inspection.repositories.map((repository) => repository.isWorktree)).toEqual([true, true])
    const moved = yield* chat.move()
    const branches = yield* Effect.forEach(["linked", "named"], (name) =>
      Effect.promise(() => chat.git(join(chat.arrived, name), "log", "--all", "--format=%s")),
    )
    expect(branches).toEqual(["shared\nfirst\n", "shared\nfirst\n"])
    expect(JSON.stringify(moved.packed)).not.toContain("private")
  }),
)

it.live("a worktree names the chat's earlier branch, its tag and its stash, which stay with the owner", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const owner = join(chat.root, "code/app")
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" }, owner)
      await chat.git(owner, "branch", "private")
      await mkdir(chat.chat, { recursive: true })
      await chat.git(owner, "worktree", "add", "--quiet", "-b", "chat-1", app, "main")
      await commit(chat, app, "first try")
      await Chat.put(join(app, "a.txt"), "stashed\n")
      await chat.git(app, "stash", "--quiet")
      await commit(chat, app, "kept aside")
      await chat.git(app, "branch", "kept")
      await chat.git(app, "reset", "--quiet", "--hard", "HEAD~1")
      await chat.git(app, "checkout", "--quiet", "-b", "chat-2", "main")
      await commit(chat, app, "second try")
      await chat.git(app, "tag", "v2")
    })
    expect((yield* chat.move()).packed.leftBehind).toEqual([
      "the branch chat-1 of app (unpushed commits: 1)",
      "the branch kept of app (unpushed commits: 2)",
      "the tag v2 of app",
      "a stash of app that was made on chat-1",
    ])
  }),
)

it.live("the bytes of Git LFS that another branch names move", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    const bytes = "the bytes of the model"
    const id = new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
    const stored = (directory: string) => join(directory, ".git/lfs/objects", id.slice(0, 2), id.slice(2, 4), id)
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "checkout", "--quiet", "-b", "model")
      await Chat.put(join(app, ".gitattributes"), "*.bin filter=lfs\n")
      await Chat.put(
        join(app, "model.bin"),
        `version https://git-lfs.github.com/spec/v1\noid sha256:${id}\nsize ${bytes.length}\n`,
      )
      await chat.git(app, "add", "--all")
      await commit(chat, app, "a model")
      await chat.git(app, "checkout", "--quiet", "main")
      await Chat.put(stored(app), bytes)
    })
    yield* chat.move()
    expect(yield* Effect.promise(() => Bun.file(stored(join(chat.arrived, "app"))).text())).toBe(bytes)
  }),
)

it.live("no program in the settings of the chat's repository runs, and a file that needs one is named", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    const ran = join(chat.root, "ran")
    const program = join(chat.root, "program")
    yield* Effect.promise(async () => {
      await chat.clone("app", { ".gitattributes": "*.nb filter=strip\n", "a.nb": "one\n" })
      await Chat.put(
        program,
        `#!/bin/sh\ntouch '${ran}'\necho '[GNUPG:] SIG_CREATED ' >&2\nprintf -- '-----BEGIN PGP SIGNATURE-----\\n\\nx\\n-----END PGP SIGNATURE-----\\n'\n`,
      )
      await chmod(program, 0o755)
      await chat.git(app, "config", "gpg.program", program)
      await chat.git(app, "config", "log.showSignature", "true")
      const index = (await chat.git(app, "commit-tree", "-p", "HEAD", "-m", "index", "HEAD^{tree}")).trim()
      const parents = ["-p", "HEAD", "-p", index]
      const signed = (await chat.git(app, "commit-tree", "-S", ...parents, "-m", "signed", "HEAD^{tree}")).trim()
      await chat.git(app, "stash", "store", "--message", "On main: signed", signed)
      await chat.git(app, "config", "filter.strip.clean", program)
      await chat.git(app, "config", "filter.strip.required", "true")
      await chat.git(app, "config", "filter.lfs.clean", program)
      await Chat.put(join(app, "a.nb"), "edited\n")
      await Chat.put(join(app, "b.txt"), "edited\n")
      const settings = ["reference-transaction", "post-index-change"].map((event) => `\tevent = ${event}\n`).join("")
      const hook = `[hook "own"]\n\tcommand = ${program}\n${settings}`
      await Chat.put(join(app, ".git/config"), `${await Bun.file(join(app, ".git/config")).text()}${hook}`)
      await Chat.put(
        join(chat.root, "home/.gitconfig"),
        `${await Bun.file(join(chat.root, "home/.gitconfig")).text()}${hook}`,
      )
      await rm(ran, { force: true })
    })
    const inspection = yield* chat.hand.inspect({ folder: chat.chat })
    const packed = (yield* chat.move()).packed
    expect(existsSync(ran)).toBe(false)
    expect([inspection.leftBehind, packed.onlyHere]).toEqual([["app/a.nb"], ["app/a.nb"]])
    expect(yield* Effect.promise(() => Chat.contents(join(chat.arrived, "app")))).toMatchObject({ "b.txt": "edited\n" })
  }),
)

it.live("a login in an address and the settings of a bare repository are never packed", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    const bare = join(chat.chat, "backup.git")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "remote", "add", "broken", `https://ada:to/${chat.secret}@git.test/x.git`)
      await chat.git(app, "remote", "add", "fork", `https://ada:${chat.secret}@git.test/fork.git`)
      await chat.git(bare, "init", "--quiet", "--bare")
      await chat.git(bare, "remote", "add", "origin", `https://ada:${chat.secret}@git.test/app.git`)
      await Chat.put(join(bare, "hooks/post-receive"), `echo ${chat.secret}\n`)
      await chat.git(join(chat.chat, "plain.git"), "init", "--quiet", "--bare")
    })
    const moved = yield* chat.move()
    expect(moved.packed.leftBehind).toEqual([
      "the remote broken of app: https://git.test/x.git",
      "the remote fork of app: https://git.test/fork.git",
      "backup.git/config",
      "backup.git/hooks/post-receive",
    ])
    const arrived = yield* Effect.promise(() => Chat.contents(chat.arrived))
    expect(JSON.stringify([moved, arrived])).not.toContain(chat.secret)
    expect(arrived["plain.git/config"]).toContain("bare = true")
    const failed = yield* chat.hand
      .prepare({
        folder: chat.arrived,
        moveId: SessionFiles.MoveID.create(),
        repositories: [
          { path: "app", url: `https://ada:to/${chat.secret}@git.test/x.git`, base: null, head: null, branch: null },
        ],
      })
      .pipe(Effect.flip)
    expect(`${JSON.stringify(failed)} ${failed.message}`).not.toContain(chat.secret)
  }),
)

it.live("a repository with SHA-256 names arrives, pushed or not", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      const [own, remote, pushed] = ["own", "../../remotes/pushed.git", "pushed"].map((name) => join(chat.chat, name))
      await chat.git(own ?? "", "init", "--quiet", "--object-format=sha256")
      await commit(chat, own ?? "", "never pushed")
      await chat.git(remote ?? "", "init", "--quiet", "--bare", "--object-format=sha256")
      await chat.git(pushed ?? "", "init", "--quiet", "--object-format=sha256")
      await chat.git(pushed ?? "", "remote", "add", "origin", "https://git.test/pushed.git")
      await commit(chat, pushed ?? "", "first")
      await chat.git(pushed ?? "", "push", "--quiet", "origin", "main")
      await commit(chat, pushed ?? "", "second")
    })
    yield* chat.move()
    const heads = (folder: string) =>
      Effect.forEach(["own", "pushed"], (name) =>
        Effect.promise(() => chat.git(join(folder, name), "rev-parse", "HEAD")),
      )
    expect(yield* heads(chat.arrived)).toEqual(yield* heads(chat.chat))
  }),
)

it.live("a folder whose .git is no repository moves as files, and a remote that was never used is named", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await mkdir(join(chat.chat, "empty/.git"), { recursive: true })
      await Chat.put(join(chat.chat, "empty/a.txt"), "work\n")
      await Chat.put(join(chat.chat, "app/gone/.git"), `gitdir: ${chat.root}/not-there\n`)
      await Chat.put(join(chat.chat, "app/gone/b.txt"), "work\n")
      await chat.git(join(chat.chat, "app"), "init", "--quiet")
      await chat.git(join(chat.chat, "app"), "remote", "add", "origin", "https://git.test/new.git")
      await Chat.put(join(chat.chat, "app/.git/hooks/pre-commit"), "exit 0\n")
    })
    const moved = yield* chat.move()
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({
      "app/gone/b.txt": "work\n",
      "empty/a.txt": "work\n",
    })
    expect(moved.packed.leftBehind).toEqual([
      "the remote origin of app: https://git.test/new.git",
      "the hook pre-commit of app",
      "app/gone/.git, which is no repository",
      "empty/.git, which is no repository",
    ])
  }),
)

it.live("ignored files are cut to a number, and other names and ignored repositories never are", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await chat.git(chat.chat, "init", "--quiet")
      await Chat.put(join(chat.chat, ".gitignore"), "*.log\nzz/\n")
      await chat.git(join(chat.chat, "zz"), "init", "--quiet")
      await Chat.put(join(chat.chat, "zz/a.txt"), "work\n")
      await Promise.all(
        Array.from({ length: 210 }, (_, index) => index + 100).flatMap((index) => [
          Chat.put(join(chat.chat, `${index}.log`), ""),
          Chat.put(join(chat.chat, `${index}/.env`), ""),
        ]),
      )
    })
    const left = (yield* chat.hand.inspect({ folder: chat.chat })).leftBehind
    expect(left.filter((name) => name.endsWith("/.env")).length).toBe(210)
    expect(left).toContain("the repository zz, which is ignored")
    expect(left.at(-1)).toBe("11 more ignored files")
  }),
)

it.live(
  "a repository with work in a folder that stays is named at any depth, and one that is all on its remote is not",
  () =>
    Effect.gen(function* () {
      const chat = yield* Chat.make
      const app = yield* Effect.promise(() => chat.clone("app", { ".gitignore": "sandbox/\n" }))
      yield* Effect.promise(async () => {
        await chat.clone("pushed", { "a.txt": "a\n" }, join(app, "sandbox/deep/pushed"))
        await chat.clone("edited", { "a.txt": "a\n" }, join(app, "sandbox/deep/edited"))
        await Chat.put(join(app, "sandbox/deep/edited/a.txt"), "edited\n")
        await chat.clone("stashed", { "a.txt": "a\n" }, join(app, "sandbox/deep/stashed"))
        await Chat.put(join(app, "sandbox/deep/stashed/a.txt"), "set aside\n")
        await chat.git(join(app, "sandbox/deep/stashed"), "stash")
        await Chat.put(join(app, "sandbox/deep/stashed/src/inner/new.txt"), "")
        await chat.git(join(app, "sandbox/deep/stashed/src/inner"), "init", "--quiet")
        await chat.clone("tool", { "a.txt": "a\n" }, join(chat.chat, "tools/node_modules/tool"))
        await chat.git(join(chat.chat, "tools/node_modules/tool"), "commit", "--quiet", "--allow-empty", "-m", "mine")
      })
      const named = [
        "app/sandbox/deep/edited",
        "app/sandbox/deep/stashed",
        "app/sandbox/deep/stashed/src/inner",
        "tools/node_modules/tool",
      ].map((path) => `the repository ${path}, which is ignored`)
      const packed = yield* chat.hand.pack(chat.pack)
      expect(packed.onlyHere).toEqual(named)
      expect(packed.leftBehind).toEqual(expect.arrayContaining(named))
    }),
)

it.live("a folder that Ren has no time to search counts as work, because it can have a repository", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(() => Chat.put(join(chat.chat, "node_modules/left/index.js"), "installed\n"))
    const packed = yield* chat.handWith({ searchFor: Duration.zero }).pack(chat.pack)
    expect(packed.onlyHere).toEqual(["the folder node_modules, which Ren could not search for repositories"])
  }),
)

it.live("a folder of a person beside the chat's folder is never deleted", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const stopped = `${chat.chat}.outgoing-${crypto.randomUUID()}`
    yield* Effect.promise(async () => {
      await Chat.put(join(chat.chat, "a.txt"), "one\n")
      await Chat.put(join(`${chat.chat}.outgoing`, "mine.txt"), "mine\n")
      await Chat.put(join(`${chat.chat}.outgoing-mail`, "mine.txt"), "mine\n")
      await Chat.put(join(stopped, "pack.tar.gz"), "half")
    })
    yield* chat.hand.pack(chat.pack)
    expect((yield* Effect.promise(() => readdir(join(chat.root, "old")))).toSorted()).toEqual([
      "ses_1",
      "ses_1.outgoing",
      "ses_1.outgoing-mail",
    ])
  }),
)

it.live("a chat's folder that is a link is not packed, and an unpack renames the link and not the folder", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const owned = join(chat.root, "code")
    yield* Effect.promise(async () => {
      await Chat.put(join(owned, "mine.txt"), "mine\n")
      await Chat.put(join(chat.chat, "a.txt"), "one\n")
      await mkdir(join(chat.root, "new"), { recursive: true })
      await symlink(owned, chat.arrived)
    })
    const moved = yield* chat.move()
    expect(yield* Effect.promise(() => Chat.contents(owned))).toEqual({ "mine.txt": "mine\n" })
    expect(yield* Effect.promise(() => Chat.contents(moved.unpacked.renamedFolder ?? ""))).toEqual({
      "mine.txt": "mine\n",
    })
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({ "a.txt": "one\n" })
    yield* Effect.promise(async () => {
      await rename(chat.chat, `${chat.chat}.old`)
      await symlink(owned, chat.chat)
    })
    const refused = "The chat’s folder is a link to another folder"
    expect((yield* chat.hand.pack(chat.pack).pipe(Effect.flip)).message).toBe(refused)
    expect((yield* chat.hand.inspect({ folder: chat.chat }).pipe(Effect.flip)).message).toBe(refused)
  }),
)

it.live("a submodule of an owner's worktree moves with all its branches", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const owner = join(chat.root, "code/app")
    const app = join(chat.chat, "app")
    const module = join(app, "module")
    yield* Effect.promise(async () => {
      await chat.clone("library", { "b.txt": "one\n" }, join(chat.root, "code/library"))
      await chat.clone("app", { "a.txt": "one\n" }, owner)
      await chat.git(owner, "submodule", "add", "--quiet", "https://git.test/library.git", "module")
      await commit(chat, owner, "a submodule")
      await mkdir(chat.chat, { recursive: true })
      await chat.git(owner, "worktree", "add", "--quiet", "-b", "chat", app)
      await chat.git(app, "submodule", "update", "--quiet", "--init")
      await chat.git(module, "checkout", "--quiet", "-b", "first")
      await commit(chat, module, "first")
      await chat.git(module, "checkout", "--quiet", "-b", "second", "origin/main")
      await commit(chat, module, "second")
    })
    const moved = yield* chat.move()
    expect(yield* references(chat, join(chat.arrived, "app/module"), "refs/heads")).toBe(
      yield* references(chat, module, "refs/heads"),
    )
    expect(moved.packed.leftBehind).toEqual([])
  }),
)

it.live("a remote with an SSH address is downloaded by its user, and never with a password", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "remote", "set-url", "origin", "git@git.test:app.git")
      await chat.git(app, "remote", "add", "odd", `ada:${chat.secret}@git.test:app.git`)
      await commit(chat, app, "not pushed")
    })
    const moved = yield* chat.move()
    expect(moved.packed.repositories.at(0)?.url).toBe("git@git.test:app.git")
    expect(moved.packed.leftBehind).toEqual(["the remote odd of app: ada@git.test:app.git"])
    const there = join(chat.arrived, "app")
    expect(yield* Effect.promise(() => chat.git(there, "config", "remote.origin.url"))).toBe("git@git.test:app.git\n")
    expect(yield* references(chat, there, "refs/heads")).toBe(yield* references(chat, app, "refs/heads"))
  }),
)

it.live("a push to main and a new repository while the first download runs arrive too", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(() => chat.clone("app", { "a.txt": "one\n" }))
    yield* chat.move(async () => {
      await commit(chat, app, "pushed meanwhile")
      await chat.git(app, "push", "--quiet")
      await commit(chat, app, "not pushed")
      await chat.clone("late", { "b.txt": "one\n" })
      await Chat.put(join(chat.chat, "late/b.txt"), "edited\n")
    })
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({
      "app/a.txt": "one\n",
      "late/b.txt": "edited\n",
    })
    expect(yield* references(chat, join(chat.arrived, "app"), "refs/heads")).toBe(
      yield* references(chat, app, "refs/heads"),
    )
  }),
)

it.live("many commits that only tags have come from the remote, also with V1 and v1", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      const other = await chat.clone("app", { "a.txt": "one\n" }, join(chat.root, "code/app"))
      const main = (await chat.git(other, "rev-parse", "HEAD")).trim()
      await chat.git(other, "checkout", "--quiet", "--detach")
      await putLarge(other)
      await chat.git(other, "add", "--all")
      await commit(chat, other, "a release")
      const release = (await chat.git(other, "rev-parse", "HEAD")).trim()
      await chat.git(other, "tag", "v1")
      await chat.git(other, "push", "--quiet", "origin", "v1")
      const remote = join(chat.root, "remotes/app.git")
      await rm(join(remote, "refs/tags/v1"))
      await rm(join(remote, "refs/heads/main"))
      await Bun.write(
        join(remote, "packed-refs"),
        `# pack-refs with: sorted \n${main} refs/heads/main\n${main} refs/tags/V1\n${release} refs/tags/v1\n`,
      )
      await chat.git(chat.chat, "clone", "--quiet", "https://git.test/app.git", app)
      await commit(chat, app, "not pushed")
    })
    const moved = yield* chat.move()
    expect(moved.packed.sizeBytes).toBeLessThan(100_000)
    const both = ["refs/heads", "refs/tags"]
    expect(yield* references(chat, join(chat.arrived, "app"), ...both)).toBe(yield* references(chat, app, ...both))

    yield* Effect.promise(async () => {
      const remote = join(chat.root, "remotes/app.git")
      await chat.git(remote, "tag", "--delete", "v1")
      await chat.git(remote, "gc", "--quiet", "--prune=now")
    })
    expect((yield* chat.move().pipe(Effect.flip)).message).toContain("If only a tag has it, make a branch of it.")
    yield* Effect.promise(() => chat.git(app, "branch", "release", "v1"))
    yield* chat.move()
    expect(yield* references(chat, join(chat.arrived, "app"), ...both)).toBe(yield* references(chat, app, ...both))
  }),
)

it.live("a pack is sent again when it needs other commits of the remote", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "checkout", "--quiet", "-b", "side")
      await putLarge(app)
      await chat.git(app, "add", "--all")
      await commit(chat, app, "pushed")
      await chat.git(app, "push", "--quiet", "origin", "side")
    })
    const first = yield* chat.hand.pack(chat.pack)
    yield* Effect.promise(async () => {
      await forget(chat, "app", "side")
      await chat.git(app, "fetch", "--quiet", "--prune")
    })
    const second = yield* chat.hand.pack({ ...chat.pack, unless: first.fingerprint })
    expect([second.isSent, second.sizeBytes > 10_000_000]).toEqual([true, true])
  }),
)

it.live("a shallow clone arrives whole, with a remote and without one", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const [app, alone] = [join(chat.chat, "app"), join(chat.chat, "alone")]
    yield* Effect.promise(async () => {
      const other = await chat.clone("app", { "a.txt": "one\n" }, join(chat.root, "code/app"))
      await chat.git(other, "checkout", "--quiet", "-b", "side")
      await commit(chat, other, "side 1")
      await commit(chat, other, "side 2")
      await chat.git(other, "push", "--quiet", "origin", "side")
      const options = ["clone", "--quiet", "--depth=1", "--no-single-branch"]
      await chat.git(chat.chat, ...options, "https://git.test/app.git", app)
      await chat.git(app, "checkout", "--quiet", "side")
      await commit(chat, app, "not pushed")
      await chat.git(chat.chat, ...options, `file://${other}`, alone)
      await commit(chat, alone, "not pushed")
    })
    yield* chat.move()
    const log = (name: string) =>
      Effect.promise(async () => {
        await chat.git(join(chat.arrived, name), "fsck", "--connectivity-only")
        return chat.git(join(chat.arrived, name), "log", "--format=%s")
      })
    expect(yield* log("app")).toBe("not pushed\nside 2\nside 1\nfirst\n")
    expect(yield* log("alone")).toBe("not pushed\nside 2\n")
  }),
)

it.live("the committed version of a checked-out file in Git LFS arrives beside the file", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    const bytes = "the bytes of the model"
    const id = new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${id}\nsize ${bytes.length}\n`
    yield* Effect.promise(async () => {
      await chat.clone("app", { ".gitattributes": "*.bin filter=lfs\n" })
      await Chat.put(join(chat.root, "pointer"), pointer)
      await chat.git(app, "config", "filter.lfs.clean", `cat >/dev/null; cat '${chat.root}/pointer'`)
      await Chat.put(join(app, "model.bin"), bytes)
      await chat.git(app, "add", "--all")
      await commit(chat, app, "a model")
    })
    yield* chat.move()
    const there = join(chat.arrived, "app")
    expect(yield* Effect.promise(() => Bun.file(join(there, "model.bin")).text())).toBe(bytes)
    const clean = `filter.lfs.clean=cat >/dev/null; cat '${chat.root}/pointer'`
    expect(yield* Effect.promise(() => chat.git(there, "-c", clean, "status", "--short"))).toBe("")
    const stored = join(there, ".git/lfs/objects", id.slice(0, 2), id.slice(2, 4), id)
    expect(yield* Effect.promise(() => Bun.file(stored).text())).toBe(bytes)
  }),
)

it.live("git-lfs does not run when the settings give it an extension", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const ran = join(chat.root, "ran")
    const program = join(chat.root, "programs/git-lfs")
    yield* Effect.promise(async () => {
      const app = await chat.clone("app", { ".gitattributes": "*.bin filter=lfs\n", "model.bin": "one\n" })
      await Chat.put(program, `#!/bin/sh\ntouch '${ran}'\ncat\n`)
      await chmod(program, 0o755)
      await chat.git(app, "config", "filter.lfs.clean", "git-lfs clean -- %f")
      await chat.git(app, "config", "lfs.extension.own.clean", "a-program")
      await Chat.put(join(app, "model.bin"), "two\n")
    })
    const hand = chat.handWith({ PATH: `${chat.root}/programs:${process.env.PATH}` })
    yield* hand.pack(chat.pack)
    expect(existsSync(ran)).toBe(false)
  }),
)

it.live("thousands of tags move in one file", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    const names = Array.from({ length: 3000 }, (_, index) => `refs/tags/t${String(index).padStart(5, "0")}`)
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      const main = (await chat.git(app, "rev-parse", "HEAD")).trim()
      await chat.git(app, "pack-refs", "--all")
      const packed = await Bun.file(join(app, ".git/packed-refs")).text()
      const lines = [...packed.split("\n").slice(1).filter(Boolean), ...names.map((name) => `${main} ${name}`)]
      await Bun.write(join(app, ".git/packed-refs"), `# pack-refs with: sorted \n${lines.join("\n")}\n`)
    })
    yield* chat.move()
    const there = join(chat.arrived, "app")
    expect(yield* references(chat, there, "refs/tags")).toBe(yield* references(chat, app, "refs/tags"))
    expect(yield* Effect.promise(() => readdir(join(there, ".git/refs/tags")))).toEqual([])
  }),
)

it.live("a name with a no-break space moves, and many references of one kind are named together", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "checkout", "--quiet", "-b", "sales\u00A0report")
      await commit(chat, app, "not pushed")
      const main = (await chat.git(app, "rev-parse", "main")).trim()
      const packed = Array.from({ length: 30 }, (_, index) => `${main} refs/pull/${index + 10}/head\n`)
      await Bun.write(join(app, ".git/packed-refs"), `# pack-refs with: sorted \n${packed.join("")}`)
    })
    const moved = yield* chat.move()
    expect(yield* references(chat, join(chat.arrived, "app"), "refs/heads")).toBe(
      yield* references(chat, app, "refs/heads"),
    )
    expect(moved.packed.leftBehind.length).toBe(21)
    expect(moved.packed.leftBehind.at(-1)).toBe("10 more references in refs/pull of app")
  }),
)

it.live("bytes of Git LFS that are only staged move, before the first commit and after it", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const [app, fresh] = [join(chat.chat, "app"), join(chat.chat, "fresh")]
    const bytes = "the staged bytes"
    const id = new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
    const stored = (directory: string) => join(directory, ".git/lfs/objects", id.slice(0, 2), id.slice(2, 4), id)
    yield* Effect.promise(async () => {
      await chat.clone("app", { ".gitattributes": "*.bin filter=lfs\n" })
      await chat.git(fresh, "init", "--quiet")
      await Chat.put(join(fresh, ".gitattributes"), "*.bin filter=lfs\n")
      await Promise.all(
        [app, fresh].map(async (directory) => {
          const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${id}\nsize ${bytes.length}\n`
          await Chat.put(join(directory, "s.bin"), pointer)
          await chat.git(directory, "add", "--all")
          await Chat.put(stored(directory), bytes)
          await Chat.put(join(directory, "s.bin"), "edited again")
        }),
      )
    })
    yield* chat.move()
    const arrived = yield* Effect.forEach(["app", "fresh"], (name) =>
      Effect.promise(() => Bun.file(stored(join(chat.arrived, name))).text()),
    )
    expect(arrived).toEqual([bytes, bytes])
  }),
)

it.live("the changes that an unfinished rebase or merge set aside arrive as a stash, and are named", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const rebasing = yield* Effect.promise(() => chat.clone("rebasing", { "a.txt": "one\n", "b.txt": "one\n" }))
    const merging = yield* Effect.promise(() => chat.clone("merging", { "a.txt": "one\n", "b.txt": "one\n" }))
    yield* Effect.promise(async () => {
      for (const directory of [rebasing, merging]) {
        await chat.git(directory, "checkout", "--quiet", "-b", "side")
        await Chat.put(join(directory, "a.txt"), "side\n")
        await chat.git(directory, "commit", "--quiet", "--all", "--message", "side")
        await chat.git(directory, "checkout", "--quiet", "main")
        await Chat.put(join(directory, "a.txt"), "main\n")
        await chat.git(directory, "commit", "--quiet", "--all", "--message", "main")
        await Chat.put(join(directory, "b.txt"), "not committed\n")
      }
      await chat.git(rebasing, "rebase", "--autostash", "side").catch(() => undefined)
      await chat.git(merging, "merge", "--autostash", "side").catch(() => undefined)
    })
    const moved = yield* chat.move()
    const stashed = yield* Effect.promise(() =>
      Promise.all(["rebasing", "merging"].map((name) => chat.git(join(chat.arrived, name), "show", "stash@{0}:b.txt"))),
    )
    expect(stashed).toEqual(["not committed\n", "not committed\n"])
    expect(moved.packed.leftBehind).toContain("the unfinished rebase of rebasing")
    expect(moved.packed.leftBehind.filter((each) => each.includes("newest stash"))).toHaveLength(2)
  }),
)

it.live("empty folders move, and the name and email of a repository are named", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const directory = yield* Effect.promise(() => chat.clone("app", { "a.txt": "one\n" }))
    const bare = join(chat.chat, "backup.git")
    yield* Effect.promise(async () => {
      await mkdir(join(chat.chat, "out/empty"), { recursive: true })
      await mkdir(join(directory, "logs"), { recursive: true })
      await chat.git(directory, "config", "user.email", "work@example.com")
      await chat.git(bare, "init", "--quiet", "--bare")
      await chat.git(directory, "push", "--quiet", bare, "main")
      await chat.git(bare, "gc", "--quiet")
    })
    const moved = yield* chat.move()
    expect(moved.packed.leftBehind).toEqual(["the setting user.email = work@example.com of app"])
    const folders = yield* Effect.promise(() =>
      Promise.all(["out/empty", "app/logs"].map((path) => readdir(join(chat.arrived, path)))),
    )
    expect(folders).toEqual([[], []])
    // oxlint-disable-next-line ren/no-comments -- After gc all its branches are in one file, and git takes no folder without `refs` for a repository.
    const log = yield* Effect.promise(() => chat.git(join(chat.arrived, "backup.git"), "log", "--format=%s", "main"))
    expect(log).toBe("first\n")
  }),
)

it.live("a folder with only empty folders is not empty, and one that a person emptied is", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const isEmpty = Effect.map(chat.hand.inspect({ folder: chat.chat }), (found) => found.isEmpty)
    expect(yield* isEmpty).toBe(true)
    yield* Effect.promise(() => mkdir(chat.chat, { recursive: true }))
    expect(yield* isEmpty).toBe(true)
    yield* Effect.promise(() => mkdir(join(chat.chat, "inbox/pending"), { recursive: true }))
    expect(yield* isEmpty).toBe(false)
  }),
)
