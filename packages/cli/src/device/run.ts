export * as DeviceRun from "./run.js"

import type { Device } from "@ren/schema/device"
import { DeviceProcess } from "@ren/schema/device-process"
import { Clock, Deferred, Duration, Effect, Option, Queue, Schedule, Schema, type Scope } from "effect"
import type { HttpClient } from "effect/http"
import type { Connection } from "../services/connection.js"
import { Output } from "../services/output.js"
import { DeviceProgramFile } from "./program.js"

const askEvery = Duration.hours(1)

const onlineWithin = Duration.minutes(1)

const triesOfAnUpdate = 3

const stopWithin = Duration.seconds(10)

const firstWaitMs = 1000

const longestWaitMs = 60_000

const decode = Schema.decodeUnknownOption(DeviceProcess.FromExecutor)

// oxlint-disable-next-line ren/no-comments -- The texts come from Ren and from another program. A control character could change what stands in the terminal.
const printable = (text: string) => text.replaceAll(/\p{C}/gu, " ").trim().slice(0, 300)

type Ended =
  | { readonly type: "final"; readonly message: string }
  | { readonly type: "update" }
  | { readonly type: "failed"; readonly reason: string; readonly wasOnline: boolean }

// oxlint-disable-next-line ren/no-comments -- A program that ended meanwhile hears nothing any more.
const tell = (child: { readonly send: (message: unknown) => void }, message: DeviceProcess.ToExecutor) =>
  Effect.ignore(Effect.try(() => child.send(message)))

const endGroup = (pid: number) =>
  Effect.try(() => process.kill(-pid, "SIGKILL")).pipe(Effect.when(Effect.succeed(pid > 1)), Effect.ignore)

const finalMessage = (message: DeviceProcess.FromExecutor) => {
  if (message.type === "replaced") return Option.some(`${printable(message.reason)}, so this one stopped.`)
  if (message.type === "removed")
    return Option.some("This computer was removed from Ren. Run ren device connect to connect it again.")
  if (message.type === "tooOld")
    return Option.some("Ren needs a newer program than it has for this computer. Ask the administrator of your Ren.")
  return Option.none()
}

interface Watch {
  // oxlint-disable-next-line ren/no-comments -- A new version has a minute to connect. The one that worked before has no limit, because the network can be away for days.
  readonly isTrial: boolean
  readonly onOnline: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Ends when a new version is ready on the disk.
  readonly updated: Effect.Effect<string, never, HttpClient.HttpClient>
  readonly say: (text: string) => Effect.Effect<void>
}

const runOnce = Effect.fn("DeviceRun.runOnce")(function* (
  program: DeviceProgramFile.Installed,
  root: Option.Option<string>,
  watch: Watch,
): Effect.fn.Return<Ended, never, HttpClient.HttpClient | Scope.Scope> {
  if (!(yield* DeviceProgramFile.isIntact(program)))
    return { type: "failed", reason: "Its file changed or is gone", wasOnline: false }
  const messages = yield* Queue.unbounded<DeviceProcess.FromExecutor>()
  const exited = yield* Deferred.make<number>()
  const seen = { pids: [] as ReadonlyArray<number>, wasOnline: false, line: "", final: Option.none<string>() }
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
        yield* Deferred.await(exited)
        yield* Effect.forEach(seen.pids, endGroup, { discard: true })
      }),
  ).pipe(Effect.option)
  // oxlint-disable-next-line ren/no-comments -- A file that the system cannot run, such as one for another processor.
  if (Option.isNone(spawned)) return { type: "failed", reason: "This computer cannot run it", wasOnline: false }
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
    const final = finalMessage(message)
    if (Option.isSome(final)) seen.final = final
    if (message.type === "removed") yield* DeviceProgramFile.forget
    if (message.type === "commands") seen.pids = message.pids
    if (message.type === "offline") yield* change(`○ Connection lost: ${printable(message.reason)}. Trying again…`)
    if (message.type === "canSleep" && seen.line.startsWith("●")) yield* watch.say(`  ${printable(message.message)}`)
    if (message.type !== "online") return
    yield* watch.onOnline
    seen.wasOnline = true
    yield* Deferred.succeed(online, undefined)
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
  // oxlint-disable-next-line ren/no-comments -- The program says why it ends just before it ends, and the two arrive on different ways.
  yield* Effect.sleep("50 millis")
  if (Option.isSome(seen.final)) return { type: "final", message: seen.final.value }
  if (Option.isNone(code)) return { type: "failed", reason: "It did not connect within a minute", wasOnline: false }
  if (code.value === DeviceProcess.updateExitCode) return { type: "update" }
  const said = printable((yield* Effect.promise(() => errors)).trim().split("\n").at(-1) ?? "")
  return { type: "failed", reason: said || `It ended with code ${code.value}`, wasOnline: seen.wasOnline }
}, Effect.scoped)

