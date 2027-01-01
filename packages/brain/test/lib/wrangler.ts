export * as Wrangler from "./wrangler.js"

import fs from "fs/promises"
import os from "os"
import path from "path"

const brain = path.resolve(import.meta.dir, "../..")

export interface Instance {
  readonly url: string
  readonly start: () => Promise<void>
  readonly kill: () => Promise<void>
  readonly logs: () => Promise<string>
  readonly dispose: () => Promise<void>
  readonly restart: (vars: Readonly<Record<string, string>>, main?: string) => Promise<void>
  readonly crash: () => Promise<void>
  readonly loseStorage: () => Promise<void>
  readonly pid: () => number | undefined
}

export const make = async (
  vars: Readonly<Record<string, string>>,
  main = "src/durable-object/worker.ts",
  options: { readonly containers?: boolean } = {},
): Promise<Instance> => {
  // oxlint-disable-next-line ren/no-comments -- Wrangler leaves the containers of its network running when it ends.
  const helpers = () =>
    options.containers
      ? new TextDecoder()
          .decode(Bun.spawnSync(["docker", "ps", "-aq", "--filter", "name=workerd-ren-brain-BrainObject-"]).stdout)
          .split("\n")
          .filter(Boolean)
      : []
  const others = new Set(helpers())
  const project = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "ren-wrangler-")))
  const config = await Bun.file(path.join(brain, "wrangler.jsonc")).text()
  const configure = async (nextVars: Readonly<Record<string, string>>, nextMain: string) => {
    await Bun.write(
      path.join(project, "wrangler.jsonc"),
      config
        .replace('"src/durable-object/worker.ts"', JSON.stringify(path.join(brain, nextMain)))
        .replaceAll('"./src/', JSON.stringify(`${brain}/src/`).slice(0, -1))
        .replace('"./cloudflare/', JSON.stringify(`${brain}/cloudflare/`).slice(0, -1)),
    )
    await Bun.write(
      path.join(project, ".dev.vars"),
      Object.entries(nextVars)
        .map((entry) => `${entry[0]}='${entry[1]}'`)
        .join("\n"),
    )
  }
  await configure(vars, main)
  const socket = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const url = `http://127.0.0.1:${socket.port}`
  const port = String(socket.port)
  await socket.stop(true)
  const state: { child: ReturnType<typeof Bun.spawn> | undefined; output: string; drained: Promise<void> | undefined } =
    {
      child: undefined,
      output: "",
      drained: undefined,
    }
  const kill = async () => {
    if (!state.child) return
    state.child.kill("SIGTERM")
    await state.child.exited
    await state.drained
    state.child = undefined
  }
  const dispose = async () => {
    await kill()
    const own = helpers().filter((id) => !others.has(id))
    if (own.length > 0) Bun.spawnSync(["docker", "rm", "-f", ...own])
    await fs.rm(project, { recursive: true, force: true })
  }
  const start = async () => {
    state.output = ""
    const child = Bun.spawn(
      [
        "node",
        path.join(brain, "node_modules/wrangler/wrangler-dist/cli.js"),
        "dev",
        "--config",
        path.join(project, "wrangler.jsonc"),
        "--local",
        // oxlint-disable-next-line ren/no-comments -- With containers, Wrangler builds the image for `claude`, which needs Docker.
        `--enable-containers=${options.containers ?? false}`,
        "--ip",
        "127.0.0.1",
        "--port",
        port,
        "--inspector-port",
        "0",
        "--persist-to",
        path.join(project, "state"),
      ],
      {
        cwd: brain,
        env: { ...process.env, WRANGLER_SEND_METRICS: "false", BROWSER: "none" },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    state.child = child
    state.drained = Promise.all(
      [child.stdout, child.stderr].map(async (stream) => {
        await stream.pipeTo(
          new WritableStream({
            write: (chunk) => {
              state.output += new TextDecoder().decode(chunk)
            },
          }),
        )
      }),
    ).then(() => undefined)
    const deadline = Date.now() + 120_000
    const ready = async (): Promise<void> => {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) }).catch(() => undefined)
      if (response?.status === 401) return
      if (response && response.status >= 500) {
        state.output += await response.text()
        await dispose()
        throw new Error(`Wrangler failed to serve ${url}\n${state.output}`)
      }
      if (child.exitCode !== null || Date.now() >= deadline) {
        await dispose()
        throw new Error(`Wrangler failed to serve ${url}\n${state.output}`)
      }
      await Bun.sleep(100)
      return ready()
    }
    await ready()
  }
  const crash = async () => {
    const child = state.child
    if (!child) return
    const descendants = (pid: number): ReadonlyArray<number> => {
      const children = new TextDecoder()
        .decode(Bun.spawnSync(["pgrep", "-P", String(pid)]).stdout)
        .split("\n")
        .filter(Boolean)
        .map(Number)
      return [...children, ...children.flatMap(descendants)]
    }
    for (const pid of [child.pid, ...descendants(child.pid)]) Bun.spawnSync(["kill", "-KILL", String(pid)])
    await child.exited
    await state.drained
    state.child = undefined
  }
  await start()
  return {
    url,
    pid: () => state.child?.pid,
    start,
    kill,
    logs: async () =>
      [
        state.output,
        ...helpers()
          .filter((id) => !others.has(id))
          .map((id) => {
            const logs = Bun.spawnSync(["docker", "logs", "--tail", "50", id])
            return `container ${id}\n${logs.stdout.toString()}${logs.stderr.toString()}`
          }),
      ].join("\n"),
    dispose,
    restart: async (nextVars, nextMain = main) => {
      await kill()
      await configure(nextVars, nextMain)
      await start()
    },
    crash,
    loseStorage: async () => {
      await crash()
      await fs.rm(path.join(project, "state"), { recursive: true, force: true })
      await start()
    },
  }
}
