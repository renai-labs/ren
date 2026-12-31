export * as Computer from "./computer.js"

import { Context, Effect } from "effect"
import { constants } from "node:fs"
import { access, readdir, readFile, statfs } from "node:fs/promises"
import { totalmem } from "node:os"

export interface Output {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

export interface Interface {
  readonly os: string
  readonly arch: string
  readonly memoryBytes: number
  // oxlint-disable-next-line ren/no-comments -- A program that does not start has an exit code too: 127, as in a shell.
  readonly run: (command: ReadonlyArray<string>, variables: Readonly<Record<string, string>>) => Effect.Effect<Output>
  // oxlint-disable-next-line ren/no-comments -- Empty for a file or a folder that is not there.
  readonly read: (path: string) => Effect.Effect<string>
  readonly names: (folder: string) => Effect.Effect<ReadonlyArray<string>>
  readonly exists: (path: string) => Effect.Effect<boolean>
  readonly canWrite: (path: string) => Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- Undefined when the system does not say it.
  readonly freeDiskBytes: (folder: string) => Effect.Effect<number | undefined>
}

const notStarted = 127

const can = (path: string, mode: number) =>
  Effect.promise(() =>
    access(path, mode).then(
      () => true,
      () => false,
    ),
  )

// oxlint-disable-next-line ren/no-comments -- An interruption kills the command and does not wait for its end: a command that hangs in the system can ignore even SIGKILL.
const run: Interface["run"] = (command, variables) =>
  Effect.tryPromise(async (signal) => {
    const child = Bun.spawn([...command], {
      env: variables,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      signal,
      killSignal: "SIGKILL",
    })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { exitCode, stdout, stderr }
  }).pipe(Effect.catch((error) => Effect.succeed({ exitCode: notStarted, stdout: "", stderr: String(error.cause) })))

// oxlint-disable-next-line ren/no-comments -- The computer that this executor runs on. A test gives another one, such as a Mac.
export const Service = Context.Reference<Interface>("@ren/executor/Computer", {
  defaultValue: () => ({
    os: process.platform,
    arch: process.arch,
    memoryBytes: totalmem(),
    run,
    read: (path) => Effect.promise(() => readFile(path, "utf8").catch(() => "")),
    names: (folder) => Effect.promise(() => readdir(folder).catch(() => [])),
    exists: (path) => can(path, constants.F_OK),
    canWrite: (path) => can(path, constants.R_OK | constants.W_OK),
    freeDiskBytes: (folder) =>
      Effect.promise(() =>
        statfs(folder).then(
          (disk) => disk.bavail * disk.bsize,
          () => undefined,
        ),
      ),
  }),
})
