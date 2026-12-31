import { expect, setDefaultTimeout } from "bun:test"
import { Effect, Layer } from "effect"
import { chmod, mkdir, rm, symlink } from "node:fs/promises"
import { join } from "node:path"
import { testEffect } from "../lib/effect.js"
import { Chat } from "./chat.js"

const it = testEffect(Layer.empty)

setDefaultTimeout(30_000)

it.live(
  "a chat's folder arrives equal: commits, staged and other edits, new and deleted files, links, executable files",
  () =>
    Effect.gen(function* () {
      const chat = yield* Chat.make
      const app = join(chat.chat, "app")
      yield* Effect.promise(async () => {
        await chat.clone("app", { "README.md": "one\n", "old.txt": "old\n", "both.txt": "1\n", "run.sh": "echo\n" })
        await chat.git(app, "checkout", "--quiet", "-b", "feature/new")
        await Chat.put(join(app, "src/new.ts"), "committed\n")
        await chat.git(app, "add", "--all")
        await chat.git(app, "commit", "--quiet", "--message", "not pushed")
        await Chat.put(join(app, "both.txt"), "1\n2\n")
        await Chat.put(join(app, "staged only.txt"), "staged\n")
        await chat.git(app, "add", "--all")
        await Chat.put(join(app, "both.txt"), "1\n2\n3\n")
        await rm(join(app, "old.txt"))
        await chmod(join(app, "run.sh"), 0o755)
        await Chat.put(join(app, "docs/ünï code.md"), "not staged\n")
        await symlink("../README.md", join(app, "docs/link"))
        await Chat.put(join(chat.chat, "notes/plan.md"), "in no repository\n")
        await Chat.put(join(chat.chat, "empty"), "")
        await symlink("notes/plan.md", join(chat.chat, "plan"))
        await symlink(join(app, "README.md"), join(chat.chat, "readme"))
      })
      const before = yield* Effect.promise(() => Chat.contents(chat.chat))
      const inspection = yield* chat.hand.inspect({ folder: chat.chat })
      const moved = yield* chat.move()

      const there = join(chat.arrived, "app")
      expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({
        ...before,
        readme: "-> app/README.md",
      })
      const state = (directory: string) =>
        Effect.promise(async () => ({
          status: await chat.git(directory, "status", "--short", "--branch", "--untracked-files=all"),
          staged: await chat.git(directory, "diff", "--cached"),
          unstaged: await chat.git(directory, "diff"),
          log: await chat.git(directory, "log", "--format=%H %an %s"),
          remote: await chat.git(directory, "config", "remote.origin.url"),
        }))
      expect(yield* state(there)).toEqual(yield* state(app))
      expect(yield* Effect.promise(() => chat.git(there, "fsck", "--strict", "--no-dangling"))).toBe("")
      expect(moved.unpacked).toEqual({ renamedFolder: null, olderFolders: [], leftBehind: [] })
      expect(moved.packed.leftBehind).toEqual([])
      expect(inspection).toMatchObject({
        repositories: [
          {
            path: "app",
            url: "https://git.test/app.git",
            branch: "feature/new",
            unpushedCommits: 1,
            changedFiles: 6,
            isWorktree: false,
          },
        ],
        otherFiles: 4,
        leftBehind: [],
      })
    }),
)

it.live("ignored files, node_modules, .env files and links out of the folder stay, and are named", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { ".gitignore": "dist/\n*.log\n", "index.ts": "one\n" })
      await Chat.put(join(app, "dist/out.js"), "built\n")
      await Chat.put(join(app, "debug.log"), "log\n")
      await Chat.put(join(app, "node_modules/left/index.js"), "installed\n")
      await Chat.put(join(app, ".env"), "KEY=staged-value\n")
      await chat.git(app, "add", ".env")
      await Chat.put(join(app, ".env.example"), "KEY=\n")
      await symlink(join(chat.root, "home"), join(app, "home"))
      await Chat.put(join(chat.chat, ".env.local"), "KEY=loose-value\n")
      await Chat.put(join(chat.chat, "tools/node_modules/a.js"), "installed\n")
      await symlink("../../home/.gitconfig", join(chat.chat, "config"))
    })
    const moved = yield* chat.move()
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({
      "app/.env.example": "KEY=\n",
      "app/.gitignore": "dist/\n*.log\n",
      "app/index.ts": "one\n",
    })
    expect(moved.packed.leftBehind.toSorted()).toEqual([
      ".env.local",
      "app/.env",
      "app/debug.log",
      "app/dist",
      "app/home",
      "app/node_modules",
      "config",
      "tools/node_modules",
    ])
    const objects = yield* Effect.promise(() =>
      chat.git(join(chat.arrived, "app"), "cat-file", "--batch-all-objects", "--batch"),
    )
    expect(objects).not.toContain("staged-value")
  }),
)

