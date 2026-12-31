export * as Previews from "./previews.js"

import type { HandApi } from "@ren/hand-api/hand-api"
import { PreviewApi } from "@ren/hand-api/preview-api"
import { PreviewFrames } from "@ren/hand-api/preview-frames"
import type { Brain } from "@ren/schema/brain"
import { Preview } from "@ren/schema/preview"
import { PreviewDevice } from "@ren/schema/preview-device"
import { PreviewPlatform } from "@ren/schema/preview-platform"
import type { Session } from "@ren/schema/session"
import {
  Clock,
  Deferred,
  Duration,
  Effect,
  Exit,
  Option,
  Queue,
  Schedule,
  Scope,
  Semaphore,
  Sink,
  Stream,
  Struct,
} from "effect"
import { realpath } from "node:fs/promises"
import { sep } from "node:path"
import { DeviceEmulator } from "./device-emulator.js"
import { DeviceHub } from "./device-hub.js"
import { DeviceSimulator } from "./device-simulator.js"
import { DeviceViews } from "./device-views.js"
import { Ports } from "./ports.js"
import type { PreviewPlatforms } from "./preview-platforms.js"

const lookEvery = Duration.millis(250)

const sweepEvery = Duration.seconds(1)

const verifyEvery = Duration.seconds(5)

const verifyShownDeviceEvery = Duration.seconds(2)

// oxlint-disable-next-line ren/no-comments -- A finger that moves sends many inputs a second, so they share a look. No device turns off and on again within this time, so none of them reaches a device that somebody else started meanwhile.
const trustsDeviceFor = Duration.seconds(3)

const probeWithin = Duration.seconds(30)

const pictureWithin = Duration.seconds(25)

const pingEvery = Duration.seconds(5)

const smallBodyBytes = 1024 * 1024

const maxWaitingBytes = 8 * 1024 * 1024

const forceKillAfter = Duration.seconds(5)

export interface Owner {
  readonly id: HandApi.ProcessID
  readonly brain: Brain.ID
  readonly sessionID: Session.ID | undefined
  readonly group: number
}

export interface Commands {
  readonly ownerOf: (pids: ReadonlyArray<number>) => Effect.Effect<Owner | undefined>
  readonly keep: (id: HandApi.ProcessID) => Effect.Effect<void>
  readonly keepChat: (brain: Brain.ID, sessionID: Session.ID) => Effect.Effect<void>
}

interface Grant {
  readonly ended: Deferred.Deferred<void>
  readonly person: DeviceViews.Person | undefined
  untilMs: number
}

interface AppSocket {
  readonly grantID: Preview.GrantID
  readonly receive: (message: string | Uint8Array<ArrayBuffer>) => Effect.Effect<void>
  readonly close: (code: number, reason: string) => void
}

interface RunDevice {
  readonly reference: PreviewDevice.Reference
  readonly hub: DeviceHub.Device
  readonly views: DeviceViews.Interface
  readonly scope: Scope.Closeable
  readonly isOwn: boolean
}

interface Run {
  readonly id: Preview.RunID
  readonly brain: Brain.ID
  readonly sessionID: Session.ID
  readonly port: number
  readonly directory: string
  readonly listener: Ports.Listener
  readonly owner: Owner | undefined
  readonly device: RunDevice | undefined
  readonly grants: Map<Preview.GrantID, Grant>
  readonly sockets: Map<PreviewFrames.SocketID, AppSocket>
  readonly checking: Semaphore.Semaphore
  nextCheck: Deferred.Deferred<boolean> | undefined
  verifiedAtMs: number
}

type Chat = Pick<Run, "brain" | "sessionID">

const isSameChat = (one: Chat, other: Chat) => one.brain === other.brain && one.sessionID === other.sessionID

const nounOf = (reference: PreviewDevice.Reference) => (reference.platform === "android" ? "emulator" : "simulator")

const hubCommand = /expo-device-hub/u

const consolePort = (serial: string) => Number(serial.slice("emulator-".length))

type Of<Type extends PreviewFrames.Request["type"]> = Extract<PreviewFrames.Request, { readonly type: Type }>

const isInside = (directory: string, path: string) => path === directory || path.startsWith(`${directory}${sep}`)

const failed = (reason: PreviewFrames.FailureReason, message: string) =>
  PreviewFrames.message({ type: "failed", reason, message })

const end = PreviewFrames.message({ type: "end" })

