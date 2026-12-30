export * as ContainerProcess from "./container-process.js"

import type { SpawnedProcess, SpawnOptions } from "@anthropic-ai/claude-agent-sdk"
import { Duration, Predicate, Record } from "effect"
import { EventEmitter } from "node:events"
import { constants } from "node:os"
import { Readable, Writable } from "node:stream"

export interface Running {
  readonly stdin: WritableStream<Uint8Array> | null
  readonly stdout: ReadableStream<Uint8Array> | null
  readonly exitCode: Promise<number>
  kill(signal?: number): void
}

export interface Executor {
  exec(
    command: Array<string>,
    options: {
      cwd?: string
      env?: Record<string, string>
      stdin?: "pipe"
      stdout?: "pipe" | "ignore"
      stderr?: "pipe" | "ignore"
    },
  ): Promise<Running>
}

export interface Limits {
  // oxlint-disable-next-line ren/no-comments -- A frozen container answers nothing for minutes.
  readonly execWithin: Duration.Duration
  // oxlint-disable-next-line ren/no-comments -- A container that is gone ends the output of its processes, and never reports their exit.
  readonly exitWithin: Duration.Duration
}

export const within = async <A>(limit: Duration.Duration, promise: Promise<A>): Promise<A> => {
  const late = Promise.withResolvers<never>()
  const timer = setTimeout(
    () => late.reject(new Error(`The container did not answer within ${Duration.format(limit)}`)),
    Duration.toMillis(limit),
  )
  return Promise.race([promise, late.promise]).finally(() => clearTimeout(timer))
}

// oxlint-disable-next-line ren/no-comments -- A process in the container that looks to the SDK like a child process of Node.
export class Process extends EventEmitter implements SpawnedProcess {
  killed = false
  hasExited = false
  exitCode: number | null = null
  // oxlint-disable-next-line ren/no-comments -- Its output has ended. The container can report the exit much later, or never when the container is gone.
  isOver = false
  readonly stdin: Writable
  readonly stdout: Readable
  readonly started: Promise<Running>
  readonly limits: Limits

  constructor(container: Executor, options: SpawnOptions, limits: Limits) {
    super()
    this.limits = limits
    const asked = container.exec([options.command, ...options.args], {
      stdin: "pipe",
      stderr: "ignore",
      env: Record.filter(options.env, Predicate.isString),
      ...(options.cwd && { cwd: options.cwd }),
    })
    const started = within(limits.execWithin, asked)
    // oxlint-disable-next-line ren/no-comments -- One that starts after its time has no reader any more.
    started.catch(() => asked.then((process) => process.kill(constants.signals.SIGKILL)).catch(() => {}))
    this.started = started
    const writer = started.then((process) => process.stdin?.getWriter())
    const reader = started.then((process) => process.stdout?.getReader())
    this.stdin = new Writable({
      write: (chunk: Uint8Array, _encoding, done) => {
        writer.then((open) => open?.write(new Uint8Array(chunk))).then(() => done(), done)
      },
      final: (done) => {
        writer
          .then((open) => open?.close())
          .then(
            () => done(),
            () => done(),
          )
      },
    })
    // oxlint-disable-next-line ren/no-comments -- A process that did not start: its exit tells it.
    writer.catch(() => {})
    reader.catch(() => {})
    // oxlint-disable-next-line ren/no-comments -- A write to a process that has ended. The SDK learns that from the exit.
    this.stdin.on("error", () => {})
    const over = () => {
      this.isOver = true
      this.stdout.push(null)
      this.expectExit()
    }
    this.stdout = new Readable({
      read: () => {
        reader
          .then((open) => open?.read())
          .then((part) => (part && !part.done ? void this.stdout.push(part.value) : over()), over)
      },
    })
    options.signal.addEventListener("abort", () => this.kill("SIGKILL"))
    started
      .then((process) => process.exitCode)
      .then(
        (code) => this.end(code),
        () => this.end(-1),
      )
  }

  kill(signal: NodeJS.Signals) {
    if (this.hasExited) return false
    this.killed = true
    this.started.then((process) => process.kill(constants.signals[signal])).catch(() => {})
    if (signal === "SIGKILL") this.expectExit()
    return true
  }

  expectExit() {
    setTimeout(() => this.end(-1), Duration.toMillis(this.limits.exitWithin))
  }

  end(code: number) {
    if (this.hasExited) return
    this.isOver = true
    this.hasExited = true
    this.exitCode = code
    this.emit("exit", code, null)
  }
}
