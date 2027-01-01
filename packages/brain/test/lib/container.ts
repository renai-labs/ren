export * as TestContainer from "./container.js"

import { Effect } from "effect"
import { spawn, type ChildProcess } from "node:child_process"
import { constants, copyFile, link, mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Readable, Writable } from "node:stream"
import { ClaudeAgent } from "../../src/harness/opencode/claude-agent.js"
import { ClaudeContainer } from "../../src/harness/opencode/claude-container.js"

// oxlint-disable-next-line ren/no-comments -- A container of a brain whose processes run on this machine. The program has a path of its own here, so an end of the left processes finds only those of this container.
export const make = Effect.fnUntraced(function* (options: { readonly program?: boolean } = {}) {
  const folder = yield* Effect.acquireRelease(
    Effect.promise(async () => {
      const made = await mkdtemp(join(tmpdir(), "ren-container-"))
      await Promise.all(["bin", "state", "work"].map((name) => mkdir(join(made, name))))
      if (options.program) {
        const from = ClaudeAgent.executable() ?? ""
        const to = join(made, "bin/claude")
        await link(from, to).catch(() => copyFile(from, to, constants.COPYFILE_FICLONE))
      }
      return made
    }),
    (made) => Effect.promise(() => rm(made, { recursive: true, force: true })),
  )
  const state = {
    running: false,
    labels: {} as Record<string, string>,
    image: "",
    images: { claude: "claude@sha256:one" },
    starts: 0,
    failStarts: 0,
    // oxlint-disable-next-line ren/no-comments -- What a container that is frozen or gone does: it cannot be destroyed, and it starts no process.
    refusesDestroy: false,
    startsNoProcess: false,
    destroys: 0,
    models: undefined as ClaudeContainer.Models | undefined,
    children: new Set<ChildProcess>(),
    seen: [] as Array<{ readonly command: ReadonlyArray<string>; readonly env: Readonly<Record<string, string>> }>,
  }
  const silent = new Set<ChildProcess>()
  const destroyed = { next: Promise.withResolvers<void>() }
  const proxy = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        fetch: (request) => {
          const url = new URL(request.url)
          return (
            state.models?.fetch(
              new Request(`http://${ClaudeContainer.modelHost}${url.pathname}${url.search}`, request),
            ) ?? new Response(null, { status: 502 })
          )
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  )
  const local = (text: string) =>
    text
      .replaceAll("/usr/local/bin/claude", join(folder, "bin/claude"))
      .replaceAll("/state", join(folder, "state"))
      .replaceAll(`http://${ClaudeContainer.modelHost}`, proxy.url.origin)
  const stop = () => {
    state.running = false
    state.models = undefined
    for (const child of state.children) child.kill("SIGKILL")
  }
  yield* Effect.addFinalizer(() => Effect.sync(stop))
  const machine: ClaudeContainer.Machine = {
    get running() {
      return state.running
    },
    get images() {
      return state.images
    },
    start: (input) => {
      state.starts++
      if (state.starts <= state.failStarts) return
      state.running = true
      state.labels = input.labels
      state.image = input.image
    },
    inspect: () => Promise.resolve(state.running ? { labels: state.labels, image: state.image } : null),
    monitor: () => Promise.reject(new Error("The image is broken")),
    setInactivityTimeout: () => Promise.resolve(),
    interceptOutboundHttp: (_address, models) => {
      state.models = models
      return Promise.resolve()
    },
    destroy: () => {
      state.destroys++
      if (state.refusesDestroy) return Promise.reject(new Error("The container does not stop"))
      stop()
      destroyed.next.resolve()
      return Promise.resolve()
    },
    exec: async (command, input) => {
      if (!state.running) throw new Error("The container is not running")
      if (state.startsNoProcess) return new Promise(() => {})
      const env = input.env ?? {}
      state.seen.push({ command, env })
      const [program = "", ...args] = command.map(local)
      const child = spawn(program, args, {
        cwd: join(folder, "work"),
        env: {
          PATH: process.env.PATH,
          ...Object.fromEntries(Object.entries(env).map((each) => [each[0], local(each[1])])),
        },
        stdio: ["pipe", "pipe", "ignore"],
      })
      state.children.add(child)
      const exitCode = new Promise<number>((resolve, reject) => {
        child.once("error", reject)
        child.once("exit", (code) => {
          state.children.delete(child)
          if (!silent.has(child)) resolve(code ?? 137)
        })
      })
      if (input.stdout === "ignore") child.stdout.resume()
      return {
        stdin: Writable.toWeb(child.stdin),
        stdout: input.stdout === "ignore" ? null : Readable.toWeb(child.stdout),
        exitCode,
        kill: (signal = 15) => void child.kill(signal),
      }
    },
  }
  return {
    machine,
    state,
    crash: stop,
    // oxlint-disable-next-line ren/no-comments -- From now on, the processes that run never report their exit.
    silence: () => {
      for (const child of state.children) silent.add(child)
    },
    destroyed: Effect.promise(() => destroyed.next.promise),
  }
})