export const run = Effect.fn("DeviceRun.run")(function* (options: {
  readonly client: Connection.Client
  readonly computer: { readonly os: Device.Os; readonly arch: Device.Arch }
  readonly root: Option.Option<string>
}) {
  const output = yield* Output.Service
  const say = output.diagnostic
  // oxlint-disable-next-line ren/no-comments -- Versions that did not start, with the time from which each one gets another chance.
  const refused = new Map<string, number>()
  const ready: { next: Option.Option<DeviceProgramFile.Installed> } = { next: Option.none() }

  const newest = options.client.devicePairingStart.program(options.computer).pipe(Effect.timeout("30 seconds"))

  const first = Effect.gen(function* () {
    const stored = yield* DeviceProgramFile.stored
    const usable = Option.isSome(stored) && (yield* DeviceProgramFile.isIntact(stored.value)) ? stored : Option.none()
    const get = Effect.gen(function* () {
      const found = yield* newest
      if (DeviceProgramFile.isSame(usable, found)) return usable
      yield* say("Getting the program for this computer…")
      return Option.some(yield* DeviceProgramFile.download(found))
    })
    if (Option.isSome(usable))
      return {
        program: Option.getOrElse(
          yield* get.pipe(
            Effect.catch((error) =>
              say(`  The update waits: ${printable(error.message)}`).pipe(Effect.as(Option.none())),
            ),
          ),
          () => usable.value,
        ),
        before: usable,
      }
    const program = yield* get.pipe(
      Effect.tapError((error) =>
        error._tag === "NotFoundError" || error instanceof Output.Failure
          ? Effect.void
          : say("○ Ren can’t be reached. Trying again…"),
      ),
      Effect.retry({
        schedule: Schedule.spaced("5 seconds"),
        while: (error) => error._tag !== "NotFoundError" && !(error instanceof Output.Failure),
      }),
      Effect.catchTag("NotFoundError", () =>
        Effect.fail(new Output.Failure({ message: "This Ren has no program for this computer." })),
      ),
    )
    return { program: Option.getOrThrow(program), before: Option.none<DeviceProgramFile.Installed>() }
  })

  // oxlint-disable-next-line ren/no-comments -- Ren is asked at each connection, and once an hour while one lasts.
  const connected = yield* Queue.sliding<void>(1)

  const updated = (running: DeviceProgramFile.Installed) =>
    Effect.gen(function* () {
      yield* Effect.raceFirst(Effect.sleep(askEvery), Queue.take(connected))
      const found = yield* newest
      const isWaiting = (refused.get(found.version) ?? 0) > (yield* Clock.currentTimeMillis)
      if (DeviceProgramFile.isSame(Option.some(running), found) || isWaiting) return Option.none<string>()
      ready.next = Option.some(yield* DeviceProgramFile.download(found))
      return Option.some(found.version)
    }).pipe(
      Effect.catch((error) => say(`  The update waits: ${printable(error.message)}`).pipe(Effect.as(Option.none()))),
      Effect.repeat({ until: Option.isSome }),
      Effect.map(Option.getOrThrow),
    )

  const started = yield* first
  const state = {
    program: started.program,
    before: Option.filter(started.before, (before) => !DeviceProgramFile.isSame(Option.some(before), started.program)),
    tries: 0,
    waitMs: firstWaitMs,
  }

  // oxlint-disable-next-line ren/no-comments -- Returns the last line for the terminal when this computer is not connected any more.
  const once = Effect.gen(function* () {
    const program = state.program
    const ended = yield* runOnce(program, options.root, {
      isTrial: Option.isSome(state.before),
      onOnline: Effect.suspend(() => {
        state.before = Option.none()
        state.waitMs = firstWaitMs
        return Effect.andThen(DeviceProgramFile.keep(program, ready.next), Queue.offer(connected, undefined))
      }),
      updated: updated(program),
      say,
    })
    if (ended.type === "final") return Option.some(ended.message)
    if (ended.type === "update" || Option.isSome(ready.next)) {
      yield* say("  Ren updates the program for this computer…")
      state.before = Option.orElseSome(state.before, () => program)
      state.program = Option.getOrElse(ready.next, () => program)
      ready.next = Option.none()
      state.tries = 0
      return Option.none<string>()
    }
    state.tries += 1
    if (Option.isSome(state.before) && state.tries >= triesOfAnUpdate) {
      yield* say(`✗ The new version did not start: ${ended.reason}. The version from before goes on.`)
      refused.set(program.version, (yield* Clock.currentTimeMillis) + Duration.toMillis(askEvery))
      state.program = state.before.value
      state.before = Option.none()
      return Option.none<string>()
    }
    yield* say(`✗ The program for this computer stopped: ${ended.reason}. Starting it again…`)
    // oxlint-disable-next-line ren/no-comments -- Perhaps Ren has a version that works by now.
    yield* Queue.offer(connected, undefined)
    yield* Effect.sleep(state.waitMs)
    state.waitMs = Math.min(longestWaitMs, state.waitMs * 2)
    return Option.none<string>()
  })

  return Option.getOrThrow(yield* once.pipe(Effect.repeat({ until: Option.isSome })))
})
