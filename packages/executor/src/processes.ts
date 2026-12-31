export * as Processes from "./processes.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { Signal } from "@ren/hand-api/signal"
import { Brain } from "@ren/schema/brain"
import type { Session } from "@ren/schema/session"
import {
  Cause,
  Clock,
  Duration,
  Effect,
  Exit,
  Option,
  type PlatformError,
  Queue,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { mkdir, open } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { OutputLog } from "./output-log.js"
import { Ports } from "./ports.js"
import type { Previews } from "./previews.js"

const exitedLimitBytes = 64 * 1024 * 1024

const exitedKeptFor = Duration.seconds(45)

const sweepEvery = Duration.seconds(1)

const stdinCapacity = 16

const maxOwners = 1000

interface Entry {
  readonly id: HandApi.ProcessID
  readonly brain: Brain.ID
  readonly iat: number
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

export const make = Effect.fnUntraced(function* (options: {
  readonly workspace: string
  readonly variables: () => Readonly<Record<string, string>>
  readonly writeDecryptList: (list: HandApi.SpawnInput["decryptList"]) => Effect.Effect<void>
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const path = (value: string) => resolve(options.workspace, value)
  const processes = new Map<HandApi.ProcessID, Entry>()
  const timedOut = new Map<HandApi.ProcessID, { readonly brain: Brain.ID; readonly atMs: number }>()
  // oxlint-disable-next-line ren/no-comments -- By process group, also of a command that ended: a server that it left behind is still in its group.
  const owners = new Map<number, Previews.Owner & { startedAt: string | undefined }>()
  const scope = yield* Effect.scope

  const touch = Effect.fnUntraced(function* (brain: Brain.ID, id: HandApi.ProcessID) {
    const entry = processes.get(id)
    if (!entry || entry.brain !== brain)
      return yield* new HandApi.ProcessNotFoundError({
        id,
        ...(timedOut.get(id)?.brain === brain && { contactLost: true }),
      })
    entry.seenAtMs = yield* Clock.currentTimeMillis
    return entry
  })

  const remember = (found: { readonly sessionID: Session.ID | undefined } & Omit<Previews.Owner, "sessionID">) => {
    const owner = { ...found, startedAt: undefined }
    owners.delete(owner.group)
    owners.set(owner.group, owner)
    const oldest = owners.keys().next().value
    if (owners.size > maxOwners && oldest) owners.delete(oldest)
    return Effect.map(Ports.startOf(owner.group), (startedAt) => Object.assign(owner, { startedAt }))
  }

  // oxlint-disable-next-line ren/no-comments -- A command that ended leaves its number to any later process. A living process with that number is the command only if it started when the command did.
  const ownerOf = (pids: ReadonlyArray<number>) =>
    Effect.gen(function* () {
      for (const pid of pids) {
        const owner = owners.get(pid)
        if (!owner) continue
        const startedAt = yield* Ports.startOf(pid)
        if (!startedAt || startedAt === owner.startedAt) return owner
        owners.delete(pid)
      }
      return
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
    for (const [id, entry] of timedOut) {
      if (now - entry.atMs >= Duration.toMillis(exitedKeptFor)) timedOut.delete(id)
    }
    yield* Effect.forEach(
      orphans,
      (entry) => {
        if (!entry.log.exit) timedOut.set(entry.id, { brain: entry.brain, atMs: now })
        return release(entry)
      },
      { discard: true },
    )
  }).pipe(Effect.repeat(Schedule.spaced(sweepEvery)), Effect.withErrorReporting, Effect.forkIn(scope))

  const spawn = Effect.fnUntraced(function* (caller: HandApi.Caller["Service"], input: HandApi.SpawnInput) {
    yield* options.writeDecryptList(input.decryptList)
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
          cwd: path(input.directory ?? options.workspace),
          env: { ...options.variables(), ...input.variables },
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
      ...caller,
      scope: entryScope,
      handle,
      stdin,
      log: yield* OutputLog.make.pipe(Scope.provide(entryScope)),
      seenAtMs: yield* Clock.currentTimeMillis,
    }
    processes.set(id, entry)
    yield* remember({ id, brain: caller.brain, sessionID: input.sessionID, group: Number(handle.pid) }).pipe(
      Effect.withErrorReporting,
      Effect.forkIn(entryScope, { startImmediately: true }),
    )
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
      // oxlint-disable-next-line ren/no-comments -- Closing the process interrupts its readers. End the stream so a connected reader can ask for the stop reason.
      Stream.catchCauseIf(
        (cause) => timedOut.has(id) && Cause.hasInterruptsOnly(cause),
        () => Stream.empty,
      ),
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

  const releaseAll = (matches: (entry: Entry) => boolean) =>
    Effect.suspend(() =>
      Effect.forEach([...processes.values()].filter(matches), release, { concurrency: "unbounded", discard: true }),
    )

  const stop = (refusal: HandApi.RefuseInput) =>
    releaseAll((entry) => entry.brain === refusal.brain && entry.iat <= refusal.before)

  // oxlint-disable-next-line ren/no-comments -- A command that ended stays until its brain had time to read the rest of its output.
  const running = Effect.sync(() => ({
    pids: [...processes.values()].flatMap((entry) => (entry.log.exit ? [] : [Number(entry.handle.pid)])),
    isIdle: processes.size === 0,
  }))

  const commands: Previews.Commands = {
    ownerOf,
    // oxlint-disable-next-line ren/no-comments -- A person who looks at an app keeps it running, also while its brain sleeps.
    keep: (id) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const entry = processes.get(id)
        if (entry) entry.seenAtMs = now
      }),
    keepChat: (brain, sessionID) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        for (const owner of owners.values()) {
          const entry = owner.brain === brain && owner.sessionID === sessionID && processes.get(owner.id)
          if (entry) entry.seenAtMs = now
        }
      }),
  }

  return { commands, spawn, output, writeStdin, heartbeat, kill, stop, stopAll: releaseAll(() => true), running }
})