const withoutHost = (headers: PreviewFrames.HeaderList) => headers.filter(([name]) => name.toLowerCase() !== "host")

const hostOf = (run: Run) => `localhost:${run.port}`

const originOf = (run: Run, scheme: "http" | "ws") => `${scheme}://${run.listener.host}:${run.port}`

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const withPings = <E, R>(answer: Stream.Stream<Uint8Array, E, R>) =>
  Stream.merge(answer, Stream.tick(pingEvery).pipe(Stream.drop(1), Stream.as(PreviewFrames.ping)), {
    haltStrategy: "left",
  })

const canClose = (code: number) => code === 1000 || (code >= 3000 && code <= 4999)

const bytesIn = (frames: Stream.Stream<PreviewFrames.Frame, PreviewFrames.Unreadable>) =>
  frames.pipe(
    Stream.takeUntil((frame) => frame.type === "message", { excludeLast: true }),
    Stream.flatMap((frame) => (frame.type === "bytes" ? Stream.make(frame.bytes) : Stream.empty)),
  )

export const make = Effect.fnUntraced(function* (
  commands: Commands,
  platforms: Pick<PreviewPlatforms.Interface, "adb" | "run" | "verify">,
) {
  const runs = new Map<Preview.RunID, Run>()
  const simulatorBoots = new Map<string, Chat & { readonly boot: string }>()
  const restartingSimulators = new Set<string>()
  const attachingDevice = yield* Semaphore.make(1)
  const ownScope = yield* Effect.scope

  const endGrant = (run: Run, id: Preview.GrantID) => {
    const grant = run.grants.get(id)
    run.grants.delete(id)
    return grant ? Deferred.succeed(grant.ended, undefined) : Effect.void
  }

  const drop = (run: Run) =>
    Effect.suspend(() => {
      runs.delete(run.id)
      return Effect.forEach([...run.grants.keys()], (id) => endGrant(run, id), { discard: true }).pipe(
        Effect.andThen(run.device ? Scope.close(run.device.scope, Exit.void) : Effect.void),
      )
    })

  // oxlint-disable-next-line ren/no-comments -- macOS lets two programs listen on one port, on all addresses and on 127.0.0.1, and picks between them. So each one that can get the requests must be of this chat.
  const owned = Effect.fnUntraced(function* (
    chat: Pick<Run, "brain" | "sessionID" | "directory">,
    listeners: ReadonlyArray<Ports.Listener>,
  ) {
    const directory = yield* Effect.promise(() => realpath(chat.directory).catch(() => chat.directory))
    const found = yield* Effect.forEach(listeners, (listener) =>
      Effect.map(commands.ownerOf(listener.lineage), (owner) => ({
        listener,
        owner,
        isOwn: owner
          ? owner.brain === chat.brain && owner.sessionID === chat.sessionID
          : Boolean(listener.directory) && isInside(directory, listener.directory ?? ""),
      })),
    )
    return found.filter(({ listener }) => !found.some((other) => other.listener.host === listener.host && !other.isOwn))
  })

  const isOwnDevice = Effect.fnUntraced(function* (
    chat: Chat,
    reference: PreviewDevice.Reference,
    options: { readonly isRunning: boolean },
  ) {
    if (reference.platform === "ios") {
      if (!options.isRunning) return true
      const own = simulatorBoots.get(reference.id)
      if (!own || !isSameChat(own, chat)) return false
      return Option.contains(yield* DeviceSimulator.bootOf(platforms, reference.id), own.boot)
    }
    const found = yield* Ports.at(consolePort(reference.id))
    const owners = yield* Effect.forEach(found.listeners, (listener) => commands.ownerOf(listener.lineage))
    return owners.some((owner) => owner?.brain === chat.brain && owner.sessionID === chat.sessionID)
  })

  // oxlint-disable-next-line ren/no-comments -- A person can turn off the device that this chat started, and start one of their own that has the same name.
  const isStillOwn = (run: Run, device: RunDevice) =>
    device.isOwn && !restartingSimulators.has(device.reference.id)
      ? isOwnDevice(run, device.reference, { isRunning: true })
      : Effect.succeed(true)

  const stillServes = Effect.fnUntraced(function* (run: Run) {
    const beganAtMs = yield* Clock.currentTimeMillis
    const found = yield* Ports.at(run.port)
    const own = yield* owned(run, found.listeners)
    const serves = own.some(
      ({ listener }) =>
        listener.pid === run.listener.pid &&
        listener.startedAt === run.listener.startedAt &&
        listener.host === run.listener.host,
    )
    if (!serves || (run.device && !(yield* isStillOwn(run, run.device)))) return false
    run.verifiedAtMs = beganAtMs
    return true
  })

  // oxlint-disable-next-line ren/no-comments -- A program can let go of its port and live on while another one takes the port. So a request waits for a check that begins after it. A page asks for many files at once, and all that wait share the next check.
  const isServedNow = (run: Run) =>
    Effect.uninterruptibleMask((restore) => {
      if (run.nextCheck) return restore(Deferred.await(run.nextCheck))
      const next = Deferred.makeUnsafe<boolean>()
      run.nextCheck = next
      const check = Effect.suspend(() => {
        run.nextCheck = undefined
        return stillServes(run)
      })
      return run.checking.withPermit(check).pipe(
        Deferred.into(next),
        // ast-grep-ignore: require-fork-error-handling -- the requests that wait get every failure
        Effect.forkIn(ownScope),
        Effect.andThen(restore(Deferred.await(next))),
      )
    })

  const isServedOrDropped = (run: Run) =>
    Effect.tap(isServedNow(run), (isServed) => (isServed ? Effect.void : drop(run)))

  const find = Effect.fnUntraced(function* (brain: Brain.ID, id: Preview.RunID) {
    const run = runs.get(id)
    if (run?.brain !== brain) return
    if (yield* Ports.isAlive(run.listener)) return run
    yield* drop(run)
    return
  })

  yield* Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    for (const run of runs.values()) {
      for (const [id, grant] of run.grants) if (grant.untilMs <= now) yield* endGrant(run, id)
      if (run.grants.size > 0 && run.owner) yield* commands.keep(run.owner.id)
      if (run.grants.size > 0 && run.device) yield* commands.keepChat(run.brain, run.sessionID)
      const isShown = run.device && run.grants.size > 0
      if (now - run.verifiedAtMs < Duration.toMillis(isShown ? verifyShownDeviceEvery : verifyEvery)) continue
      if (!(yield* stillServes(run))) yield* drop(run)
    }
  }).pipe(Effect.repeat(Schedule.spaced(sweepEvery)), Effect.withErrorReporting, Effect.forkScoped)

  const waitForPort = Effect.fnUntraced(function* (
    port: number,
    untilMs: number,
  ): Effect.fn.Return<Effect.Success<ReturnType<typeof Ports.at>>> {
    const found = yield* Ports.at(port)
    if (found.isTaken || (yield* Clock.currentTimeMillis) >= untilMs) return found
    yield* Effect.sleep(lookEvery)
    return yield* waitForPort(port, untilMs)
  })

  const probe = (run: Run, path: string) =>
    Effect.tryPromise({
      try: async (signal) => {
        const response = await fetch(`${originOf(run, "http")}${path}`, {
          headers: { host: hostOf(run), accept: "text/html,*/*" },
          redirect: "manual",
          signal,
        })
        await response.body?.cancel()
        return response.status
      },
      catch: messageOf,
    }).pipe(
      Effect.timeoutOrElse({ duration: probeWithin, orElse: () => Effect.fail("it took longer than 30 seconds") }),
      Effect.mapError(
        (why) =>
          new PreviewApi.AttachError({
            reason: "noAnswer",
            message: `The app on port ${run.port} runs, but it did not answer ${path}: ${why}.`,
          }),
      ),
    )

  // oxlint-disable-next-line ren/no-comments -- Called only after a start that worked. A simulator that a person turns on later has another boot, and needs their consent. False: this boot has no name, so Ren could not tell it from a later one and never turns it off.
  const rememberBoot = Effect.fnUntraced(function* (chat: Chat, reference: PreviewDevice.Reference) {
    if (reference.platform !== "ios") return true
    const boot = yield* DeviceSimulator.bootOf(platforms, reference.id)
    if (Option.isSome(boot))
      simulatorBoots.set(reference.id, { ...Struct.pick(chat, ["brain", "sessionID"]), boot: boot.value })
    else simulatorBoots.delete(reference.id)
    return Option.isSome(boot)
  })

  // oxlint-disable-next-line ren/no-comments -- Ren turns the simulator off and on itself, so nobody takes the new boot for one of a person.
  const restartOwn = (chat: Chat, reference: PreviewDevice.Reference, restart: DeviceHub.Device["restart"]) =>
    Effect.acquireUseRelease(
      Effect.sync(() => restartingSimulators.add(reference.id)),
      () => restart.pipe(Effect.andThen(rememberBoot(chat, reference)), Effect.asVoid),
      () => Effect.sync(() => restartingSimulators.delete(reference.id)),
    )

  const hubFailed = (error: DeviceHub.Failed) =>
    new PreviewApi.AttachError({ reason: "noAnswer", message: error.message })

  const refuseRival = Effect.fnUntraced(function* (chat: Chat, reference: PreviewDevice.Reference) {
    for (const run of runs.values()) {
      if (run.device?.reference.id !== reference.id || isSameChat(run, chat)) continue
      if (yield* Ports.isAlive(run.listener))
        return yield* new PreviewApi.AttachError({
          reason: "notOwned",
          message: `Another chat shows this ${nounOf(reference)} now. Start another one for this chat.`,
        })
      yield* drop(run)
    }
  })

  const openDevice = Effect.fnUntraced(function* (
    chat: Chat,
    listener: Ports.Listener,
    input: PreviewApi.AttachInput & { readonly device: PreviewDevice.Reference },
  ) {
    const reference = input.device
    const noun = nounOf(reference)
    yield* refuseRival(chat, reference)
    const origin = `http://${listener.host}:${input.port}`
    const listed = yield* DeviceHub.find(origin, reference).pipe(Effect.mapError(hubFailed))
    if (Option.isNone(listed) || (reference.platform === "android" && !listed.value.booted))
      return yield* new PreviewApi.AttachError({
        reason: "notRunning",
        message: `Expo Device Hub on port ${input.port} shows no ${noun} ${reference.id}. Check that the ${noun} exists and that Expo Device Hub runs for it.`,
      })
    if (!listed.value.booted && input.onlyRunning)
      return yield* new PreviewApi.AttachError({ reason: "notRunning", message: `${listed.value.name} is turned off.` })
    const mayStart = yield* isOwnDevice(chat, reference, { isRunning: listed.value.booted })
    if (!mayStart && !input.mayUseRunningDevice)
      return yield* new PreviewApi.AttachError({
        reason: "notOwned",
        message: `This chat did not start ${listed.value.name}. Start another ${noun} from this chat, or ask the person whether Ren may show this one to everyone in the chat.`,
        needsConsent: true,
      })
    const opened = (reference.platform === "android" ? DeviceEmulator : DeviceSimulator).open(
      origin,
      reference.id,
      platforms,
    )
    const hub = mayStart ? { ...opened, restart: restartOwn(chat, reference, opened.restart) } : opened
    yield* hub.start.pipe(Effect.mapError(hubFailed))
    const isOwn = mayStart && (listed.value.booted || (yield* rememberBoot(chat, reference)))
    yield* hub.video.pipe(
      Stream.filter((frame) => frame.kind === "key"),
      Stream.runHead,
      Effect.timeoutOption(pictureWithin),
      Effect.map(Option.flatten),
      Effect.catch(() => Effect.succeedNone),
      Effect.filterOrFail(
        Option.isSome,
        () =>
          new PreviewApi.AttachError({
            reason: "noAnswer",
            message: `${listed.value.name} runs, but it sends no picture. Check the output of Expo Device Hub.`,
          }),
      ),
    )
    return { reference, hub, isOwn, model: `${listed.value.name}, ${listed.value.version}` }
  })

  const attachDevice = Effect.fnUntraced(
    function* (
      brain: Brain.ID,
      input: PreviewApi.AttachInput & { readonly device: PreviewDevice.Reference },
      own: { readonly listener: Ports.Listener; readonly owner: Owner | undefined },
    ) {
      const chat = { brain, sessionID: input.sessionID }
      if (!own.owner)
        return yield* new PreviewApi.AttachError({
          reason: "notOwned",
          message: `This chat did not start the program on port ${input.port}. Start Expo Device Hub from this chat, as a background command.`,
        })
      const opened = yield* openDevice(chat, own.listener, input)
      const before = [...runs.values()].filter(
        (run) => isSameChat(run, chat) && (run.device?.reference.id === input.device.id || run.port === input.port),
      )
      const same = before.find(
        (run) =>
          run.device?.reference.id === input.device.id &&
          run.device.isOwn === opened.isOwn &&
          run.listener.pid === own.listener.pid &&
          run.listener.startedAt === own.listener.startedAt,
      )
      if (same) {
        same.device?.views.setApp(input.device.app)
        return { runID: same.id, status: 200, model: opened.model, isOwnDevice: opened.isOwn }
      }
      yield* Effect.forEach(
        before.filter((run) => run.device?.reference.id === input.device.id || !run.device),
        drop,
        { discard: true },
      )
      const scope = yield* Scope.fork(ownScope)
      const views = yield* DeviceViews.make(opened.hub).pipe(Scope.provide(scope))
      views.setApp(input.device.app)
      const run: Run = {
        id: Preview.RunID.create(),
        ...chat,
        port: input.port,
        directory: input.directory,
        ...Struct.pick(own, ["listener", "owner"]),
        device: {
          ...Struct.pick(opened, ["reference", "hub", "isOwn"]),
          views,
          scope,
        },
        grants: new Map(),
        sockets: new Map(),
        checking: yield* Semaphore.make(1),
        nextCheck: undefined,
        verifiedAtMs: yield* Clock.currentTimeMillis,
      }
      runs.set(run.id, run)
      return { runID: run.id, status: 200, model: opened.model, isOwnDevice: opened.isOwn }
    },
    (attached) => attachingDevice.withPermit(attached),
  )

  const refuseUnready = Effect.fnUntraced(function* (platform: PreviewDevice.Reference["platform"]) {
    const readiness = yield* platforms.verify(platform)
    if (readiness.state !== "unsupported" && readiness.state !== "setupRequired") return
    return yield* new PreviewApi.AttachError({
      reason: "unsupported",
      message: readiness.detail ?? `This computer cannot show ${PreviewPlatform.labels[platform]}.`,
      readiness,
    })
  })

  // oxlint-disable-next-line ren/no-comments -- A device that runs proves that this computer can show it.
  const isRunning = (listener: Ports.Listener, port: number, device: PreviewDevice.Reference) =>
    DeviceHub.find(`http://${listener.host}:${port}`, device).pipe(
      Effect.map(Option.exists((listed) => listed.booted)),
      Effect.catch(() => Effect.succeed(false)),
    )

  const attach = Effect.fn("Previews.attach")(function* (brain: Brain.ID, input: PreviewApi.AttachInput) {
    if (!Ports.isSupported)
      return yield* new PreviewApi.AttachError({
        reason: "unsupported",
        message: "This device can’t show which program owns a port, so it can’t show previews.",
      })
    const device = input.device
    if (device && !(yield* Ports.at(input.port)).isTaken) yield* refuseUnready(device.platform)
    const found = yield* waitForPort(input.port, (yield* Clock.currentTimeMillis) + input.waitMs)
    if (!found.isTaken)
      return yield* new PreviewApi.AttachError({
        reason: "notRunning",
        message: `Nothing answers on port ${input.port}.`,
      })
    const [own] = yield* owned({ brain, ...Struct.pick(input, ["sessionID", "directory"]) }, found.listeners)
    if (!own)
      return yield* new PreviewApi.AttachError({
        reason: "notOwned",
        message: `Port ${input.port} belongs to a program that this chat did not start. Start the app from this chat, on another port if this one is taken.`,
      })
    if (device) {
      if (!(yield* isRunning(own.listener, input.port, device))) yield* refuseUnready(device.platform)
      return yield* attachDevice(brain, Struct.assign(input, { device }), own)
    }
    if (hubCommand.test(yield* Ports.commandOf(own.listener.pid)))
      return yield* new PreviewApi.AttachError({
        reason: "notOwned",
        message: `Expo Device Hub runs on port ${input.port}, and it is no web app. To show an emulator or a simulator, say which one.`,
      })
    const before = [...runs.values()].filter(
      (run) => run.brain === brain && run.sessionID === input.sessionID && run.port === input.port,
    )
    const same = before.find(
      (run) => run.listener.pid === own.listener.pid && run.listener.startedAt === own.listener.startedAt,
    )
    const run: Run = same ?? {
      id: Preview.RunID.create(),
      brain,
      sessionID: input.sessionID,
      port: input.port,
      directory: input.directory,
      ...Struct.pick(own, ["listener", "owner"]),
      device: undefined,
      grants: new Map(),
      sockets: new Map(),
      checking: yield* Semaphore.make(1),
      nextCheck: undefined,
      verifiedAtMs: yield* Clock.currentTimeMillis,
    }
    const status = yield* probe(run, input.path)
    yield* Effect.forEach(
      before.filter((other) => other !== run),
      drop,
      { discard: true },
    )
    runs.set(run.id, run)
    return { runID: run.id, status }
  })

  const lease = Effect.fn("Previews.lease")(function* (
    brain: Brain.ID,
    input: {
      readonly runID: Preview.RunID
      readonly grants: ReadonlyArray<{
        readonly id: Preview.GrantID
        readonly forMs: number
        readonly person?: DeviceViews.Person
      }>
    },
  ) {
    const run = yield* find(brain, input.runID)
    if (!run || (run.device && !(yield* isServedOrDropped(run))))
      return yield* new PreviewApi.RunGoneError({ runID: input.runID })
    const now = yield* Clock.currentTimeMillis
    const kept = new Set(input.grants.map((grant) => grant.id))
    for (const id of run.grants.keys()) if (!kept.has(id)) yield* endGrant(run, id)
    for (const { id, forMs, person } of input.grants) {
      const untilMs = now + forMs
      const known = run.grants.get(id)
      if (known) known.untilMs = untilMs
      else run.grants.set(id, { ended: yield* Deferred.make<void>(), person, untilMs })
    }
  })

  const kill = (pid: number, signal: NodeJS.Signals) => Effect.ignore(Effect.try(() => process.kill(pid, signal)))

  const act = Effect.fn("Previews.act")(function* (
    brain: Brain.ID,
    input: { readonly runID: Preview.RunID; readonly action: PreviewDevice.Action },
  ) {
    const run = yield* find(brain, input.runID)
    if (!run?.device || !(yield* isServedOrDropped(run)))
      return yield* new PreviewApi.RunGoneError({ runID: input.runID })
    return yield* run.device.views
      .act(input.action)
      .pipe(Effect.mapError((error) => new PreviewApi.ActError({ message: error.message })))
  })

  const stopDevice = Effect.fnUntraced(function* (run: Run, device: RunDevice) {
    if (!device.isOwn || !(yield* isStillOwn(run, device))) return false
    simulatorBoots.delete(device.reference.id)
    return yield* device.hub.shutDown.pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    )
  })

  const stop = Effect.fn("Previews.stop")(function* (brain: Brain.ID, runID: Preview.RunID) {
    const run = yield* find(brain, runID)
    if (!run) return yield* new PreviewApi.RunGoneError({ runID })
    yield* drop(run)
    if (!run.device) return yield* stopApp(run)
    const hasStoppedDevice = yield* stopDevice(run, run.device)
    const isShared = [...runs.values()].some((other) => other.listener.pid === run.listener.pid)
    return { ...(isShared ? { hasStoppedApp: false } : yield* stopApp(run)), hasStoppedDevice }
  })

  const stopApp = Effect.fnUntraced(function* (run: Run) {
    if (!run.owner) return { hasStoppedApp: false }
    const group = run.owner.group
    const isShared = [...runs.values()].some((other) => other.owner?.group === group)
    // oxlint-disable-next-line ren/no-comments -- A server can leave the group of the command that started it.
    const signal = (name: NodeJS.Signals) =>
      Effect.forEach(isShared ? [run.listener.pid] : [run.listener.pid, -group], (pid) => kill(pid, name))
    yield* signal("SIGTERM")
    const isAlive = yield* Ports.isAlive(run.listener).pipe(
      Effect.repeat({
        until: (isAlive) => !isAlive,
        schedule: Schedule.spaced(lookEvery),
        times: Math.ceil(Duration.toMillis(forceKillAfter) / Duration.toMillis(lookEvery)),
      }),
    )
    if (!isAlive) return { hasStoppedApp: true }
    yield* signal("SIGKILL")
    yield* Effect.sleep(lookEvery)
    return { hasStoppedApp: !(yield* Ports.isAlive(run.listener)) }
  })

  const bodyOf = Effect.fnUntraced(function* (
    head: Of<"http">,
    frames: Stream.Stream<PreviewFrames.Frame, PreviewFrames.Unreadable>,
  ) {
    if (head.method === "GET" || head.method === "HEAD") return
    const length = Number(head.headers.find(([name]) => name.toLowerCase() === "content-length")?.at(1) ?? Number.NaN)
    if (length <= smallBodyBytes) return Buffer.concat(yield* Stream.runCollect(bytesIn(frames)))
    return Stream.toReadableStream(bytesIn(frames))
  })

  const http = (
    run: Run,
    head: Of<"http">,
    frames: Stream.Stream<PreviewFrames.Frame, PreviewFrames.Unreadable>,
  ): Stream.Stream<Uint8Array> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const body = yield* bodyOf(head, frames)
        if (!(yield* isServedNow(run))) return Stream.make(appStopped)
        const controller = yield* Effect.acquireRelease(
          Effect.sync(() => new AbortController()),
          (aborting) => Effect.sync(() => aborting.abort()),
        )
        const headers = new Headers(withoutHost(head.headers).map(([name, value]): [string, string] => [name, value]))
        headers.set("host", hostOf(run))
        if (body) headers.delete("content-length")
        const response = yield* Effect.tryPromise(() =>
          fetch(`${originOf(run, "http")}${head.path}`, {
            method: head.method,
            headers,
            ...(body && { body, duplex: "half" }),
            redirect: "manual",
            decompress: false,
            timeout: false,
            signal: controller.signal,
          } as RequestInit),
        )
        const source = response.body
        const content = source
          ? Stream.fromReadableStream({ evaluate: () => source, onError: messageOf }).pipe(
              Stream.flatMap((bytes) => Stream.fromIterable(PreviewFrames.parts(bytes))),
            )
          : Stream.empty
        return Stream.make(
          PreviewFrames.message({ type: "response", status: response.status, headers: [...response.headers] }),
        ).pipe(Stream.concat(content), Stream.concat(Stream.make(end)))
      }),
    ).pipe(Stream.catch((error) => Stream.make(failed("noAnswer", `The app did not answer: ${messageOf(error)}`))))

  const connect = (run: Run, head: Of<"connect">): Stream.Stream<Uint8Array> => {
    const waiting = { bytes: 0 }
    return Stream.callback<Uint8Array>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Bun takes headers here; the DOM types do not know them
          const webSocket = new WebSocket(`${originOf(run, "ws")}${head.path}`, {
            headers: Object.fromEntries([...withoutHost(head.headers), ["host", hostOf(run)]]),
            protocols: [...head.protocols],
          } as never)
          webSocket.binaryType = "arraybuffer"
          run.sockets.set(head.socketID, {
            grantID: head.grantID,
            receive: (message) => Effect.sync(() => webSocket.send(message)),
            close: (code, reason) => {
              if (canClose(code)) webSocket.close(code, reason)
              else webSocket.close()
            },
          })
          const finish = (frame: Uint8Array) => {
            Queue.offerUnsafe(queue, frame)
            Queue.endUnsafe(queue)
          }
          webSocket.addEventListener("open", () =>
            Queue.offerUnsafe(queue, PreviewFrames.message({ type: "opened", protocol: webSocket.protocol })),
          )
          webSocket.addEventListener("message", (event) => {
            const data: unknown = event.data
            const frame =
              data instanceof ArrayBuffer ? PreviewFrames.bytes(new Uint8Array(data)) : PreviewFrames.text(String(data))
            waiting.bytes += frame.length
            if (waiting.bytes > maxWaitingBytes || frame.length > PreviewFrames.maxFrameBytes) {
              finish(failed("tooSlow", "The app sends more than this view can read."))
              return webSocket.close()
            }
            Queue.offerUnsafe(queue, frame)
          })
          webSocket.addEventListener("close", (event) =>
            finish(PreviewFrames.message({ type: "close", code: event.code, reason: event.reason })),
          )
          webSocket.addEventListener("error", () => finish(failed("noAnswer", "The app closed the connection.")))
          return webSocket
        }),
        (webSocket) =>
          Effect.sync(() => {
            run.sockets.delete(head.socketID)
            webSocket.close()
          }),
      ),
    ).pipe(
      Stream.tap((frame) =>
        Effect.sync(() => {
          waiting.bytes -= Math.min(waiting.bytes, frame.length)
        }),
      ),
    )
  }

  const send = (
    run: Run,
    head: Of<"send">,
    frames: Stream.Stream<PreviewFrames.Frame, PreviewFrames.Unreadable>,
  ): Stream.Stream<Uint8Array> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const socket = run.sockets.get(head.socketID)
        if (!socket || socket.grantID !== head.grantID)
          return Stream.make(failed("socketGone", "This connection to the app ended."))
        yield* frames.pipe(
          Stream.runForEach((frame) => {
            if (frame.type === "bytes") return socket.receive(frame.bytes)
            if (frame.type === "text") return socket.receive(frame.text)
            const message = frame.type === "message" ? frame.message : undefined
            return Effect.sync(() => message?.type === "close" && socket.close(message.code, message.reason))
          }),
        )
        return Stream.make(end)
      }),
    ).pipe(Stream.catch(() => Stream.make(failed("socketGone", "This connection to the app ended."))))

  const connectDevice = (
    run: Run,
    device: RunDevice,
    head: Of<"connect">,
    person: DeviceViews.Person | undefined,
  ): Stream.Stream<Uint8Array> => {
    if (head.path !== PreviewDevice.path) return Stream.make(notApproved)
    const closed = Deferred.makeUnsafe<void>()
    const view = device.views.connect(PreviewDevice.PartyID.create(), person)
    run.sockets.set(head.socketID, {
      grantID: head.grantID,
      receive: (message) => (typeof message === "string" ? view.receive(message) : Effect.void),
      close: () => void Deferred.doneUnsafe(closed, Effect.void),
    })
    return view.frames.pipe(
      Stream.interruptWhen(Deferred.await(closed)),
      Stream.ensuring(Effect.sync(() => run.sockets.delete(head.socketID))),
    )
  }

  const framesOf = (
    run: Run,
    grant: Grant,
    head: PreviewFrames.Request,
    frames: Stream.Stream<PreviewFrames.Frame, PreviewFrames.Unreadable>,
  ) => {
    if (run.device && head.type === "http") return Stream.make(notApproved)
    if (run.device && head.type === "connect") return connectDevice(run, run.device, head, grant.person)
    if (head.type === "http") return http(run, head, frames)
    return head.type === "connect" ? connect(run, head) : send(run, head, frames)
  }

  const answer = Effect.fnUntraced(function* (
    brain: Brain.ID,
    head: PreviewFrames.Request,
    frames: Stream.Stream<PreviewFrames.Frame, PreviewFrames.Unreadable>,
  ) {
    const run = yield* find(brain, head.runID)
    if (!run) return Stream.make(appStopped)
    const grant = run.grants.get(head.grantID)
    if (!grant || grant.untilMs <= (yield* Clock.currentTimeMillis))
      return Stream.make(failed("grantEnded", "This view of the app ended."))
    const isTrusted =
      head.type !== "connect" &&
      (!run.device || (yield* Clock.currentTimeMillis) - run.verifiedAtMs < Duration.toMillis(trustsDeviceFor))
    if (!isTrusted && !(yield* isServedOrDropped(run))) return Stream.make(appStopped)
    const answered = framesOf(run, grant, head, frames)
    return withPings(answered).pipe(
      Stream.interruptWhen(Deferred.await(grant.ended)),
      Stream.concat(
        Stream.unwrap(
          Effect.map(Deferred.isDone(grant.ended), (isEnded) =>
            isEnded ? Stream.make(failed("grantEnded", "This view of the app ended.")) : Stream.empty,
          ),
        ),
      ),
    )
  })

  const open = (brain: Brain.ID, body: Stream.Stream<Uint8Array>): Stream.Stream<Uint8Array> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const [first, frames] = yield* Stream.peel(PreviewFrames.decode(body), Sink.head<PreviewFrames.Frame>())
        if (Option.isNone(first) || first.value.type !== "message" || !isRequest(first.value.message))
          return Stream.make(unreadable)
        return yield* answer(brain, first.value.message, frames)
      }).pipe(Effect.catch(() => Effect.succeed(Stream.make(unreadable)))),
    )

  return {
    attach,
    lease,
    act,
    stop,
    open,
    refuse: (brain: Brain.ID) =>
      Effect.suspend(() =>
        Effect.forEach(
          [...runs.values()].filter((run) => run.brain === brain),
          drop,
          { discard: true },
        ),
      ),
  }
})

const appStopped = failed("runGone", "The app stopped.")

const notApproved = failed("noAnswer", "A preview of a device answers no other address.")

const unreadable = failed("noAnswer", "The device could not read the request.")

const requestTypes: ReadonlySet<string> = new Set(
  PreviewFrames.Request.members.map((member) => member.fields.type.literal),
)

const isRequest = (message: PreviewFrames.Message): message is PreviewFrames.Request => requestTypes.has(message.type)

export type Interface = Effect.Success<ReturnType<typeof make>>
