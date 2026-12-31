export * as TestRen from "./ren.js"

import { BunHttpServer } from "@effect/platform-bun"
import { DeviceApi } from "@ren/hand-api/device-api"
import { DeviceToken } from "@ren/hand-api/device-token"
import type { HandApi } from "@ren/hand-api/hand-api"
import type { HandToken } from "@ren/hand-api/hand-token"
import { RelayApi } from "@ren/hand-api/relay-api"
import { Brain } from "@ren/schema/brain"
import { Device } from "@ren/schema/device"
import { Identifier } from "@ren/schema/identifier"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { DateTime, Effect, Latch, Layer, Option, Queue, Redacted, Schema } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Recorder } from "./recorder.js"

export interface Report {
  readonly connection: string
  readonly isOnline: boolean
  readonly atMs: number
  readonly isAccepted: boolean
}

export interface Computer {
  readonly device: Device.ID
  readonly machine: Machine.ID
  readonly deviceToken: string
  readonly reports: Queue.Queue<Report>
  readonly renUrl: string
  relayUrl: string
  generation: number
  advancedMs: number
  readonly answering: Latch.Latch
  // oxlint-disable-next-line ren/no-comments -- Runs when the device asks which relay is the right one, before the answer.
  onAsk: Effect.Effect<void>
  connection: string
  connects: number
  browsers: ReadonlyArray<string>
  refusals: ReadonlyArray<HandApi.RefuseInput>
  publicKeys: ReadonlyArray<Signature.PublicKey>
  answers: "yes" | "no" | "removed" | "tooOld"
}

export const keys = await Effect.runPromise(Signature.generate("test"))

export const newKeys = await Effect.runPromise(Signature.generate("new"))

const computers = new Map<string, Computer>()

export const seconds = (computer: Computer) => Math.floor((Date.now() + computer.advancedMs) / 1000)

export const computer = Effect.fnUntraced(function* (renUrl: string, relayUrl: string) {
  const device = Device.ID.create()
  const made: Computer = {
    device,
    machine: Machine.ID.create(),
    deviceToken: `rdt_${crypto.randomUUID()}`,
    reports: yield* Queue.unbounded<Report>(),
    renUrl,
    relayUrl,
    generation: 1,
    advancedMs: 0,
    answering: yield* Latch.make(true),
    onAsk: Effect.void,
    connection: "",
    connects: 0,
    browsers: [],
    refusals: [],
    publicKeys: [keys.publicKey],
    answers: "yes",
  }
  computers.set(made.deviceToken, made)
  return made
})

export const connectTokens = Effect.fnUntraced(function* (
  computer: Computer,
  claims: Partial<Omit<DeviceToken.ConnectClaims, "typ" | "kid">> = {},
) {
  const connection = claims.connection ?? Identifier.suffix(Machine.ID.create())
  return {
    connection,
    connectToken: yield* Signature.sign(keys.privateKey, {
      typ: "device-connect",
      device: computer.device,
      machine: computer.machine,
      generation: computer.generation,
      exp: seconds(computer) + DeviceToken.lifetimeSeconds.connect,
      ...claims,
      connection,
    }),
    reportToken: yield* Signature.sign(keys.privateKey, {
      typ: "device-report",
      device: computer.device,
      connection,
      exp: seconds(computer) + DeviceToken.lifetimeSeconds.report,
    }),
  }
})

export const relayToken = (computer: Computer, device = computer.device) =>
  Signature.sign(keys.privateKey, {
    typ: "device-relay",
    device,
    exp: seconds(computer) + DeviceToken.lifetimeSeconds.relay,
  })

export const handToken = (
  computer: Computer,
  brain: Brain.ID,
  claims: Partial<Omit<HandToken.Claims, "typ" | "kid">> = {},
  key = keys.privateKey,
) =>
  Signature.sign(key, {
    typ: "hand",
    machine: computer.machine,
    generation: computer.generation,
    brain,
    brainGeneration: 1,
    iat: seconds(computer),
    exp: seconds(computer) + 15 * 60,
    ...claims,
  })

