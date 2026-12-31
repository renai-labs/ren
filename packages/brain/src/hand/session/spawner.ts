export * as HandSpawner from "./spawner.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { HandClient } from "@ren/hand-api/hand-client"
import type { Signal } from "@ren/hand-api/signal"
import type { Credential } from "@ren/schema/credential"
import type { Session } from "@ren/schema/session"
import {
  Cause,
  Clock,
  Deferred,
  Duration,
  Effect,
  Exit,
  PlatformError,
  Predicate,
  Queue,
  Record,
  Redacted,
  Ref,
  Schedule,
  Schema,
  Sink,
  Stream,
  Struct,
} from "effect"
import { ChildProcessSpawner } from "effect/process"
import { HandConnections } from "../connections.js"
import { HandError } from "../error.js"

const lostNotice = (bytes: number) =>
  new TextEncoder().encode(`\n[device reconnected: ${bytes} bytes of output were lost]\n`)

const reconnectAfter = Duration.seconds(1)

const stdinRetryAfter = Duration.millis(50)

const posixShells = new Set(["sh", "bash", "zsh", "dash", "ksh"])

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1)

export const commandToRun = (command: string, args: ReadonlyArray<string>, shells: ReadonlyArray<string> = []) => {
  const isShellScript = args.at(0) === "-c" && posixShells.has(baseName(command))
  if (!isShellScript || shells.some((shell) => baseName(shell) === baseName(command))) return command
  return shells.at(0) ?? command
}

class OutputDropped extends Schema.TaggedError<OutputDropped>()("HandSpawner.OutputDropped", {
  message: Schema.String,
}) {}

const childProcessError = (method: string) => (error: unknown) => {
  const cause = HandConnections.failureOf(error) ?? error
  const message = cause instanceof Error ? cause.message : String(cause)
  return PlatformError.systemError({
    _tag: "Unknown",
    module: "ChildProcess",
    method,
    description:
      cause instanceof HandApi.SpawnFailedError
        ? `${message}. The command did not run. Check the executable and working directory before trying again.`
        : message,
    cause,
  })
}

export const spawnError = (error: unknown) => {
  const failure = HandConnections.failureOf(error)
  return childProcessError("spawn")(failure ? HandError.notStarted(failure) : error)
}

// oxlint-disable-next-line ren/no-comments -- The command runs already: what the relay says about a later call says nothing about the command.
const errorAfterSpawn = (method: string) => (error: unknown) =>
  childProcessError(method)(
    HandClient.refusalOf(error) ? HandError.failed("lineDropped", "The connection to the device dropped.") : error,
  )

// oxlint-disable-next-line ren/no-comments -- Why a command that ran gives no exit code.
const lossOf = (error: unknown) => {
  if (error instanceof HandApi.ProcessNotFoundError)
    return error.contactLost
      ? HandError.failed("contactLost", "The command was stopped because Ren lost contact for 30 s.")
      : HandError.failed("executorRestarted", "The device's worker restarted. The command was stopped.")
  const failure = HandConnections.failureOf(error)
  if (failure?.code === "replaced") return failure
  return HandError.failed(
    "lineDropped",
    failure?.code === "clockWrong" ? failure.what : "The connection to the device was lost.",
  )
}

export type KilledBySignal = (signal: Signal.Name) => unknown

export interface SpawnOptions {
  readonly variables?: Readonly<Record<string, string>>
  readonly decryptList?: Credential.DecryptList
  readonly sessionID?: Session.ID
  // oxlint-disable-next-line ren/no-comments -- The device went away while the command ran. OpenCode keeps only the text of it.
  readonly onLost?: (failure: HandError.Failed) => Effect.Effect<void>
}