it.live("a repository that was never pushed arrives whole, and downloads nothing", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    yield* Effect.promise(async () => {
      await chat.git(chat.chat, "init", "--quiet")
      await Chat.put(join(chat.chat, "a.txt"), "one\n")
      await chat.git(chat.chat, "add", "--all")
      await chat.git(chat.chat, "commit", "--quiet", "--message", "first")
      await chat.git(chat.chat, "tag", "--annotate", "--message", "v1", "v1")
      await chat.git(chat.chat, "remote", "add", "origin", "https://git.test/not-there.git")
      await chat.git(join(chat.chat, "new"), "init", "--quiet")
      await Chat.put(join(chat.chat, "new/b.txt"), "no commit\n")
    })
    const moved = yield* chat.move()
    expect(moved.packed.repositories.map((repository) => [repository.path, repository.url, repository.base])).toEqual([
      [".", null, null],
      ["new", null, null],
    ])
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({
      "a.txt": "one\n",
      "new/b.txt": "no commit\n",
    })
    expect(yield* Effect.promise(() => chat.git(chat.arrived, "describe"))).toBe("v1\n")
    expect(yield* Effect.promise(() => chat.git(chat.arrived, "status", "--short"))).toBe("?? new/\n")
    expect(yield* Effect.promise(() => chat.git(join(chat.arrived, "new"), "status", "--short"))).toBe("?? b.txt\n")
  }),
)

it.live("the other branches with unpushed commits and every stash of the chat's repository move", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    const state = (directory: string) =>
      Effect.promise(async () => ({
        branches: await chat.git(directory, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"),
        stashes: await chat.git(directory, "stash", "list", "--format=%H %gs"),
        head: await chat.git(directory, "rev-parse", "HEAD"),
      }))
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "commit", "--quiet", "--allow-empty", "--message", "on main")
      await chat.git(app, "checkout", "--quiet", "-b", "other")
      await chat.git(app, "commit", "--quiet", "--allow-empty", "--message", "on other")
      await Chat.put(join(app, "a.txt"), "first stash\n")
      await chat.git(app, "stash", "push", "--quiet", "--message", "first")
      await Chat.put(join(app, "a.txt"), "second stash\n")
      await chat.git(app, "stash", "push", "--quiet", "--message", "second")
      await chat.git(app, "checkout", "--quiet", "--detach", "origin/main")
    })
    yield* chat.move()
    expect(yield* state(join(chat.arrived, "app"))).toEqual(yield* state(app))
  }),
)

it.live("a worktree of the owner's folder moves with its branch only, and the owner's repository does not change", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const owner = join(chat.root, "code/app")
    const app = join(chat.chat, "app")
    const references = () => chat.git(owner, "for-each-ref")
    const before = yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" }, owner)
      await chat.git(owner, "checkout", "--quiet", "-b", "private")
      await chat.git(owner, "commit", "--quiet", "--allow-empty", "--message", "of the owner")
      await Chat.put(join(owner, "a.txt"), "stash of the owner\n")
      await chat.git(owner, "stash", "--quiet")
      await mkdir(chat.chat, { recursive: true })
      await chat.git(owner, "worktree", "add", "--quiet", "-b", "chat", app, "main")
      await Chat.put(join(app, "b.txt"), "of the chat\n")
      await chat.git(app, "add", "--all")
      await chat.git(app, "commit", "--quiet", "--message", "of the chat")
      return references()
    })
    expect((yield* chat.hand.inspect({ folder: chat.chat })).repositories).toMatchObject([
      { path: "app", isWorktree: true, unpushedCommits: 1 },
    ])
    yield* chat.move()
    const there = join(chat.arrived, "app")
    expect(yield* Effect.promise(() => Chat.contents(there))).toEqual({ "a.txt": "one\n", "b.txt": "of the chat\n" })
    const commits = yield* Effect.promise(() =>
      chat.git(there, "cat-file", "--batch-all-objects", "--batch-check=%(objecttype) %(objectname)"),
    )
    expect(yield* Effect.promise(() => chat.git(there, "log", "--all", "--format=%s"))).toBe("of the chat\nfirst\n")
    expect(commits).not.toContain((yield* Effect.promise(() => chat.git(owner, "rev-parse", "private"))).trim())
    expect(commits).not.toContain((yield* Effect.promise(() => chat.git(owner, "rev-parse", "stash"))).trim())
    expect(yield* Effect.promise(references)).toBe(before)
  }),
)