const authentication = Layer.succeed(DeviceApi.DeviceAuthentication)({
  bearer: Effect.fnUntraced(function* (effect, options) {
    const found = computers.get(Redacted.value(options.credential))
    if (!found || found.answers === "removed")
      return yield* new DeviceApi.DeviceRemovedError({ message: "This device was removed" })
    return yield* Effect.provideService(effect, DeviceApi.CallingDevice, { deviceId: found.device })
  }),
})

const computerOf = (device: Device.ID) =>
  Effect.fromNullishOr([...computers.values()].find((each) => each.device === device)).pipe(Effect.orDie)

const link = HttpApiBuilder.group(DeviceApi.Api, "device", (handlers) =>
  handlers
    .handle(
      "device.connect",
      Effect.fnUntraced(function* (request) {
        const calling = yield* DeviceApi.CallingDevice
        const found = yield* computerOf(calling.deviceId)
        found.connects += 1
        found.browsers = request.payload.browsers
        yield* found.answering.await
        if (found.answers === "tooOld")
          return yield* new DeviceApi.ExecutorTooOldError({ message: "Update the program", minimum: "9.0.0" })
        const tokens = yield* connectTokens(found)
        return {
          machineId: found.machine,
          generation: found.generation,
          connectUrl: `${found.relayUrl}${RelayApi.paths.connect(found.device)}`,
          connectToken: Redacted.make(tokens.connectToken),
          reportToken: Redacted.make(tokens.reportToken),
          publicKeys: found.publicKeys,
          refusals: found.refusals,
          spaceIds: [],
        }
      }),
    )
    .handle("device.relay", () =>
      Effect.gen(function* () {
        const found = yield* computerOf((yield* DeviceApi.CallingDevice).deviceId)
        yield* found.onAsk
        return { connectUrl: `${found.relayUrl}${RelayApi.paths.connect(found.device)}` }
      }),
    )
    .handle("device.leave", () => Effect.void),
).pipe(Layer.provide(authentication))

const presence = HttpApiBuilder.group(DeviceApi.Api, "presence", (handlers) =>
  handlers.handle(
    "presence.report",
    Effect.fnUntraced(function* (request) {
      const claims = yield* Signature.verify(
        [keys.publicKey],
        DeviceToken.ReportClaims,
        request.headers.authorization.replace("Bearer ", ""),
      ).pipe(Effect.map(Option.getOrThrow))
      const found = yield* computerOf(claims.device)
      if (found.answers === "no") return yield* Effect.die(new Error("Ren is down"))
      const isAccepted = request.payload.isOnline
        ? claims.connection >= found.connection
        : claims.connection === found.connection
      if (isAccepted) found.connection = claims.connection
      yield* Queue.offer(found.reports, {
        connection: claims.connection,
        isOnline: request.payload.isOnline,
        atMs: DateTime.toEpochMillis(request.payload.at),
        isAccepted,
      })
      if (!isAccepted) return yield* new DeviceApi.ReportRefusedError({ message: "Another connection is newer" })
    }),
  ),
)

const listed = HttpApiBuilder.group(DeviceApi.Api, "keys", (handlers) =>
  handlers.handle("keys.list", () => Effect.succeed([keys.publicKey, newKeys.publicKey] as const)),
)

export const serve = Effect.gen(function* () {
  const server = yield* Layer.build(
    HttpRouter.serve(HttpApiBuilder.layer(DeviceApi.Api).pipe(Layer.provide([link, presence, listed])), {
      disableListenLog: true,
      disableLogger: true,
    }).pipe(
      Layer.provideMerge(BunHttpServer.layer({ port: 0, hostname: "127.0.0.1" })),
      Layer.provide(Recorder.silent),
    ),
  )
  return yield* HttpServer.HttpServer.pipe(
    Effect.map((each) => HttpServer.formatAddress(each.address)),
    Effect.provide(server),
  )
})

export const publicKeys = Schema.encodeSync(Signature.PublicKeys)([keys.publicKey, newKeys.publicKey])
