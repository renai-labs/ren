export * as Relay from "./relay.js"

import { DeviceToken } from "@ren/hand-api/device-token"
import { HandApi } from "@ren/hand-api/hand-api"
import { HandToken } from "@ren/hand-api/hand-token"
import type { RelayApi } from "@ren/hand-api/relay-api"
import { RelayFrames } from "@ren/hand-api/relay-frames"
import type { Device } from "@ren/schema/device"
import { Signature } from "@ren/schema/signature"
import {
  Clock,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Schema,
  type Scope,
  Semaphore,
  Stream,
} from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { Alarms } from "./alarms.js"
import { Calls } from "./calls.js"
import { Lines } from "./lines.js"
import { Presence } from "./presence.js"
import { Records } from "./records.js"

export const helloWithin = Duration.seconds(10)

export const reportEvery = Duration.seconds(10)

const reportWithin = Duration.seconds(10)

const reportLifetimeMs = DeviceToken.lifetimeSeconds.report * 1000

export const toleranceSeconds = 60

// oxlint-disable-next-line ren/no-comments -- A hand token lives 15 minutes, and checks allow a minute of clock difference: after this time every token from before has expired.
export const refusedFor = Duration.minutes(16)

export class Keys extends Context.Service<Keys, ReadonlyArray<Signature.PublicKey>>()("@ren/relay/Relay/Keys") {}

export type Admitted = Omit<Lines.Line, "socket">

export interface Interface {
  readonly admit: (
    device: Device.ID,
    headers: { readonly authorization?: string | undefined; readonly reportToken?: string | undefined },
  ) => Effect.Effect<Option.Option<Admitted>>
  readonly opened: (device: Device.ID, line: Lines.Line) => Effect.Effect<void>
  readonly received: (device: Device.ID, connection: string, frame: string | Uint8Array) => Effect.Effect<void>
  readonly heard: (device: Device.ID, connection: string, atMs: number) => Effect.Effect<void>
  readonly closed: (device: Device.ID, connection: string) => Effect.Effect<void>
  readonly tick: (device: Device.ID) => Effect.Effect<void>
  readonly call: (
    device: Device.ID,
    path?: string,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, never, HttpServerRequest.HttpServerRequest | Scope.Scope>
  readonly disconnect: (device: Device.ID, authorization: string | undefined) => Effect.Effect<boolean>
  readonly refuse: (
    device: Device.ID,
    authorization: string | undefined,
    input: RelayApi.RefuseInput,
  ) => Effect.Effect<boolean>
  readonly stop: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/relay/Relay") {}

interface Live {
  readonly calls: Map<string, Calls.Call>
  readonly changing: Semaphore.Semaphore
  readonly reporting: Semaphore.Semaphore
  connection: string
  nextCall: number
  lastCall: number
}

const callRange = 1000

const keyOf = (connection: string, call: number) => `${connection}/${call}`

const decodeType = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ type: Schema.String })))

const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(RelayFrames.FromDevice))

const knownTypes: ReadonlySet<string> = new Set(
  RelayFrames.FromDevice.members.map((member) => member.fields.type.literal),
)

const encodeRefusal = Schema.encodeSync(RelayFrames.Refusal)

export const bearer = (authorization: string | undefined) => authorization?.replace(/^bearer /iu, "").trim() ?? ""

export const unauthorized = HttpServerResponse.jsonUnsafe(
  Schema.encodeSync(HandApi.UnauthorizedError)(new HandApi.UnauthorizedError({ message: "Authentication required" })),
  { status: 401 },
)

const refusal = (info: Records.Info, refused: Pick<RelayFrames.Refusal, "reason" | "wasSent">) =>
  HttpServerResponse.jsonUnsafe(
    encodeRefusal({
      _tag: "RelayRefusal",
      reason: refused.reason,
      wasSent: refused.wasSent,
      offlineSince: info.offlineSinceMs ? DateTime.makeUnsafe(info.offlineSinceMs) : null,
    }),
    { status: RelayFrames.refusalStatus[refused.reason] },
  )

const isRefused = (info: Records.Info, claims: HandToken.Claims, now: number) =>
  info.refusals.some(
    (refused) => refused.brain === claims.brain && claims.iat <= refused.before && refused.untilMs > now,
  )

