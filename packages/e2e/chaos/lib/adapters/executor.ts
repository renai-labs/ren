export * as ExecutorAdapter from "./executor.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { HandToken } from "@ren/hand-api/hand-token"
import { Signature } from "@ren/schema/signature"
import { Image, TestHand } from "@ren/executor/testing"
import { EgressHarness } from "@ren/server/testing"
import type { Brain } from "@ren/schema/brain"
import { Machine } from "@ren/schema/machine"
import { Effect, Schema } from "effect"
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Process } from "../process.js"
import { Wait } from "../wait.js"

export const publicKeys = Schema.encodeSync(Signature.PublicKeys)([TestHand.keys.publicKey])

export const token = (machine: Machine.ID, brain: Brain.ID, lifetimeMs = 600_000, generation = 1) => {
  const now = Date.now()
  return Effect.runPromise(
    Signature.sign(
      TestHand.keys.privateKey,
      HandToken.payload({
        machine,
        brain,
        generation,
        brainGeneration: 1,
        iat: Math.floor(now / 1000),
        exp: Math.floor((now + lifetimeMs) / 1000),
      }),
    ),
  )
}

export const access = (options: Parameters<typeof TestHand.access>[0]) => Effect.runPromise(TestHand.access(options))

export const mainPath = path.resolve(
  path.dirname(Bun.resolveSync("@ren/executor/testing", import.meta.dir)),
  "../../src/main.ts",
)

const logs = path.resolve(import.meta.dir, "../../../.runs", new Date().toISOString().replaceAll(/[:.]/g, "-"))

interface Observation {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

export interface Instance {
  readonly url: () => string
  readonly machineId: Machine.ID
  readonly workspace: string
  readonly restart: () => Promise<void>
  readonly replace: (machineId?: Machine.ID) => Promise<void>
  readonly freeze: () => Promise<void>
  readonly thaw: () => Promise<void>
  readonly dispose: () => Promise<void>
  readonly observe: (command: ReadonlyArray<string>) => Promise<Observation>
}

export interface Container extends Instance {
  readonly generation: number
  readonly asRoot: (command: ReadonlyArray<string>) => Promise<Observation>
  readonly memoryBytes: () => Promise<number>
}

const run = async (command: ReadonlyArray<string>, cwd?: string): Promise<Observation> => {
  const child = Bun.spawn([...command], { ...(cwd !== undefined && { cwd }), stdout: "pipe", stderr: "pipe" })
  const output = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { stdout: output[0], stderr: output[1], exitCode: output[2] }
}

const ready = (url: string, alive: () => boolean, ms = 30_000) =>
  Wait.until(`the executor at ${url} to serve`, ms, async () => {
    if (!alive()) throw new Error(`the executor at ${url} exited before it served a request`)
    const response = await fetch(`${url}/v1/rpc`, { method: "POST", signal: AbortSignal.timeout(1_000) }).catch(
      () => undefined,
    )
    return response?.status === 401 ? true : undefined
  })

export const localProcess = async (options: {
  readonly label: string
  readonly machineId?: Machine.ID
  readonly entry?: string
}): Promise<Instance> => {
  const machineId = options.machineId ?? Machine.ID.create()
  const workspace = await realpath(await mkdtemp(path.join(os.tmpdir(), "ren-chaos-workspace-")))
  await mkdir(logs, { recursive: true })
  const state: { port: number; starts: number; child: ReturnType<typeof Bun.spawn> | undefined } = {
    port: EgressHarness.freePort(),
    starts: 0,
    child: undefined,
  }
  const halt = async () => {
    const child = state.child
    if (!child) return
    Process.killTree(child.pid)
    await child.exited
    state.child = undefined
  }
  const start = async () => {
    state.starts += 1
    const log = Bun.file(path.join(logs, `executor-${options.label}-${state.starts}.log`))
    const child = Bun.spawn(["bun", options.entry ?? mainPath], {
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: workspace,
        TMPDIR: os.tmpdir(),
        PORT: String(state.port),
        ...ExecutorVariables.make(machineId, [TestHand.keys.publicKey]),
        EXECUTOR_WORKSPACE: workspace,
      },
      stdin: "ignore",
      stdout: log,
      stderr: log,
    })
    state.child = child
    await ready(`http://127.0.0.1:${state.port}`, () => child.exitCode === null)
  }
  const signal = (name: "STOP" | "CONT") => {
    const child = state.child
    if (!child) return Promise.resolve()
    for (const member of [child.pid, ...Process.childPids(child.pid)])
      Bun.spawnSync(["kill", `-${name}`, String(member)], { stderr: "ignore" })
    return Promise.resolve()
  }
  const dispose = async () => {
    await halt()
    await rm(workspace, { recursive: true, force: true })
  }
  const forget = Process.onInterrupt(dispose)
  await start().catch(async (error: unknown) => {
    forget()
    await dispose()
    throw error
  })
  return {
    url: () => `http://127.0.0.1:${state.port}`,
    machineId,
    workspace,
    restart: async () => {
      await halt()
      await start()
    },
    replace: async () => {
      await halt()
      state.port = EgressHarness.freePort()
      await start()
    },
    freeze: () => signal("STOP"),
    thaw: () => signal("CONT"),
    dispose: async () => {
      forget()
      await dispose()
    },
    observe: (command) => run(command, workspace),
  }
}

