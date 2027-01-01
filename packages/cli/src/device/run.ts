export * as DeviceRun from "./run.js"

import type { Device } from "@ren/schema/device"
import { DeviceProcess } from "@ren/schema/device-process"
import { Clock, Deferred, Duration, Effect, FiberHandle, Option, Queue, Schedule, Schema, type Scope } from "effect"
import { join } from "node:path"
import type { Connection } from "../services/connection.js"
import { Output } from "../services/output.js"
import { DeviceProgramFile } from "./program.js"

const askEvery = Duration.hours(1)

const onlineWithin = Duration.minutes(1)

// oxlint-disable-next-line ren/no-comments -- The time that a version must stay connected without a break. One that connects and crashes or loses its line soon after is no better than one that does not start.
const provenAfter = Duration.minutes(1)

const triesOfAnUpdate = 3

const stopWithin = Duration.seconds(10)

const saysWhyWithin = Duration.seconds(5)

const firstWaitMs = 1000

const longestWaitMs = 60_000

const decode = Schema.decodeUnknownOption(DeviceProcess.FromExecutor)

// oxlint-disable-next-line ren/no-comments -- The texts come from Ren and from another program. A control character could change what stands in the terminal.
const printable = (text: string) => text.replaceAll(/\p{C}/gu, " ").trim().slice(0, 300)

type Ended =
  | { readonly type: "final"; readonly message: string }
  | { readonly type: "update" }
  | { readonly type: "failed"; readonly reason: string }

// oxlint-disable-next-line ren/no-comments -- A program that ended meanwhile hears nothing any more.
const tell = (child: { readonly send: (message: unknown) => void }, message: DeviceProcess.ToExecutor) =>
  Effect.ignore(Effect.try(() => child.send(message)))

const endGroup = (pid: number) =>
  Effect.try(() => process.kill(-pid, "SIGKILL")).pipe(Effect.when(Effect.succeed(pid > 1)), Effect.ignore)

const finalMessage = (message: DeviceProcess.FromExecutor, root: Option.Option<string>) => {
  if (message.type === "replaced") return Option.some(`${printable(message.reason)}, so this one stopped.`)
  if (message.type === "removed")
    return Option.some(
      `This computer was removed from Ren. The folders of its chats stay in ${Option.getOrElse(root, () => join(DeviceProgramFile.home(), "chats"))}.\nRun ren device connect to connect it again.`,
    )
  if (message.type === "tooOld")
    return Option.some("Ren needs a newer program than it has for this computer. Ask the administrator of your Ren.")
  return Option.none()
}

interface Watch {
  // oxlint-disable-next-line ren/no-comments -- A new version has a minute to connect. The one that worked before has no limit, because the network can be away for days.
  readonly isTrial: boolean
  readonly onOnline: Effect.Effect<void>
  readonly onProven: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Ends when a new version is ready on the disk.
  readonly updated: Effect.Effect<string>
  readonly say: (text: string) => Effect.Effect<void>
}

