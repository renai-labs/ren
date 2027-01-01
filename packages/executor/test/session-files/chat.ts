export * as Chat from "./chat.js"

import { BunServices } from "@effect/platform-bun"
import { SessionFiles } from "@ren/schema/session-files"
import { type Duration, Effect, Struct } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { SessionFilesHand } from "../../src/session-files/session-files-hand.js"

const secret = "a-secret-signature"

// oxlint-disable-next-line ren/no-comments -- /usr/bin/git of a Mac looks for the real git at each start. This folder has the real one.
const gitFolder = Bun.spawnSync(["git", "--exec-path"]).stdout.toString().trim()

export const make = Effect.gen(function* () {
  const root = yield* Effect.acquireRelease(
    Effect.promise(async () => realpath(await mkdtemp(join(tmpdir(), "ren-session-files-")))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  )
  // oxlint-disable-next-line ren/no-comments -- git.test stands for GitHub: git reads its address as the folder of bare repositories.
  const variables = {
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: `url.file://${root}/remotes/.insteadOf`,
    GIT_CONFIG_VALUE_0: "https://git.test/",
    GIT_CONFIG_KEY_1: `url.file://${root}/remotes/.insteadOf`,
    GIT_CONFIG_VALUE_1: "git@git.test:",
  }
  const home = {
    PATH: `${gitFolder}:${process.env.PATH ?? ""}`,
    HOME: join(root, "home"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Ada",
    GIT_AUTHOR_EMAIL: "ada@example.com",
    GIT_COMMITTER_NAME: "Ada",
    GIT_COMMITTER_EMAIL: "ada@example.com",
  }
  yield* Effect.promise(() =>
    put(join(root, "home/.gitconfig"), '[init]\n\tdefaultBranch = main\n[protocol "file"]\n\tallow = always\n'),
  )
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  const git = async (directory: string, ...args: ReadonlyArray<string>) => {
    await mkdir(directory, { recursive: true })
    const child = Bun.spawn(["git", ...args], {
      cwd: directory,
      env: { ...home, ...variables },
      stdout: "pipe",
      stderr: "pipe",
    })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    if (exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`)
    return stdout
  }

  const storage = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const objects = new Map<string, Uint8Array<ArrayBuffer>>()
      const requests: Array<string> = []
      const answer: { with: ((request: Request) => Promise<Response> | Response) | undefined } = { with: undefined }
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        maxRequestBodySize: 1_000_000_000,
        fetch: async (request) => {
          const key = new URL(request.url).pathname
          requests.push(`${request.method} ${key}`)
          if (answer.with) return answer.with(request)
          if (request.method === "PUT") {
            if (!request.headers.get("content-length")) return new Response("length required", { status: 411 })
            objects.set(key, await request.bytes())
            return new Response()
          }
          const found = objects.get(key)
          return found ? new Response(found) : new Response("missing", { status: 404 })
        },
      })
      return {
        server,
        objects,
        requests,
        answer,
        link: { url: `http://127.0.0.1:${server.port}/pack.tar.gz?signature=${secret}` },
      }
    }),
    (served) => Effect.promise(() => served.server.stop(true)),
  )

  const handWith = (own: {
    readonly PATH?: string
    readonly maxUnpackedBytes?: number
    readonly searchFor?: Duration.Duration
  }) =>
    SessionFilesHand.make({
      spawner,
      variables: () => ({ ...home, ...(own.PATH && { PATH: own.PATH }) }),
      ...Struct.omit(own, ["PATH"]),
    })
  const hand = handWith({})
  const chat = join(root, "old/ses_1")
  const arrived = join(root, "new/ses_1")
  const pack = { folder: chat, link: storage.link, maxBytes: 500_000_000, withinMs: 300_000 }
  const move = Effect.fnUntraced(function* (whileItWorks: () => Promise<unknown> = () => Promise.resolve()) {
    const moveId = SessionFiles.MoveID.create()
    const inspection = yield* hand.inspect({ folder: chat })
    yield* hand.prepare({ folder: arrived, moveId, repositories: inspection.repositories, variables })
    yield* Effect.promise(whileItWorks)
    const packed = yield* hand.pack(pack)
    yield* hand.prepare({ folder: arrived, moveId, repositories: packed.repositories, variables })
    const unpacked = yield* hand.unpack({ folder: arrived, moveId, link: storage.link, withinMs: 300_000 })
    return { packed, unpacked }
  })

  // oxlint-disable-next-line ren/no-comments -- A repository on the remote with one commit, and the chat's clone of it.
  const clone = async (name: string, files: Readonly<Record<string, string>>, directory = join(chat, name)) => {
    const remote = join(root, "remotes", `${name}.git`)
    await git(remote, "init", "--quiet", "--bare")
    await git(dirname(directory), "clone", "--quiet", `https://git.test/${name}.git`, directory)
    await Promise.all(Object.entries(files).map(([path, text]) => put(join(directory, path), text)))
    await git(directory, "add", "--all")
    await git(directory, "commit", "--quiet", "--message", "first")
    await git(directory, "push", "--quiet")
    return directory
  }

  return { root, chat, arrived, git, clone, storage, hand, handWith, pack, move, variables, secret }
}).pipe(Effect.provide(BunServices.layer))

export const put = async (path: string, text: string) => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

// oxlint-disable-next-line ren/no-comments -- Every file and link below a folder, without what git and Ren keep for themselves.
export const contents = async (folder: string) => {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  const read = entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !/\/\.git(?:\/|$)/u.test(path) && !path.endsWith("/.ren/moved.json"))
    .map(async (path) => {
      const stats = await lstat(path)
      const executable = stats.mode & 0o100 ? " (executable)" : ""
      return [
        path.slice(folder.length + 1),
        stats.isSymbolicLink() ? `-> ${await readlink(path)}` : `${await readFile(path, "utf8")}${executable}`,
      ] as const
    })
  return Object.fromEntries((await Promise.all(read)).toSorted((one, other) => one[0].localeCompare(other[0])))
}