export const make = (
  connection: HandConnections.Connection,
  killedBySignal: KilledBySignal,
  options: SpawnOptions = {},
) =>
  ChildProcessSpawner.make(
    Effect.fn("HandSpawner.spawn")(function* (command) {
      if (command._tag === "PipedCommand") {
        const cause = HandError.failed("pipedCommand", "The device can't start separate commands as a pipeline.")
        return yield* PlatformError.badArgument({
          module: "ChildProcess",
          method: "spawn",
          description: cause.message,
          cause,
        })
      }
      const executor = connection.client
      const stdin = command.options.stdin
      const stdinConfig =
        typeof stdin === "object" && !Stream.isStream(stdin) ? stdin : { stream: stdin, endOnDone: true }
      const stdinStream = Stream.isStream(stdinConfig.stream) ? stdinConfig.stream : undefined
      const hasStdin = Boolean(stdinStream) || !stdinConfig.stream || stdinConfig.stream === "pipe"
      const shouldEndStdin = stdinConfig.endOnDone !== false
      const args = command.args.map((arg) => (Redacted.isRedacted(arg) ? Redacted.value(arg) : arg))
      const remoteProcess = yield* executor["process.spawn"]({
        command: commandToRun(command.command, args, connection.hello.shells),
        arguments: args,
        hasStdin,
        variables: { ...options.variables, ...Record.filter(command.options.env ?? {}, Predicate.isString) },
        ...(command.options.cwd && { directory: command.options.cwd }),
        ...(Predicate.isNotUndefined(command.options.shell) && { shell: command.options.shell }),
        ...Struct.pick(options, ["decryptList", "sessionID"]),
      }).pipe(Effect.mapError(spawnError))
      const writeStdin = (bytes: Uint8Array, options: { readonly end: boolean }) =>
        executor["process.write"]({ id: remoteProcess.id, data: bytes, end: options.end }).pipe(
          Effect.retry({
            while: (error) => error._tag === "StdinFullError",
            schedule: Schedule.spaced(stdinRetryAfter),
          }),
          Effect.mapError(errorAfterSpawn("stdin")),
        )
      const stdoutChunks = yield* Queue.unbounded<Uint8Array, Cause.Done>()
      const stderrChunks = yield* Queue.unbounded<Uint8Array, Cause.Done>()
      const exitResult = yield* Deferred.make<ChildProcessSpawner.ExitCode, PlatformError.PlatformError>()
      const exitReported = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() =>
        Deferred.isDone(exitReported).pipe(
          Effect.flatMap((hasExited) =>
            hasExited
              ? Effect.void
              : executor["process.kill"]({ id: remoteProcess.id, signal: "SIGKILL" }).pipe(Effect.ignore),
          ),
        ),
      )
      yield* executor["process.heartbeat"]({ id: remoteProcess.id }).pipe(
        Effect.ignore,
        Effect.repeat(Schedule.spaced(HandApi.pingEvery)),
        Effect.raceFirst(Deferred.await(exitReported)),
        Effect.withErrorReporting,
        Effect.forkScoped,
      )
      const position = yield* Ref.make(0)
      const lastContactAtMs = yield* Ref.make(yield* Clock.currentTimeMillis)
      const commandScope = yield* Effect.scope
      const receive = Effect.fnUntraced(function* (event: HandApi.ProcessEvent) {
        yield* Ref.set(lastContactAtMs, yield* Clock.currentTimeMillis)
        if (event.type === "ping") return
        if (event.type === "skip") {
          const reached = yield* Ref.get(position)
          if (event.offset > reached) yield* Queue.offer(stderrChunks, lostNotice(event.offset - reached))
          const end = event.offset + event.length
          if (end <= reached) return
          yield* Ref.set(position, end)
          return
        }
        if (event.type === "exit") {
          yield* Deferred.succeed(exitReported, undefined)
          yield* event.signal
            ? Deferred.fail(exitResult, childProcessError("exitCode")(killedBySignal(event.signal)))
            : Deferred.succeed(exitResult, ChildProcessSpawner.ExitCode(event.exitCode))
          return
        }
        const reached = yield* Ref.get(position)
        if (event.offset > reached) yield* Queue.offer(stderrChunks, lostNotice(event.offset - reached))
        const bytes = event.offset < reached ? event.bytes.subarray(reached - event.offset) : event.bytes
        yield* Ref.set(position, Math.max(reached, event.offset + event.bytes.length))
        if (bytes.length === 0) return
        yield* Queue.offer(event.type === "stdout" ? stdoutChunks : stderrChunks, bytes)
      })
      yield* Stream.unwrap(
        Effect.map(Ref.get(position), (cursor) => executor["process.output"]({ id: remoteProcess.id, cursor })),
      ).pipe(
        Stream.timeoutOrElse({
          duration: HandApi.stallAfter,
          orElse: () => Stream.fail(new OutputDropped({ message: "The output stream went silent" })),
        }),
        Stream.runForEach(receive),
        Effect.andThen(
          Deferred.isDone(exitReported).pipe(
            Effect.flatMap((hasExited) =>
              hasExited
                ? Effect.void
                : Effect.fail(new OutputDropped({ message: "The output ended before the process exited" })),
            ),
          ),
        ),
        Effect.retry({
          schedule: Schedule.spaced(reconnectAfter),
          while: (error) =>
            error._tag === "ProcessNotFoundError" ||
            error._tag === "TokenExpiredError" ||
            HandConnections.failureOf(error)?.code === "replaced"
              ? Effect.succeed(false)
              : Effect.zipWith(
                  Clock.currentTimeMillis,
                  Ref.get(lastContactAtMs),
                  (now, contact) => now - contact < Duration.toMillis(HandApi.orphanAfter),
                ),
        }),
        Effect.onExit((exit) =>
          Effect.gen(function* () {
            if (Exit.isFailure(exit) && commandScope.state._tag === "Closed" && Cause.hasInterruptsOnly(exit.cause)) {
              yield* Deferred.interrupt(exitResult)
            } else if (Exit.isFailure(exit) && !(yield* Deferred.isDone(exitReported))) {
              const lost = lossOf(Cause.squash(exit.cause))
              if (options.onLost) yield* options.onLost(lost)
              yield* Queue.offer(stderrChunks, new TextEncoder().encode(`\n${lost.message}\n`))
              yield* Deferred.fail(exitResult, childProcessError("output")(lost))
            }
            yield* Queue.end(stdoutChunks)
            yield* Queue.end(stderrChunks)
          }),
        ),
        Effect.forkScoped,
      )
      if (stdinStream)
        yield* stdinStream.pipe(
          Stream.runForEach((bytes) => writeStdin(bytes, { end: false })),
          Effect.andThen(shouldEndStdin ? writeStdin(new Uint8Array(), { end: true }) : Effect.void),
          Effect.ignore,
          Effect.withErrorReporting,
          Effect.forkScoped,
        )
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(remoteProcess.pid),
        exitCode: Deferred.await(exitResult),
        isRunning: Deferred.isDone(exitResult).pipe(Effect.map((hasExited) => !hasExited)),
        kill: (options) =>
          executor["process.kill"]({
            id: remoteProcess.id,
            signal: options?.killSignal ?? "SIGTERM",
            ...(options?.forceKillAfter && {
              forceKillAfterMs: Duration.toMillis(Duration.fromInputUnsafe(options.forceKillAfter)),
            }),
          }).pipe(
            Effect.catchTag("ProcessNotFoundError", () => Effect.void),
            Effect.mapError(errorAfterSpawn("kill")),
            Effect.andThen(Deferred.await(exitResult).pipe(Effect.ignore)),
          ),
        stdin: Sink.forEachArray((chunks: ReadonlyArray<Uint8Array>) =>
          Effect.forEach(chunks, (bytes) => writeStdin(bytes, { end: false }), { discard: true }),
        ).pipe(Sink.mapEffect(() => (shouldEndStdin ? writeStdin(new Uint8Array(), { end: true }) : Effect.void))),
        stdout: Stream.fromQueue(stdoutChunks),
        stderr: Stream.fromQueue(stderrChunks),
        all: Stream.merge(Stream.fromQueue(stdoutChunks), Stream.fromQueue(stderrChunks)),
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      })
    }),
  )
