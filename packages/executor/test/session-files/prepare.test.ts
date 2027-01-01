import { expect, setDefaultTimeout } from "bun:test"
import { SessionFiles } from "@ren/schema/session-files"
import { Effect, Layer } from "effect"
import { existsSync } from "node:fs"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { testEffect } from "../lib/effect.js"
import { Chat } from "./chat.js"

const it = testEffect(Layer.empty)

setDefaultTimeout(30_000)

it.live("a second prepare, also after a git that was killed, fetches into the repository that is there", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const base = yield* Effect.promise(async () =>
      (await chat.git(await chat.clone("app", { "a.txt": "one\n" }), "rev-parse", "HEAD")).trim(),
    )
    const input = {
      folder: chat.arrived,
      moveId: SessionFiles.MoveID.make("smv_1"),
      repositories: [{ path: "tools/app", url: "https://git.test/app.git", base, head: base, branch: "main" }],
      variables: chat.variables,
    }
    yield* Effect.all([chat.hand.prepare(input), chat.hand.prepare(input)], { concurrency: "unbounded" })
    const git = join(`${chat.arrived}.incoming-smv_1`, "tools/app/.git")
    yield* Effect.promise(async () => {
      await Bun.write(join(git, "kept"), "")
      await Bun.write(join(git, "index.lock"), "")
      await Bun.write(join(git, "refs/remotes/origin/main.lock"), "")
    })
    yield* chat.hand.prepare(input)
    expect(existsSync(join(git, "kept"))).toBe(true)
    expect(existsSync(chat.arrived)).toBe(false)
  }),
)

it.live(
  "a repository that cannot be downloaded is named without its login, and its address and commit run no command",
  () =>
    Effect.gen(function* () {
      const chat = yield* Chat.make
      const refusedWith = (url: string, base: string | null = null) =>
        chat.hand
          .prepare({
            folder: chat.arrived,
            moveId: SessionFiles.MoveID.create(),
            repositories: [{ path: "app", url, base, head: null, branch: "main" }],
            variables: chat.variables,
          })
          .pipe(Effect.flip)
      const missing = yield* refusedWith(`https://ada:${chat.secret}@git.test/missing.git`)
      expect(missing).toMatchObject({ _tag: "RepositoryFailedError", path: "app", url: "https://git.test/missing.git" })
      expect(`${JSON.stringify(missing)} ${missing.message}`).not.toContain(chat.secret)
      const ran = join(chat.root, "ran")
      expect((yield* refusedWith(`ext::touch ${ran}`)).message).toBe("Its address is not one of a git server")
      expect((yield* refusedWith(join(chat.root, "remotes"))).message).toBe("Its address is not one of a git server")
      yield* Effect.promise(() => chat.clone("app", { "a.txt": "one\n" }))
      const option = yield* refusedWith("https://git.test/app.git", `--upload-pack=touch ${ran};git-upload-pack`)
      expect(existsSync(ran)).toBe(false)
      expect(option.message).toContain("is not the name of a commit")
    }),
)

it.live("a prepare deletes what an older move left, and refuses a repository outside the folder", () =>
  Effect.gen(function* () {
    const chat = yield* Chat.make
    const beside = (name: string) => join(chat.root, "new", name)
    yield* Effect.promise(() =>
      Promise.all(
        ["ses_1.incoming-smv_0", "ses_1.incoming-smv_0.pack", "ses_1.incoming-mail", "ses_12.incoming-smv_0"].map(
          (name) => Chat.put(join(beside(name), "a.txt"), "one\n"),
        ),
      ),
    )
    const refusedWith = (path: string) =>
      chat.hand
        .prepare({
          folder: chat.arrived,
          moveId: SessionFiles.MoveID.make("smv_1"),
          repositories: [{ path, url: "https://git.test/app.git", base: null, head: null, branch: "main" }],
        })
        .pipe(
          Effect.flip,
          Effect.map((error) => error.message),
        )
    expect([yield* refusedWith("../outside"), yield* refusedWith("app/.git/x")]).toEqual([
      '"../outside" was refused: it is not a path in the folder',
      '"app/.git/x" was refused: it is not a path in the folder',
    ])
    expect((yield* Effect.promise(() => readdir(join(chat.root, "new")))).toSorted()).toEqual([
      "ses_1.incoming-mail",
      "ses_1.incoming-smv_1",
      "ses_12.incoming-smv_0",
    ])
  }),
)