const runOnce = Effect.fn("DeviceRun.runOnce")(function* (
  program: DeviceProgramFile.Installed,
  root: Option.Option<string>,
  watch: Watch,
): Effect.fn.Return<Ended, never, Scope.Scope> {
  const messages = yield* Queue.unbounded<DeviceProcess.FromExecutor>()
  const exited = yield* Deferred.make<number>()
  const final = yield* Deferred.make<string>()
  const proving = yield* FiberHandle.make()
  const seen = { pids: [] as ReadonlyArray<number>, line: "" }
  const spawned = yield* Effect.acquireRelease(
    Effect.try(() =>
      Bun.spawn([DeviceProgramFile.pathOf(program)], {
        env: {
          ...process.env,
          [DeviceProcess.variables.home]: DeviceProgramFile.home(),
          ...(Option.isSome(root) && { [DeviceProcess.variables.root]: root.value }),
        },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
        serialization: "json",
        ipc: (message) => void Option.map(decode(message), (found) => Queue.offerUnsafe(messages, found)),
        onExit: (_child, code) => void Deferred.doneUnsafe(exited, Effect.succeed(code ?? -1)),
      }),
    ),
    (started) =>
      Effect.gen(function* () {
        yield* tell(started, { type: "stop" })
        yield* Deferred.await(exited).pipe(Effect.timeoutOption(stopWithin))
        started.kill("SIGKILL")
        const code = yield* Deferred.await(exited)
        // oxlint-disable-next-line ren/no-comments -- A program that ended by itself ended its commands too, and the system can have given their numbers to others.
        if (![0, DeviceProcess.updateExitCode].includes(code))
          yield* Effect.forEach(seen.pids, endGroup, { discard: true })
      }),
  ).pipe(Effect.option)
  // oxlint-disable-next-line ren/no-comments -- A file that the system cannot run, such as one for another processor.
  if (Option.isNone(spawned)) return { type: "failed", reason: "This computer cannot run it" }
  const child = spawned.value
  const errors = new Response(child.stderr).text()
  const online = yield* Deferred.make<void>()

  // oxlint-disable-next-line ren/no-comments -- One line for each change. A computer without a network tries every 30 seconds.
  const change = (line: string) => {
    if (seen.line === line) return Effect.void
    seen.line = line
    return watch.say(line)
  }

  const received = Effect.fnUntraced(function* (message: DeviceProcess.FromExecutor) {
    const last = finalMessage(message, root)
    if (Option.isSome(last)) yield* Deferred.succeed(final, last.value)
    if (message.type === "removed") yield* DeviceProgramFile.forget
    if (message.type === "commands") seen.pids = message.pids
    if (message.type === "offline") {
      yield* FiberHandle.clear(proving)
      yield* change(`○ Connection lost: ${printable(message.reason)}. Trying again…`)
    }
    if (message.type === "canSleep" && seen.line.startsWith("●")) yield* watch.say(`  ${printable(message.message)}`)
    if (message.type !== "online") return
    yield* watch.onOnline
    yield* Deferred.succeed(online, undefined)
    yield* FiberHandle.run(proving, Effect.andThen(Effect.sleep(provenAfter), watch.onProven), { onlyIfMissing: true })
    yield* change("● Connected. Chats can run commands on this computer. Press Ctrl+C to disconnect.")
  })

  yield* Queue.take(messages).pipe(Effect.flatMap(received), Effect.forever, Effect.forkScoped)
  yield* watch.updated.pipe(
    Effect.flatMap((version) => tell(child, { type: "updateReady", version })),
    Effect.forkScoped,
  )
  const tooSlow = Deferred.await(online).pipe(
    Effect.timeoutOption(onlineWithin),
    Effect.flatMap(Option.match({ onNone: () => Effect.succeedNone, onSome: () => Effect.never })),
  )
  const code = yield* Effect.raceFirst(Effect.asSome(Deferred.await(exited)), watch.isTrial ? tooSlow : Effect.never)
  // oxlint-disable-next-line ren/no-comments -- The program says why it ends just before it ends, and the two arrive on different ways. Nobody asked it to stop here, so an end without an error always has a reason.
  const why = yield* Deferred.await(final).pipe(
    Effect.timeoutOption(Option.contains(code, 0) ? saysWhyWithin : "50 millis"),
  )
  if (Option.isSome(why)) return { type: "final", message: why.value }
  if (Option.isNone(code)) return { type: "failed", reason: "It did not connect within a minute" }
  if (code.value === DeviceProcess.updateExitCode) return { type: "update" }
  const said = printable((yield* Effect.promise(() => errors)).trim().split("\n").at(-1) ?? "")
  return { type: "failed", reason: said || `It ended with code ${code.value}` }
}, Effect.scoped)

// oxlint-disable-next-line ren/no-comments -- Ctrl+Z would stop `ren` and the program, but not the commands of chats, which are in groups of their own.
const keepRunning = (say: (text: string) => Effect.Effect<void>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const refuse = () => void Effect.runFork(say("  Ctrl+Z cannot pause this. Press Ctrl+C to disconnect."))
      process.on("SIGTSTP", refuse)
      return refuse
    }),
    (refuse) => Effect.sync(() => process.off("SIGTSTP", refuse)),
  )