it.live("a merge with conflicts arrives as edited files, and the pack says that the merge itself stayed", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    yield* Effect.promise(async () => {
      await chat.clone("app", { "a.txt": "one\n" })
      await chat.git(app, "checkout", "--quiet", "-b", "other")
      await Chat.put(join(app, "a.txt"), "theirs\n")
      await chat.git(app, "commit", "--quiet", "--all", "--message", "theirs")
      await chat.git(app, "checkout", "--quiet", "main")
      await Chat.put(join(app, "a.txt"), "ours\n")
      await chat.git(app, "commit", "--quiet", "--all", "--message", "ours")
      await chat.git(app, "merge", "other").catch(() => undefined)
    })
    const moved = yield* chat.move()
    expect(moved.packed.leftBehind).toEqual(["the unfinished merge of app"])
    expect(yield* Effect.promise(() => Chat.contents(chat.arrived))).toEqual({
      "app/a.txt": "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> other\n",
    })
    expect(yield* Effect.promise(() => chat.git(join(chat.arrived, "app"), "log", "--all", "--format=%s"))).toBe(
      "ours\ntheirs\nfirst\n",
    )
  }),
)

it.live("a submodule moves as a repository of its own", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const state = (folder: string) =>
      Effect.promise(async () => ({
        files: await Chat.contents(folder),
        status: await chat.git(folder, "status", "--short"),
        log: await chat.git(join(folder, "module"), "log", "--format=%H"),
      }))
    yield* Effect.promise(async () => {
      await chat.git(chat.chat, "init", "--quiet")
      await chat.clone("library", { "b.txt": "one\n" }, join(chat.root, "code/library"))
      await chat.git(chat.chat, "submodule", "add", "--quiet", "https://git.test/library.git", "module")
      await chat.git(join(chat.chat, "module"), "commit", "--quiet", "--allow-empty", "--message", "not pushed")
    })
    yield* chat.move()
    expect(yield* state(chat.arrived)).toEqual(yield* state(chat.chat))
  }),
)

it.live("a clone without the older commits moves the unpushed commits of two branches", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const app = join(chat.chat, "app")
    const commit = (directory: string, message: string) =>
      chat.git(directory, "commit", "--quiet", "--allow-empty", "--message", message)
    yield* Effect.promise(async () => {
      const other = await chat.clone("app", { "a.txt": "one\n" }, join(chat.root, "code/app"))
      await commit(other, "second")
      await chat.git(other, "branch", "side", "main~1")
      await chat.git(other, "checkout", "--quiet", "side")
      await commit(other, "side")
      await chat.git(other, "push", "--quiet", "origin", "main", "side")
      await chat.git(chat.chat, "clone", "--quiet", "--depth=1", "--no-single-branch", "https://git.test/app.git", app)
      await commit(app, "on main")
      await chat.git(app, "checkout", "--quiet", "side")
      await commit(app, "on side")
    })
    yield* chat.move()
    const log = (branch: string) =>
      Effect.promise(() => chat.git(join(chat.arrived, "app"), "log", "--format=%s", branch))
    expect(yield* log("main")).toBe("on main\nsecond\nfirst\n")
    expect(yield* log("side")).toBe("on side\nside\nfirst\n")
  }),
)
