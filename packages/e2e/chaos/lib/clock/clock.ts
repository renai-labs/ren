export * as Clock from "./clock.js"

import { closeSync, openSync, writeSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

export interface Instance {
  readonly entry: (main: string) => Promise<string>
  readonly jump: (ms: number) => void
  readonly dispose: () => Promise<void>
}

export const make = async (): Promise<Instance> => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "ren-chaos-clock-"))
  const file = path.join(folder, "offset")
  await Bun.write(file, new Uint8Array(new Float64Array(1).buffer))
  const state = { offset: 0 }
  return {
    entry: async (main) => {
      const entry = path.join(folder, `${path.basename(main, ".ts")}-${Bun.hash(main).toString(36)}.ts`)
      await Bun.write(
        entry,
        [
          `process.env.CHAOS_CLOCK_FILE = ${JSON.stringify(file)}`,
          `await import(${JSON.stringify(import.meta.resolve("./preload.ts"))})`,
          `await import(${JSON.stringify(main)})`,
          "",
        ].join("\n"),
      )
      return entry
    },
    jump: (ms) => {
      state.offset += ms
      const opened = openSync(file, "r+")
      writeSync(opened, new Uint8Array(new Float64Array([state.offset]).buffer))
      closeSync(opened)
    },
    dispose: () => rm(folder, { recursive: true, force: true }),
  }
}
