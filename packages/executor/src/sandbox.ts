export * as Sandbox from "./sandbox.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { Signal } from "@ren/hand-api/signal"
import { Brain } from "@ren/schema/brain"
import { Hand } from "@ren/schema/hand"
import {
  Cause,
  Clock,
  Config,
  Duration,
  Effect,
  Exit,
  Layer,
  type PlatformError,
  Option,
  Queue,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { constants } from "node:fs"
import { access, mkdir, open, realpath, rename } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import manifest from "../package.json"
import { Executor } from "./executor.js"
import { SandboxArchive } from "./sandbox/archive.js"
import { SandboxDrives } from "./sandbox/drives.js"
import { SandboxFiles } from "./sandbox/files.js"
import { SandboxSetup } from "./sandbox/setup.js"
import { OutputLog } from "./sandbox/output-log.js"

const exitedLimitBytes = 64 * 1024 * 1024

const exitedKeptFor = Duration.seconds(45)

const sweepEvery = Duration.seconds(1)

const stdinCapacity = 16

const workspaceVariable = "EXECUTOR_WORKSPACE"

interface Entry {
  readonly id: HandApi.ProcessID
  readonly brain: Brain.ID
  readonly scope: Scope.Closeable
  readonly handle: ChildProcessSpawner.ChildProcessHandle
  readonly stdin: Queue.Queue<Uint8Array, Cause.Done> | undefined
  readonly log: OutputLog.Log
  seenAtMs: number
}

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

const killedBy = (error: PlatformError.PlatformError) =>
  Schema.decodeUnknownOption(Signal.Name)(
    /^Process interrupted due to receipt of signal: '(\w+)'$/.exec(message(error.reason.cause))?.at(1),
  )

export const layer = Layer.effect(
  Executor.Service,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const config = yield* Config.all({
      environmentId: Config.schema(Hand.ID, ExecutorVariables.environmentId),
      workspaceDirectory: Config.String(workspaceVariable).pipe(Config.withDefault(process.cwd())),
      shell: Config.option(Config.String("SHELL")),
      hidden: Config.String(ExecutorVariables.hidden).pipe(Config.withDefault("")),
      setupDirectory: Config.String("EXECUTOR_SETUP_DIRECTORY").pipe(Config.withDefault(join(tmpdir(), "ren-setup"))),
      forward: Config.option(Config.String("REN_EGRESS_FORWARD")),
      home: Config.String("HOME").pipe(Config.withDefault(homedir())),
    })
    // oxlint-disable-next-line ren/no-comments -- In split mode the machine's forwarder reads its decrypt list from this file at each new connection. Each command brings the brain's latest list; a rename replaces the file whole, and an unchanged list leaves it alone. Another machine writes nothing.
    const forwardHosts = join(config.home, ".ren", "forward-hosts.json")
    const writeForward = (forward: HandApi.SpawnInput["forward"]) =>
      Option.isNone(config.forward) || !forward
        ? Effect.void
        : Effect.promise(async () => {
            const content = JSON.stringify(forward)
            const file = Bun.file(forwardHosts)
            if ((await file.exists()) && (await file.text()) === content) return
            await mkdir(dirname(forwardHosts), { recursive: true })
            await Bun.write(`${forwardHosts}.next`, content)
            await rename(`${forwardHosts}.next`, forwardHosts)
          })
    const hidden = new Set([ExecutorVariables.hidden, ...config.hidden.split(",")])
    const visible = () =>
      Object.fromEntries(
        Object.keys(process.env).flatMap((name) => {
          const value = process.env[name]
          return typeof value === "string" && !hidden.has(name) ? [[name, value]] : []
        }),
      )
    const workspace = yield* Effect.promise(() => realpath(resolve(config.workspaceDirectory)))
    const shells = yield* Effect.filter(
      [
        ...new Set(
          [
            Option.getOrUndefined(config.shell),
            "/bin/bash",
            "/usr/bin/bash",
            "/bin/zsh",
            "/usr/bin/zsh",
            "/bin/dash",
            "/bin/sh",
          ].filter((candidate): candidate is string => Boolean(candidate)),
        ),
      ],
      (candidate) =>
        Effect.promise(() =>
          access(candidate, constants.X_OK).then(
            () => true,
            () => false,
          ),
        ),
    )
    const path = (value: string) => resolve(workspace, value)
    const processes = new Map<HandApi.ProcessID, Entry>()
    const scope = yield* Effect.scope

    const touch = Effect.fnUntraced(function* (brain: Brain.ID, id: HandApi.ProcessID) {
      const entry = processes.get(id)
      if (!entry || entry.brain !== brain) return yield* new HandApi.ProcessNotFoundError({ id })
      entry.seenAtMs = yield* Clock.currentTimeMillis
      return entry
    })

    const release = (entry: Entry) =>
      Effect.sync(() => processes.delete(entry.id)).pipe(Effect.andThen(Scope.close(entry.scope, Exit.void)))

    const recordExit = Effect.fnUntraced(function* (entry: Entry, event: OutputLog.ExitEvent) {
      yield* OutputLog.end(entry.log, event)
      entry.seenAtMs = yield* Clock.currentTimeMillis
      // oxlint-disable-next-line ren/no-comments -- A Map keeps insertion order, so moving an exited entry to the end orders exited entries oldest first.
      processes.delete(entry.id)
      processes.set(entry.id, entry)
      const exited = [...processes.values()].filter((found) => found.log.exit)
      const exitedBytes = exited.reduce((bytes, found) => bytes + OutputLog.keptBytes(found.log), 0)
      const evicted = exited.reduce<{ readonly bytes: number; readonly entries: ReadonlyArray<Entry> }>(
        (dropped, found) =>
          exitedBytes - dropped.bytes > exitedLimitBytes
            ? { bytes: dropped.bytes + OutputLog.keptBytes(found.log), entries: [...dropped.entries, found] }
            : dropped,
        { bytes: 0, entries: [] },
      )
      yield* Effect.forEach(evicted.entries, release, { discard: true })
    })

    yield* Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const orphans = [...processes.values()].filter((entry) =>
        entry.log.exit
          ? !OutputLog.hasReaders(entry.log) && now - entry.seenAtMs >= Duration.toMillis(exitedKeptFor)
          : now - entry.seenAtMs >= Duration.toMillis(HandApi.orphanAfter),
      )
      yield* Effect.forEach(orphans, release, { discard: true })
    }).pipe(Effect.repeat(Schedule.spaced(sweepEvery)), Effect.withErrorReporting, Effect.forkIn(scope))

    const spawn = Effect.fnUntraced(function* (brain: Brain.ID, input: HandApi.SpawnInput) {
      yield* writeForward(input.forward)
      const entryScope = yield* Scope.fork(scope)
      const outputPath = input.outputFile
      const outputFile = outputPath
        ? yield* Effect.acquireRelease(
            Effect.tryPromise({
              try: async () => {
                await mkdir(dirname(path(outputPath)), { recursive: true })
                return open(path(outputPath), "w")
              },
              catch: (cause) => new HandApi.SpawnFailedError({ message: message(cause) }),
            }),
            (file) => Effect.promise(() => file.close()),
          ).pipe(
            Scope.provide(entryScope),
            Effect.onError(() => Scope.close(entryScope, Exit.void)),
          )
        : undefined
      const stdin = input.hasStdin === true ? yield* Queue.bounded<Uint8Array, Cause.Done>(stdinCapacity) : undefined
      const handle = yield* spawner
        .spawn(
          ChildProcess.make(input.command, input.arguments, {
            cwd: path(input.directory ?? workspace),
            env: { ...visible(), ...input.variables },
            extendEnv: false,
            shell: input.shell,
            stdin: stdin ? { stream: Stream.fromQueue(stdin), endOnDone: true } : "ignore",
            killSignal: "SIGKILL",
          }),
        )
        .pipe(
          Scope.provide(entryScope),
          Effect.mapError((cause) => new HandApi.SpawnFailedError({ message: message(cause) })),
          Effect.catchDefect((defect) => Effect.fail(new HandApi.SpawnFailedError({ message: message(defect) }))),
          Effect.onError(() => Scope.close(entryScope, Exit.void)),
        )
      const id = HandApi.ProcessID.create()
      const entry: Entry = {
        id,
        brain,
        scope: entryScope,
        handle,
        stdin,
        log: yield* OutputLog.make.pipe(Scope.provide(entryScope)),
        seenAtMs: yield* Clock.currentTimeMillis,
      }
      processes.set(id, entry)
      const tagged = (stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>, type: "stdout" | "stderr") =>
        stream.pipe(
          Stream.map((bytes) => ({ type, bytes })),
          Stream.ignore,
        )
      yield* Stream.merge(tagged(handle.stdout, "stdout"), tagged(handle.stderr, "stderr")).pipe(
        Stream.runForEach((written) =>
          Effect.gen(function* () {
            if (outputFile) yield* Effect.promise(() => outputFile.write(written.bytes).catch(() => undefined))
            yield* OutputLog.append(entry.log, written.type, written.bytes)
          }),
        ),
        Effect.andThen(
          handle.exitCode.pipe(
            Effect.map((exitCode): OutputLog.ExitEvent => ({ type: "exit", exitCode, signal: null })),
            Effect.catch((error) =>
              Option.match(killedBy(error), {
                onSome: (signal) => Effect.succeed<OutputLog.ExitEvent>({ type: "exit", exitCode: null, signal }),
                onNone: () => Effect.die(error),
              }),
            ),
          ),
        ),
        Effect.flatMap((event) => recordExit(entry, event)),
        Effect.andThen(stdin ? Queue.shutdown(stdin) : Effect.void),
        Effect.onError((cause) => OutputLog.fail(entry.log, cause)),
        Effect.forkIn(entryScope),
      )
      return { id, pid: handle.pid }
    }, Effect.uninterruptible)

    const output = Effect.fnUntraced(function* (
      brain: Brain.ID,
      id: HandApi.ProcessID,
      cursor?: number,
      window?: HandApi.OutputWindow,
    ) {
      const entry = yield* touch(brain, id)
      const seen = Effect.map(Clock.currentTimeMillis, (now) => {
        entry.seenAtMs = now
      })
      return OutputLog.read(entry.log, cursor, window).pipe(
        Stream.merge(Stream.tick(HandApi.pingEvery).pipe(Stream.drop(1), Stream.as({ type: "ping" as const })), {
          haltStrategy: "left",
        }),
        Stream.ensuring(seen),
      )
    })

    const writeStdin = Effect.fnUntraced(function* (
      brain: Brain.ID,
      id: HandApi.ProcessID,
      input: { readonly data: Uint8Array; readonly end: boolean },
    ) {
      const stdin = (yield* touch(brain, id)).stdin
      if (!stdin) return yield* new HandApi.StdinClosedError({ id })
      if (input.data.length > 0 && (yield* Queue.isFull(stdin))) return yield* new HandApi.StdinFullError({ id })
      const accepted = input.data.length === 0 || (yield* Queue.offer(stdin, input.data))
      if (!accepted) return yield* new HandApi.StdinClosedError({ id })
      if (input.end) yield* Queue.end(stdin)
    })

    const heartbeat = Effect.fnUntraced(function* (brain: Brain.ID, id: HandApi.ProcessID) {
      yield* touch(brain, id)
    })

    const kill = Effect.fnUntraced(function* (
      brain: Brain.ID,
      id: HandApi.ProcessID,
      name: Signal.Name,
      forceKillAfterMs?: number,
    ) {
      const entry = yield* touch(brain, id)
      yield* entry.handle
        .kill({
          killSignal: name,
          ...(forceKillAfterMs && { forceKillAfter: Duration.millis(forceKillAfterMs) }),
        })
        .pipe(
          Effect.catch((error) => Effect.logWarning(`Executor.kill ${id} failed: ${error.message}`)),
          Effect.withErrorReporting,
          Effect.forkIn(entry.scope, { startImmediately: true }),
        )
    })

    return Executor.Service.of({
      hello: {
        protocol: HandApi.protocol,
        version: manifest.version,
        environmentId: config.environmentId,
        os: process.platform,
        arch: process.arch,
        shells,
        mount: yield* SandboxDrives.canMount,
      },
      spawn,
      output,
      writeStdin,
      heartbeat,
      kill,
      ...SandboxFiles.make(workspace),
      unpack: SandboxArchive.unpack(workspace),
      pack: SandboxArchive.pack(workspace),
      ...SandboxDrives.make(workspace),
      setup: SandboxSetup.make({ spawner, workspace, directory: config.setupDirectory, variables: visible }),
    })
  }),
)
