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
  // oxlint-disable-next-line ren/no-comments -- `claude` answers an interrupt at once. OpenCode waits for that answer without a limit, also before the next turn of the chat.
  readonly interruptWithin: Duration.Duration
}

// oxlint-disable-next-line ren/no-comments -- How the SDK asks `claude` to end its answer, and how every answer to such a request begins. In the text of a message, these quotes are escaped.
const interrupts = '"subtype":"interrupt"'
const answers = '"type":"control_response"'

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
  private isClosed = false
  // oxlint-disable-next-line ren/no-comments -- An interrupt that the process did not answer yet, and what it wrote since.
  private asked: { written: string } | undefined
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
        if (new TextDecoder().decode(chunk).includes(interrupts)) this.expectAnswer()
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
      this.close()
      this.expectExit()
    }
    this.stdout = new Readable({
      read: () => {
        reader
          .then((open) => open?.read())
          .then((part) => {
            if (!part || part.done) return over()
            if (this.asked) {
              this.asked.written += new TextDecoder().decode(part.value)
              if (this.asked.written.includes(answers)) this.asked = undefined
            }
            if (!this.isClosed) this.stdout.push(part.value)
          }, over)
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

  // oxlint-disable-next-line ren/no-comments -- A process that is frozen gets no `killed`: nobody asked for its end, so a step that needs it is taken up again.
  private expectAnswer() {
    if (this.asked) return
    const asked = { written: "" }
    this.asked = asked
    setTimeout(() => {
      if (this.asked !== asked || this.hasExited) return
      this.started.then((process) => process.kill(constants.signals.SIGKILL)).catch(() => {})
      this.expectExit()
    }, Duration.toMillis(this.limits.interruptWithin))
  }

  private close() {
    if (this.isClosed) return
    this.isClosed = true
    this.stdout.push(null)
  }

  expectExit() {
    setTimeout(() => {
      this.close()
      this.end(-1)
    }, Duration.toMillis(this.limits.exitWithin))
  }

  end(code: number) {
    if (this.hasExited) return
    this.isOver = true
    this.hasExited = true
    this.exitCode = code
    this.emit("exit", code, null)
  }
}
