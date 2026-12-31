export * as DeviceServer from "./server.js"

import { DriveApi } from "@ren/hand-api/drive-api"
import { HandApi } from "@ren/hand-api/hand-api"
import { HandClient } from "@ren/hand-api/hand-client"
import { HandToken } from "@ren/hand-api/hand-token"
import type { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { Clock, DateTime, Duration, Effect, Layer, Option, Stream, Struct } from "effect"
import { Headers, HttpServerRequest } from "effect/http"
import { RpcSerialization, RpcServer } from "effect/rpc"
import { DriveOperations } from "../drive/operations.js"
import { Executor } from "../executor.js"
import { Server } from "../server.js"
import { Awake } from "./awake.js"

const toleranceSeconds = 60

// oxlint-disable-next-line ren/no-comments -- Ren gives a device its refusals with each connection and through the relay, not with a call. A device updates its own program.
const cloudOnly = [
  "executor.refuseBrain",
  "executor.update",
  "drives.mount",
  "drives.refresh",
  "drives.uploaded",
  "setup.run",
] as const

const HandRpcs = HandApi.AllRpcs.omit(...cloudOnly)

const Rpcs = HandRpcs.merge(DriveApi.Rpcs)

const newKeysEvery = Duration.minutes(1)

export interface Identity {
  readonly machineId: Machine.ID
  readonly generation: number
  readonly publicKeys: ReadonlyArray<Signature.PublicKey>
}

export const contentType = RpcSerialization.ndjson.contentType

const unauthorized = (message: string) => new HandApi.UnauthorizedError({ message })

export const make = Effect.fn("DeviceServer.make")(function* (options: { readonly onCanSleep: Effect.Effect<void> }) {
  const executor = yield* Executor.Service
  const operations = yield* Server.operations
  const awake = yield* Awake.make(options.onCanSleep)
  const state: { identity: Option.Option<Identity>; askedForKeysAtMs: number } = {
    identity: Option.none(),
    askedForKeysAtMs: 0,
  }

  const tokenIn = (authorization: string | undefined) => authorization?.replace(/^bearer /iu, "").trim() ?? ""

  const verified = Effect.fnUntraced(function* (authorization: string | undefined) {
    const token = tokenIn(authorization)
    if (Option.isNone(state.identity)) return yield* unauthorized("Authentication required")
    const identity = state.identity.value
    const verify = (tolerance: number) =>
      Signature.verify(identity.publicKeys, HandToken.Claims, token, { toleranceSeconds: tolerance })
    const found = yield* verify(toleranceSeconds)
    if (Option.isNone(found)) {
      const isExpired = Option.isSome(yield* verify(Number.MAX_SAFE_INTEGER))
      return yield* unauthorized(
        isExpired
          ? `The token expired. The clock of this device says ${DateTime.formatIso(yield* DateTime.now)}.`
          : "Authentication required",
      )
    }
    if (found.value.machine !== identity.machineId || found.value.generation !== identity.generation)
      return yield* unauthorized("Authentication required")
    return found.value
  })

  const refuse = (input: HandApi.RefuseInput) =>
    executor.refuse(input).pipe(
      // oxlint-disable-next-line ren/no-comments -- The refusal counts already. A device that starts again gets it from Ren with its next connection.
      Effect.catch(() => Effect.logWarning("The refusal of a brain was not saved on this device")),
    )

  const handlers = HandRpcs.toLayer(
    HandRpcs.of({
      ...Struct.omit(operations, cloudOnly),
      "awake.hold": (input) => awake.hold(input.forMs),
      "executor.hello": () =>
        Effect.map(executor.platforms.connected, () =>
          Option.match(state.identity, {
            onNone: () => executor.hello,
            onSome: (identity) =>
              Struct.assign(executor.hello, {
                machineId: identity.machineId,
                environmentId: HandToken.oldId(identity.machineId),
              }),
          }),
        ),
    }),
  )

  const authentication = Layer.succeed(HandApi.Authentication)((next, request) =>
    Effect.flatMap(verified(Option.getOrUndefined(Headers.get(request.headers, "authorization"))), (claims) =>
      Server.asCaller(executor, claims, next),
    ),
  )

  // oxlint-disable-next-line ren/no-comments -- A span of a failed call has the text of its error, which can name the command.
  const handler = yield* RpcServer.toHttpEffect(Rpcs, { disableTracing: true }).pipe(
    Effect.provide([handlers, DriveOperations.layer, authentication, RpcSerialization.layerNdjson]),
  )

  return {
    become: (identity: Identity, refusals: ReadonlyArray<HandApi.RefuseInput>) =>
      Effect.sync(() => {
        state.identity = Option.some(identity)
      }).pipe(Effect.andThen(Effect.forEach(refusals, refuse, { discard: true }))),
    refuse,
    // oxlint-disable-next-line ren/no-comments -- Ren gives its public keys with each connection. The relay lets only tokens of Ren through, so an unknown key is a new one. Not more often, in case Ren does not have it either.
    needsNewKeys: Effect.fnUntraced(function* (authorization: string | undefined) {
      const id = yield* Signature.keyIdOf(tokenIn(authorization))
      const isKnown = Option.exists(state.identity, (identity) =>
        identity.publicKeys.some((key) => Option.contains(id, key.id)),
      )
      const now = yield* Clock.currentTimeMillis
      if (Option.isNone(id) || isKnown || now - state.askedForKeysAtMs < Duration.toMillis(newKeysEvery)) return false
      state.askedForKeysAtMs = now
      return true
    }),
    authenticate: Effect.fnUntraced(function* (authorization: string | undefined) {
      const claims = yield* verified(authorization)
      if (!(yield* executor.accepts(claims))) return yield* unauthorized("Authentication required")
    }),
    preview: (body: Stream.Stream<Uint8Array>, authorization: string | undefined) =>
      Stream.unwrap(Effect.map(verified(authorization), (claims) => executor.previews.open(claims.brain, body))),
    answer: (body: Uint8Array<ArrayBuffer>, headers: Readonly<Record<string, string>>) =>
      handler.pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromWeb(new Request(`http://device${HandClient.path}`, { method: "POST", headers, body })),
        ),
      ),
  }
})

export type Interface = Effect.Success<ReturnType<typeof make>>