const docker = async (args: ReadonlyArray<string>) => {
  const output = await run(["docker", ...args])
  if (output.exitCode !== 0) throw new Error(`docker ${args[0] ?? ""} exited with ${output.exitCode}: ${output.stderr}`)
  return output.stdout.trim()
}

export const dockerContainer = async (options: {
  readonly label: string
  readonly machineId?: Machine.ID
}): Promise<Container> => {
  const tag = await Image.build()
  const state = { container: "", url: "", machineId: options.machineId ?? Machine.ID.create(), generation: 1 }
  const published = async () => {
    const hostPort = await Wait.until(`docker to publish the executor port for ${options.label}`, 10_000, async () => {
      const output = await run(["docker", "port", state.container, `${HandApi.port}/tcp`])
      return /:(\d+)$/m.exec(output.stdout.trim())?.[1]
    })
    state.url = `http://127.0.0.1:${hostPort}`
    const container = state.container
    await ready(
      state.url,
      () =>
        Bun.spawnSync(["docker", "inspect", "--format", "{{.State.Running}}", container]).stdout.toString().trim() ===
        "true",
      60_000,
    )
  }
  const start = async () => {
    state.container = await docker([
      "run",
      "--detach",
      "--name",
      `ren-chaos-executor-${crypto.randomUUID()}`,
      "--init",
      "--label",
      `ren.chaos=${options.label}`,
      "--publish",
      `127.0.0.1::${HandApi.port}`,
      "--memory",
      "512m",
      "--cpus",
      "1",
      "--pids-limit",
      "256",
      "--tmpfs",
      `/workspace:rw,size=${64 * 1024 * 1024},mode=1777`,
      ...Object.entries(
        ExecutorVariables.make(state.machineId, [TestHand.keys.publicKey], { generation: state.generation }),
      ).flatMap(([name, value]) => ["--env", `${name}=${value}`]),
      tag,
    ])
    await published()
  }
  const remove = async () => {
    if (state.container) await docker(["rm", "--force", state.container])
    state.container = ""
  }
  const forget = Process.onInterrupt(remove)
  await start().catch(async (error: unknown) => {
    forget()
    await remove()
    throw error
  })
  return {
    url: () => state.url,
    get machineId() {
      return state.machineId
    },
    get generation() {
      return state.generation
    },
    workspace: "/workspace",
    restart: async () => {
      await docker(["restart", "--time", "0", state.container])
      await published()
    },
    replace: async (machineId) => {
      await remove()
      state.generation = machineId && machineId !== state.machineId ? 1 : state.generation + 1
      if (machineId) state.machineId = machineId
      await start()
    },
    freeze: () => docker(["pause", state.container]).then(() => undefined),
    thaw: () => docker(["unpause", state.container]).then(() => undefined),
    dispose: async () => {
      forget()
      await remove()
    },
    observe: (command) => run(["docker", "exec", "--workdir", "/workspace", state.container, ...command]),
    asRoot: (command) => run(["docker", "exec", "--user", "root", state.container, ...command]),
    memoryBytes: async () => {
      const usage = await docker(["stats", "--no-stream", "--format", "{{.MemUsage}}", state.container])
      const found = /^([\d.]+)\s*([KMG]i?B)/.exec(usage.trim())
      const scale: Readonly<Record<string, number>> = {
        KiB: 1024,
        MiB: 1024 ** 2,
        GiB: 1024 ** 3,
        kB: 1e3,
        MB: 1e6,
        GB: 1e9,
      }
      return found ? Number(found[1]) * (scale[found[2] ?? ""] ?? 1) : Number.NaN
    },
  }
}