const withoutExpired = (info: Records.Info, now: number): Records.Info => ({
  ...info,
  usedConnections: info.usedConnections.filter((used) => used.untilMs > now),
  refusals: info.refusals.filter((refused) => refused.untilMs > now),
  // oxlint-disable-next-line ren/no-comments -- While a line is open, Ren must still hear that it closes, however old it is.
  reported: info.line ? info.reported : info.reported.filter((report) => report.untilMs > now),
})

const nextTick = (info: Records.Info) => {
  const times = [
    ...(info.line ? [info.line.heardAtMs + RelayFrames.limits.offlineAfterMs] : []),
    ...(info.line?.stage === "opened" ? [info.line.openedAtMs + Duration.toMillis(helloWithin)] : []),
    ...(info.line?.stage === "greeted" || (!info.line && info.reported.length > 0) ? [info.reportAfterMs] : []),
    ...(info.removedUntilMs ? [info.removedUntilMs] : []),
  ]
  return times.length === 0 ? Option.none<number>() : Option.some(Math.min(...times))
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const keys = yield* Keys
    const lines = yield* Lines.Service
    const records = yield* Records.Service
    const alarms = yield* Alarms.Service
    const presence = yield* Presence.Service
    const devices = new Map<Device.ID, Live>()

    const liveOf = (device: Device.ID) => {
      const known = devices.get(device)
      if (known) return known
      const live: Live = {
        calls: new Map(),
        changing: Semaphore.makeUnsafe(1),
        reporting: Semaphore.makeUnsafe(1),
        connection: "",
        nextCall: 1,
        lastCall: 0,
      }
      devices.set(device, live)
      return live
    }

    const verify = <C extends { readonly kid: string; readonly exp: number }>(
      claims: Schema.Decoder<C>,
      token: string,
    ) => Signature.verify(keys, claims, token, { toleranceSeconds })

    const read = (device: Device.ID) => records.modify(device, (info) => [info, info])

    // oxlint-disable-next-line ren/no-comments -- The record and the line have a store each. A line counts only while the record names its connection.
    const lineIn = (device: Device.ID, info: Records.Info) =>
      Effect.map(
        lines.current(device),
        Option.filter((line) => line.connection === info.line?.connection),
      )

    // oxlint-disable-next-line ren/no-comments -- One at a time for each device: to open a line, to refuse or remove, and to end a line that is silent.
    const changing =
      (device: Device.ID) =>
      <A, E, R>(change: Effect.Effect<A, E, R>) =>
        liveOf(device).changing.withPermit(change)

    const reschedule = (device: Device.ID) => Effect.flatMap(read(device), (info) => alarms.set(device, nextTick(info)))

    const failCalls = (
      device: Device.ID,
      reason: RelayFrames.Refusal["reason"],
      matches: (call: Calls.Call) => boolean,
    ) =>
      Effect.forEach(
        [...liveOf(device).calls.values()].filter(matches),
        (call) => Calls.fail(call, new Calls.Refused({ reason, wasSent: true })),
        { discard: true },
      )

    const closed = Effect.fn("Relay.closed")(function* (device: Device.ID, connection: string) {
      const now = yield* Clock.currentTimeMillis
      const wasCurrent = yield* records.modify(device, (info) =>
        info.line?.connection === connection
          ? [
              true,
              {
                ...info,
                line: null,
                offlineSinceMs: now,
                reportAfterMs: now,
                reported: info.reported.map((report) => ({ ...report, untilMs: now + reportLifetimeMs })),
              },
            ]
          : [false, info],
      )
      yield* lines.forget(device, connection)
      yield* failCalls(device, "lineDropped", (call) => call.line.connection === connection)
      if (!wasCurrent) return
      yield* Effect.logInfo("The line of a device closed").pipe(Effect.annotateLogs({ device }))
      yield* reschedule(device)
    })

    const drop = (device: Device.ID, line: Lines.Line, code: number, reason: string) =>
      line.socket
        .close(code, reason)
        .pipe(
          Effect.andThen(
            Effect.logInfo("The relay closes the line of a device").pipe(Effect.annotateLogs({ device, reason })),
          ),
          Effect.andThen(closed(device, line.connection)),
        )

    const admit = Effect.fn("Relay.admit")(function* (
      device: Device.ID,
      headers: { readonly authorization?: string | undefined; readonly reportToken?: string | undefined },
    ) {
      const reportToken = headers.reportToken ?? ""
      const connect = yield* verify(DeviceToken.ConnectClaims, bearer(headers.authorization))
      const report = yield* verify(DeviceToken.ReportClaims, reportToken)
      if (Option.isNone(connect) || Option.isNone(report)) return Option.none()
      const claims = connect.value
      if (claims.device !== device || report.value.device !== device || report.value.connection !== claims.connection)
        return Option.none()
      const now = yield* Clock.currentTimeMillis
      const isAccepted = yield* records.modify(device, (stored) => {
        const info = withoutExpired(stored, now)
        if (info.removedUntilMs || info.usedConnections.some((used) => used.connection === claims.connection))
          return [false, info]
        const untilMs = (claims.exp + toleranceSeconds) * 1000
        return [
          true,
          { ...info, usedConnections: [...info.usedConnections, { connection: claims.connection, untilMs }] },
        ]
      })
      if (!isAccepted) return Option.none()
      return Option.some({
        connection: claims.connection,
        machineId: claims.machine,
        generation: claims.generation,
        reportToken,
      })
    })

    const opened = Effect.fn("Relay.opened")(
      function* (device: Device.ID, line: Lines.Line) {
        const now = yield* Clock.currentTimeMillis
        const before = yield* lines.current(device)
        if ((yield* read(device)).removedUntilMs)
          return yield* line.socket.close(RelayFrames.closeCodes.removed, "The device was removed")
        if (Option.isSome(before) && before.value.connection > line.connection)
          return yield* line.socket.close(RelayFrames.closeCodes.replaced, "A newer connection is open")
        yield* lines.open(device, line)
        yield* records.modify(device, (info) => [
          undefined,
          {
            ...info,
            line: { connection: line.connection, stage: "opened", openedAtMs: now, heardAtMs: now },
            machine: { machineId: line.machineId, generation: line.generation },
            offlineSinceMs: info.line?.stage === "online" ? now : info.offlineSinceMs,
            reportAfterMs: now,
            lastCall: 0,
          },
        ])
        yield* failCalls(device, "lineDropped", (call) => call.line.connection !== line.connection)
        if (Option.isSome(before))
          yield* before.value.socket.close(RelayFrames.closeCodes.replaced, "A newer connection is open")
        yield* Effect.logInfo("A device opened its line").pipe(Effect.annotateLogs({ device }))
        yield* reschedule(device)
      },
      (change, device) => changing(device)(change),
    )

    const greet = Effect.fnUntraced(function* (device: Device.ID, line: Lines.Line, machineId: string) {
      if (machineId !== line.machineId)
        return yield* drop(device, line, RelayFrames.closeCodes.tokenRefused, "The token is for another machine")
      yield* records.modify(device, (info) => [
        undefined,
        info.line?.connection === line.connection && info.line.stage === "opened"
          ? { ...info, line: { ...info.line, stage: "greeted" } }
          : info,
      ])
      yield* reschedule(device)
    })

    const receivedOfCall = Effect.fnUntraced(function* (
      device: Device.ID,
      connection: string,
      frame: Exclude<RelayFrames.FromDevice, { readonly type: "hello" }>,
    ) {
      const call = liveOf(device).calls.get(keyOf(connection, frame.call))
      if (!call) return true
      switch (frame.type) {
        case "response":
          if (frame.status < 200 || frame.status > 599) return false
          yield* Deferred.succeed(call.answer, { status: frame.status, headers: frame.headers })
          return true
        case "credit":
          return yield* Calls.credit(call, frame.bytes)
        case "failed":
          call.isEnded = true
          yield* Calls.fail(call, new Calls.Refused({ reason: "noAnswer", wasSent: true }))
          return true
        case "end":
          call.isEnded = true
          yield* Deferred.fail(call.answer, new Calls.Refused({ reason: "noAnswer", wasSent: true }))
          yield* Queue.end(call.output)
          return true
      }
    })

    const receivedText = Effect.fnUntraced(function* (device: Device.ID, line: Lines.Line, text: string) {
      if (text.length > RelayFrames.limits.chunkBytes) return false
      const type = decodeType(text)
      if (Option.isNone(type)) return false
      if (!knownTypes.has(type.value.type)) return true
      const frame = decodeFrame(text)
      if (Option.isNone(frame)) return false
      if (frame.value.type !== "hello") return yield* receivedOfCall(device, line.connection, frame.value)
      yield* greet(device, line, frame.value.machineId)
      return true
    })

    const receivedBody = Effect.fnUntraced(function* (device: Device.ID, connection: string, frame: Uint8Array) {
      const size = frame.length - RelayFrames.bodyHeaderBytes
      if (size < 1 || size > RelayFrames.limits.chunkBytes) return false
      const body = RelayFrames.decodeBody(frame)
      const call = liveOf(device).calls.get(keyOf(connection, body.call))
      return call ? yield* Calls.receive(call, body.bytes) : true
    })

    const heard = (device: Device.ID, connection: string, atMs: number) =>
      records.modify(device, (info) => [
        undefined,
        info.line?.connection === connection && info.line.heardAtMs < atMs
          ? { ...info, line: { ...info.line, heardAtMs: atMs } }
          : info,
      ])

    const received = Effect.fnUntraced(function* (device: Device.ID, connection: string, frame: string | Uint8Array) {
      const line = yield* lines.current(device)
      if (Option.isNone(line) || line.value.connection !== connection) return
      if (frame === RelayFrames.ping) {
        yield* heard(device, connection, yield* Clock.currentTimeMillis)
        return yield* line.value.socket.send(RelayFrames.pong)
      }
      const isValid =
        typeof frame === "string"
          ? yield* receivedText(device, line.value, frame)
          : yield* receivedBody(device, connection, frame)
      if (!isValid) yield* drop(device, line.value, RelayFrames.closeCodes.badFrame, "The relay cannot read a frame")
    })

    const reportOnline = Effect.fnUntraced(function* (device: Device.ID, line: Lines.Line, now: number) {
      const own = {
        connection: line.connection,
        reportToken: line.reportToken,
        untilMs: now + reportLifetimeMs,
      }
      yield* records.modify(device, (info) => [
        undefined,
        { ...info, reported: [...info.reported.filter((each) => each.connection !== own.connection), own] },
      ])
      const answer = yield* tellRen(device, { token: line.reportToken, isOnline: true, atMs: now })
      if (answer === "refused") {
        yield* records.modify(device, (info) => [
          undefined,
          { ...info, reported: info.reported.filter((each) => each.connection !== own.connection) },
        ])
        return yield* drop(device, line, RelayFrames.closeCodes.replaced, "Ren has a newer connection")
      }
      if (answer === "unanswered") return
      const isCurrent = yield* records.modify(device, (info) =>
        info.line?.connection === line.connection
          ? [true, { ...info, line: { ...info.line, stage: "online" }, offlineSinceMs: null, reported: [own] }]
          : [false, info],
      )
      if (isCurrent)
        yield* line.socket.send(
          JSON.stringify({
            type: "welcome",
            connection: line.connection,
            features: [RelayFrames.features.alive],
          } satisfies RelayFrames.FromRelay),
        )
    })

    const reportOffline = Effect.fnUntraced(function* (device: Device.ID, info: Records.Info, now: number) {
      yield* Effect.forEach(
        info.reported,
        Effect.fnUntraced(function* (each) {
          const answer = yield* tellRen(device, {
            token: each.reportToken,
            isOnline: false,
            atMs: info.offlineSinceMs ?? now,
          })
          if (answer !== "unanswered")
            yield* records.modify(device, (latest) => [
              undefined,
              { ...latest, reported: latest.reported.filter((other) => other.connection !== each.connection) },
            ])
        }),
        { discard: true },
      )
    })

    const tellRen = (
      device: Device.ID,
      input: { readonly token: string; readonly isOnline: boolean; readonly atMs: number },
    ) =>
      presence.report({ token: input.token, isOnline: input.isOnline, at: DateTime.makeUnsafe(input.atMs) }).pipe(
        Effect.timeoutOrElse({
          duration: reportWithin,
          orElse: () => Effect.fail(new Presence.Unanswered({ message: "Ren did not answer in time" })),
        }),
        Effect.catch((error) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            yield* records.modify(device, (info) => [
              undefined,
              { ...info, reportAfterMs: now + Duration.toMillis(reportEvery) },
            ])
            yield* Effect.logWarning(error.message).pipe(Effect.annotateLogs({ device }))
            return "unanswered" as const
          }),
        ),
      )

    const checkLine = Effect.fnUntraced(function* (device: Device.ID, now: number) {
      const info = yield* read(device)
      const line = yield* lineIn(device, info)
      if (!info.line) return
      if (Option.isNone(line)) return yield* closed(device, info.line.connection)
      if (now >= info.line.heardAtMs + RelayFrames.limits.offlineAfterMs)
        return yield* drop(device, line.value, 1000, "The device sent no ping")
      if (info.line.stage === "opened" && now >= info.line.openedAtMs + Duration.toMillis(helloWithin))
        return yield* drop(device, line.value, RelayFrames.closeCodes.badFrame, "The device sent no hello")
      if (info.line.stage === "online")
        yield* line.value.socket.send(JSON.stringify({ type: "alive" } satisfies RelayFrames.FromRelay))
    })

    const report = Effect.fnUntraced(function* (device: Device.ID) {
      const now = yield* Clock.currentTimeMillis
      const info = yield* records.modify(device, (stored) => {
        const isOver = Boolean(stored.removedUntilMs && stored.removedUntilMs <= now)
        const kept = isOver ? Records.empty : withoutExpired(stored, now)
        return [kept, kept]
      })
      if (now < info.reportAfterMs) return
      const line = yield* lineIn(device, info)
      if (Option.isNone(line)) return yield* reportOffline(device, info, now)
      if (info.line?.stage === "greeted") yield* reportOnline(device, line.value, now)
    })

    const tick = Effect.fn("Relay.tick")(function* (device: Device.ID) {
      yield* checkLine(device, yield* Clock.currentTimeMillis).pipe(changing(device))
      yield* liveOf(device).reporting.withPermit(report(device))
      yield* reschedule(device)
    })

    const reasonToRefuse = (info: Records.Info, claims: HandToken.Claims, options: { now: number; bytes: number }) => {
      if (info.removedUntilMs) return Option.some("deviceRemoved" as const)
      if (isRefused(info, claims, options.now)) return Option.some("brainRefused" as const)
      if (info.line?.stage !== "online") return Option.some("deviceOffline" as const)
      if (options.bytes > RelayFrames.limits.requestBytes) return Option.some("tooLarge" as const)
      return Option.none()
    }

    // oxlint-disable-next-line ren/no-comments -- The record keeps how far the numbers of a line are given out, in steps, so that a relay that woke from its storage gives none again.
    const newCallId = Effect.fnUntraced(function* (device: Device.ID, connection: string) {
      const live = liveOf(device)
      if (live.connection !== connection || live.nextCall > live.lastCall) {
        const lastCall = yield* records.modify(device, (info) => [
          info.lastCall + callRange,
          { ...info, lastCall: info.lastCall + callRange },
        ])
        Object.assign(live, { connection, nextCall: lastCall - callRange + 1, lastCall })
      }
      const id = live.nextCall
      live.nextCall += 1
      return id
    })

    const finish = (device: Device.ID, call: Calls.Call, startedAtMs: number) =>
      Effect.gen(function* () {
        liveOf(device).calls.delete(keyOf(call.line.connection, call.id))
        yield* Calls.cancel(call)
        yield* Effect.logDebug("A call of a device ended").pipe(
          Effect.annotateLogs({
            device,
            call: call.id,
            requestBytes: call.requestBytes,
            answerBytes: call.answerBytes,
            ms: (yield* Clock.currentTimeMillis) - startedAtMs,
          }),
        )
      })

    const call = Effect.fn("Relay.call")(function* (device: Device.ID, path?: string) {
      const request = yield* HttpServerRequest.HttpServerRequest
      const token = yield* verify(HandToken.Claims, bearer(request.headers.authorization))
      if (Option.isNone(token)) return unauthorized
      const claims = token.value
      const now = yield* Clock.currentTimeMillis
      const info = yield* read(device)
      if (info.machine && (info.machine.machineId !== claims.machine || info.machine.generation !== claims.generation))
        return unauthorized
      const bytes = path ? 0 : Number(request.headers["content-length"] ?? 0)
      const reason = reasonToRefuse(info, claims, { now, bytes })
      if (Option.isSome(reason)) return refusal(info, { reason: reason.value, wasSent: false })
      const line = yield* lineIn(device, info)
      if (Option.isNone(line)) {
        if (info.line) yield* closed(device, info.line.connection)
        return refusal(yield* read(device), { reason: "deviceOffline", wasSent: false })
      }
      const id = yield* newCallId(device, line.value.connection)
      const opened = yield* Effect.acquireRelease(
        Calls.make(id, line.value, claims, path).pipe(
          Effect.tap((made) => Effect.sync(() => liveOf(device).calls.set(keyOf(line.value.connection, id), made))),
        ),
        (made) => finish(device, made, now),
      )
      yield* Calls.open(opened, {
        authorization: request.headers.authorization ?? "",
        "content-type": request.headers["content-type"] ?? "",
      })
      yield* Calls.upload(opened, request.stream).pipe(Effect.withErrorReporting, Effect.forkScoped)
      // oxlint-disable-next-line ren/no-comments -- The answer to the brain starts at its first byte. Until then a line that drops can still be told as a refusal, and an HTTP server that closes a quiet response has none to close.
      return yield* Effect.all([Deferred.await(opened.answer), Calls.first(opened)]).pipe(
        Effect.map(([answer, first]) =>
          HttpServerResponse.stream(Stream.concat(Stream.fromIterable(first), Calls.download(opened)), answer),
        ),
        Effect.catch((refused) => Effect.map(read(device), (latest) => refusal(latest, refused))),
      )
    })

    const isFromRen = (device: Device.ID, authorization: string | undefined) =>
      Effect.map(
        verify(DeviceToken.RelayClaims, bearer(authorization)),
        Option.exists((claims) => claims.device === device),
      )

    // oxlint-disable-next-line ren/no-comments -- The token first: an unknown caller must leave nothing in the memory of the relay, and wait for no change of a device.
    const byRen = Effect.fnUntraced(function* (
      device: Device.ID,
      authorization: string | undefined,
      change: Effect.Effect<void>,
    ) {
      if (!(yield* isFromRen(device, authorization))) return false
      yield* change.pipe(changing(device))
      return true
    })

    const disconnect = Effect.fn("Relay.disconnect")((device: Device.ID, authorization: string | undefined) =>
      byRen(
        device,
        authorization,
        Effect.gen(function* () {
          const removedUntilMs = (yield* Clock.currentTimeMillis) + Duration.toMillis(refusedFor)
          yield* records.modify(device, (info) => [undefined, { ...info, removedUntilMs }])
          yield* failCalls(device, "deviceRemoved", () => true)
          const line = yield* lines.current(device)
          if (Option.isSome(line))
            yield* drop(device, line.value, RelayFrames.closeCodes.removed, "The device was removed")
          yield* reschedule(device)
        }),
      ),
    )

    const refuse = Effect.fn("Relay.refuse")(
      (device: Device.ID, authorization: string | undefined, input: RelayApi.RefuseInput) =>
        byRen(
          device,
          authorization,
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            const latest = yield* records.modify(device, (stored) => {
              const info = withoutExpired(stored, now)
              const known = new Map(info.refusals.map((refused) => [refused.brain, refused]))
              const untilMs = now + Duration.toMillis(refusedFor)
              for (const { brain, before } of input.refusals)
                known.set(brain, { brain, before: Math.max(before, known.get(brain)?.before ?? 0), untilMs })
              return [known, { ...info, refusals: [...known.values()] }]
            })
            yield* failCalls(device, "brainRefused", (each) => {
              const refused = latest.get(each.claims.brain)
              return Boolean(refused) && each.claims.iat <= (refused?.before ?? 0)
            })
            const line = yield* lines.current(device)
            if (Option.isNone(line)) return
            const brains = new Set(input.refusals.map((refused) => refused.brain))
            yield* Effect.forEach(
              brains,
              (brain) =>
                line.value.socket.send(
                  JSON.stringify({
                    type: "stopBrain",
                    brain,
                    before: latest.get(brain)?.before ?? 0,
                  } satisfies RelayFrames.FromRelay),
                ),
              { discard: true },
            )
          }),
        ),
    )

    const stop = Effect.suspend(() =>
      Effect.forEach(
        devices.keys(),
        Effect.fnUntraced(function* (device) {
          const line = yield* lines.current(device)
          if (Option.isNone(line)) return
          yield* line.value.socket.send(JSON.stringify({ type: "reconnect" } satisfies RelayFrames.FromRelay))
          yield* drop(device, line.value, 1001, "The relay stops")
        }),
        { discard: true },
      ),
    )

    return Service.of({ admit, opened, received, heard, closed, tick, call, disconnect, refuse, stop })
  }),
)