export const run = Effect.fn("DeviceRun.run")(function* (options: {
  readonly client: Connection.Client
  readonly computer: { readonly os: Device.Os; readonly arch: Device.Arch }
  readonly root: Option.Option<string>
}) {
  const output = yield* Output.Service
  const say = output.diagnostic
  yield* keepRunning(say)
  const newest = options.client.devicePairingStart.program(options.computer).pipe(Effect.timeout("30 seconds"))

  const told = { isLost: false }

  // oxlint-disable-next-line ren/no-comments -- The program without which nothing can start. A Ren that has none ends this. Anything else is tried again.
  const fetched = Effect.gen(function* () {
    const found = yield* newest
    yield* say("Getting the program for this computer…")
    return yield* DeviceProgramFile.download(found)
  }).pipe(
    Effect.catchTag("NotFoundError", () =>
      Effect.fail(new Output.Failure({ message: "This Ren has no program for this computer." })),
    ),
    Effect.tapError((error) => {
      if (error instanceof Output.Failure || told.isLost) return Effect.void
      told.isLost = true
      return say(
        error instanceof DeviceProgramFile.CutOff
          ? `○ ${error.message} Trying again…`
          : "○ Ren can’t be reached. Trying again…",
      )
    }),
    Effect.retry({ schedule: Schedule.spaced("5 seconds"), while: (error) => !(error instanceof Output.Failure) }),
  )

  const stored = yield* DeviceProgramFile.stored
  const usable = Option.isSome(stored) && (yield* DeviceProgramFile.isIntact(stored.value)) ? stored : Option.none()
  const state: {
    program: DeviceProgramFile.Installed
    // oxlint-disable-next-line ren/no-comments -- The version to go back to, until the new one has proved itself.
    before: Option.Option<DeviceProgramFile.Installed>
    next: Option.Option<DeviceProgramFile.Installed>
    downloading: Option.Option<string>
    tries: number
    waitMs: number
  } = {
    program: Option.isSome(usable) ? usable.value : yield* fetched,
    before: Option.none(),
    next: Option.none(),
    downloading: Option.none(),
    tries: 0,
    waitMs: firstWaitMs,
  }
  // oxlint-disable-next-line ren/no-comments -- Versions that did not work, with the time from which each one gets another chance.
  const refused = new Map<string, number>()
  const asks = yield* Queue.sliding<void>(1)
  const arrived = yield* Queue.sliding<string>(1)

  // oxlint-disable-next-line ren/no-comments -- At each connection, after each crash and once an hour. It does not belong to a run of the program, so a program that crashes cannot stop the download of the version that repairs it.
  const update = Effect.gen(function* () {
    const found = yield* newest
    // oxlint-disable-next-line ren/no-comments -- Ren went back to the version that runs, so the one that waits must not start.
    if (DeviceProgramFile.isSame(Option.some(state.program), found)) {
      state.next = Option.none()
      return
    }
    if (
      DeviceProgramFile.isSame(state.next, found) ||
      (refused.get(found.version) ?? 0) > (yield* Clock.currentTimeMillis)
    )
      return
    state.downloading = Option.some(found.version)
    state.next = Option.some(
      yield* DeviceProgramFile.download(found).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            state.downloading = Option.none()
          }),
        ),
      ),
    )
    yield* Queue.offer(arrived, found.version)
  }).pipe(Effect.catch((error) => say(`  The update waits: ${printable(error.message)}`)))
  if (Option.isSome(usable)) yield* update
  yield* Effect.raceFirst(Effect.sleep(askEvery), Queue.take(asks)).pipe(
    Effect.andThen(update),
    Effect.forever,
    Effect.forkScoped,
  )

  // oxlint-disable-next-line ren/no-comments -- The program can wait a day until no command runs, and Ren can have taken the version back meanwhile. Without an answer, the last one counts.
  const dropWithdrawn = newest.pipe(
    Effect.timeout("5 seconds"),
    Effect.tap((found) =>
      Effect.sync(() => {
        if (DeviceProgramFile.isSame(Option.some(state.program), found)) state.next = Option.none()
      }),
    ),
    Effect.ignore,
  )

  const switchToNext = Effect.gen(function* () {
    if (Option.isNone(state.next)) return
    yield* say("  Ren updates the program for this computer…")
    state.before = Option.orElseSome(state.before, () => state.program)
    state.program = state.next.value
    state.next = Option.none()
    state.tries = 0
    state.waitMs = firstWaitMs
  })

  const giveUp = Effect.fnUntraced(function* (before: DeviceProgramFile.Installed, reason: string) {
    yield* say(`✗ The new version does not work: ${reason}. The version from before goes on.`)
    refused.set(state.program.version, (yield* Clock.currentTimeMillis) + Duration.toMillis(askEvery))
    state.program = before
    state.before = Option.none()
    state.tries = 0
    state.waitMs = firstWaitMs
  })

  const waited = Effect.gen(function* () {
    yield* Effect.sleep(state.waitMs)
    state.waitMs = Math.min(longestWaitMs, state.waitMs * 2)
    return Option.none<string>()
  })

  // oxlint-disable-next-line ren/no-comments -- Returns the last line for the terminal when this computer is not connected any more.
  const once = Effect.gen(function* () {
    yield* switchToNext
    if (!(yield* DeviceProgramFile.isIntact(state.program))) {
      yield* say("  The file of the program is gone or changed.")
      const again = yield* fetched.pipe(
        Effect.tapError((error) => say(`  ${printable(error.message)}`)),
        Effect.option,
      )
      if (Option.isNone(again)) return yield* waited
      state.program = again.value
    }
    const program = state.program
    const ended = yield* runOnce(program, options.root, {
      isTrial: Option.isSome(state.before),
      onOnline: Queue.offer(asks, undefined).pipe(Effect.asVoid),
      onProven: Effect.suspend(() => {
        state.before = Option.none()
        state.tries = 0
        state.waitMs = firstWaitMs
        return DeviceProgramFile.keep(program, () => [
          ...Option.toArray(Option.map(state.next, (next) => next.version)),
          ...Option.toArray(state.downloading),
        ])
      }),
      // oxlint-disable-next-line ren/no-comments -- Not a version that runs already.
      updated: Queue.take(arrived).pipe(Effect.repeat({ until: () => Option.isSome(state.next) })),
      say,
    })
    if (ended.type === "final") return Option.some(ended.message)
    if (ended.type === "update") {
      yield* dropWithdrawn
      return Option.none<string>()
    }
    state.tries += 1
    if (Option.isSome(state.before) && state.tries >= triesOfAnUpdate) {
      yield* giveUp(state.before.value, ended.reason)
      return Option.none<string>()
    }
    yield* say(`✗ The program for this computer stopped: ${ended.reason}. Starting it again…`)
    yield* Queue.offer(asks, undefined)
    return yield* waited
  })

  return Option.getOrThrow(yield* once.pipe(Effect.repeat({ until: Option.isSome })))
}, Effect.scoped)
