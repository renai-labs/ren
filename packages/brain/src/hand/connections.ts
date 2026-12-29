export * as HandConnections from "./connections.js"

import { HandApi } from "@ren/hand-api/hand-api"
import { HandClient } from "@ren/hand-api/hand-client"
import type { Credential } from "@ren/schema/credential"
import type { Hand } from "@ren/schema/hand"
import { Session } from "@ren/schema/session"
import {
  Clock,
  Context,
  DateTime,
  Duration,
  Effect,
  Exit,
  Layer,
  RcMap,
  Redacted,
  Ref,
  Schema,
  Scope,
  SynchronizedRef,
} from "effect"
import { HttpClient } from "effect/http"
import { HandAccess } from "./access.js"
import { HandError } from "./error.js"

export class Unavailable extends Schema.TaggedError<Unavailable>()("HandConnections.Unavailable", {
  sessionId: Session.ID,
  failure: HandError.Failed,
}) {
  override get message(): string {
    return this.failure.message
  }
}

export const failureOf = (value: unknown): HandError.Failed | undefined => {
  if (value instanceof HandError.Failed) return value
  if (value instanceof Unavailable) return value.failure
  if (value instanceof HandClient.TokenUnavailable && value.cause instanceof Unavailable) return value.cause.failure
  if (value instanceof HandApi.TokenExpiredError) return HandError.failed("clockWrong", "The device clock is wrong.")
  if (value instanceof HandApi.UnauthorizedError)
    return HandError.failed("tokenRefused", "The device refused the access token from Ren.")
  if (HandClient.isNoAnswer(value)) return HandError.failed("lostDuringCall", "The device stopped answering.")
  return undefined
}

export const refreshBefore = Duration.minutes(5)

export const retryRenAfter = Duration.seconds(30)

const isSameHand = (held: Hand.Access, fresh: Hand.Access) =>
  fresh.url.href === held.url.href &&
  fresh.generation === held.generation &&
  fresh.directory === held.directory &&
  fresh.egress === held.egress

export interface Connection {
  readonly hello: HandApi.Hello
  readonly client: HandClient.Client
  readonly generation: Hand.Access["generation"]
  readonly egress: Hand.Access["egress"]
}

// oxlint-disable-next-line ren/no-comments -- The env vars of each pull: real values, and ren:<LABEL> placeholders that only an egress makes work.
export interface Env {
  readonly variables: Readonly<Record<string, string>>
  readonly placeholders: Readonly<Record<string, string>>
  readonly decryptList?: Credential.DecryptList
}

export interface Interface {
  readonly connect: (sessionId: Session.ID) => Effect.Effect<Connection, Unavailable, Scope.Scope>
  // oxlint-disable-next-line ren/no-comments -- Env vars the host adds to every process a session starts, read at each start.
  readonly env?: Effect.Effect<Env>
  readonly release: (sessionId: Session.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Closes every connection after Ren applied another hand at the brain's start or wake; the next call of each session asks Ren for its access again.
  readonly reset: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/HandConnections") {}

interface Entry {
  readonly connection: Connection
  readonly checkAccess: Effect.Effect<void, Unavailable>
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const handAccess = yield* HandAccess.Service
    const http = yield* HttpClient.HttpClient
    const liveEntries = new Map<Session.ID, Scope.Closeable>()
    // oxlint-disable-next-line ren/no-comments -- Sessions whose hand gave no answer; their next access asks Ren to check the machine.
    const unanswered = new Set<Session.ID>()
    const openAccess = Effect.fn("HandConnections.openAccess")(function* (sessionId: Session.ID) {
      const opened = yield* handAccess.open(sessionId, { unreachable: unanswered.has(sessionId) }).pipe(Effect.result)
      if (opened._tag === "Success") return opened.success
      if (opened.failure._tag === "HandAccess.NotFound")
        return yield* HandError.failed("noHand", "This chat has no device.")
      return yield* HandError.failed(
        "renUnreachable",
        "Ren couldn't get access to the device.",
        DateTime.addDuration(yield* DateTime.now, retryRenAfter),
      )
    })

    const connections: RcMap.RcMap<Session.ID, Entry, Unavailable> = yield* RcMap.make({
      idleTimeToLive: Duration.infinity,
      lookup: Effect.fn("HandConnections.lookup")(function* (sessionId: Session.ID) {
        const entryScope = yield* Effect.scope
        const attempt = yield* Scope.fork(entryScope)
        liveEntries.set(sessionId, attempt)
        const isCurrent = () => liveEntries.get(sessionId) === attempt
        const invalidateSelf = Effect.suspend(() =>
          isCurrent() ? RcMap.invalidate(connections, sessionId) : Effect.void,
        )
        const changed = () =>
          new Unavailable({ sessionId, failure: HandError.failed("noAnswer", "The device connection changed.") })
        return yield* Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              if (isCurrent()) liveEntries.delete(sessionId)
            }),
          )
          const access = yield* openAccess(sessionId).pipe(
            Effect.mapError((failure) => new Unavailable({ sessionId, failure })),
          )
          if (!isCurrent()) return yield* changed()
          const receivedAtMs = yield* Clock.currentTimeMillis
          const refreshWindow = Duration.min(
            refreshBefore,
            Duration.millis((DateTime.toEpochMillis(access.expiresAt) - receivedAtMs) / 3),
          )
          const storedAccess = yield* SynchronizedRef.make(access)
          const ready = yield* Ref.make(false)
          const refusedToken = yield* Ref.make<string | undefined>(undefined)
          const retryRefreshAtMs = yield* Ref.make(0)
          const freshAccess = SynchronizedRef.updateAndGetEffect(storedAccess, (latest) =>
            Effect.gen(function* () {
              const isRefused = (yield* Ref.get(refusedToken)) === Redacted.value(latest.token)
              const now = yield* Clock.currentTimeMillis
              const remainingMs = DateTime.toEpochMillis(latest.expiresAt) - now
              if (
                !isRefused &&
                remainingMs > 0 &&
                (remainingMs > Duration.toMillis(refreshWindow) || now < (yield* Ref.get(retryRefreshAtMs)))
              )
                return latest
              const renewed = yield* openAccess(sessionId).pipe(Effect.result)
              if (!isCurrent()) return yield* changed()
              if (renewed._tag === "Failure") {
                const failedAtMs = yield* Clock.currentTimeMillis
                if (
                  renewed.failure.kind === "final" ||
                  isRefused ||
                  DateTime.toEpochMillis(latest.expiresAt) <= failedAtMs
                ) {
                  yield* invalidateSelf
                  return yield* new Unavailable({ sessionId, failure: renewed.failure })
                }
                yield* Ref.set(retryRefreshAtMs, failedAtMs + Duration.toMillis(retryRenAfter))
                yield* Effect.logWarning(
                  `Could not refresh the access of session ${sessionId}: ${renewed.failure.what}`,
                )
                return latest
              }
              if (!isSameHand(latest, renewed.success)) {
                yield* invalidateSelf
                if (latest.generation === renewed.success.generation) return yield* changed()
                return yield* new Unavailable({
                  sessionId,
                  failure: HandError.failed("replaced", "This chat has a new device. Files from the old one are gone."),
                })
              }
              yield* Ref.set(retryRefreshAtMs, 0)
              return renewed.success
            }),
          )
          const client = yield* HandClient.make({
            url: access.url,
            token: (rpc) =>
              freshAccess.pipe(
                // oxlint-disable-next-line ren/no-comments -- A command started before a replacement must still be stopped on the original device.
                Effect.catchIf(
                  (error) => rpc === "process.kill" && (error.failure.code === "replaced" || !isCurrent()),
                  () => SynchronizedRef.get(storedAccess),
                ),
                Effect.flatMap((latest) =>
                  !isCurrent() && rpc !== "process.kill" && rpc !== "process.output" && rpc !== "process.heartbeat"
                    ? Effect.fail(changed())
                    : Effect.succeed(Redacted.value(latest.token)),
                ),
              ),
            onNoAnswer: Effect.gen(function* () {
              if (!isCurrent()) return
              unanswered.add(sessionId)
              if (yield* Ref.get(ready)) yield* invalidateSelf
            }),
            onRefused: (token) => Ref.set(refusedToken, token),
          }).pipe(Effect.provideService(HttpClient.HttpClient, http))
          const unreachableBecause = (cause: unknown) => {
            const failure = failureOf(cause)
            return new Unavailable({
              sessionId,
              failure:
                !failure || failure.code === "lostDuringCall"
                  ? HandError.failed("noAnswer", "The device does not answer.")
                  : failure,
            })
          }
          const hello = yield* client["executor.hello"]().pipe(
            Effect.retry({
              times: 1,
              while: (error) =>
                error._tag === "RpcClientError" &&
                error.reason._tag === "HttpError" &&
                error.reason.kind === "TransportError",
            }),
            Effect.mapError(unreachableBecause),
          )
          if (hello.protocol !== HandApi.protocol)
            return yield* new Unavailable({
              sessionId,
              failure: HandError.failed("incompatible", "This device and Ren use incompatible versions."),
            })
          yield* client["files.mkdir"]({ path: access.directory }).pipe(
            Effect.mapError((error) =>
              error._tag === "FileSystemError"
                ? new Unavailable({
                    sessionId,
                    failure: HandError.failed(
                      "folderFailed",
                      `Could not create the chat folder: ${error.message.replaceAll(access.directory, "the chat folder").replaceAll(sessionId, "this chat")}.`,
                    ),
                  })
                : unreachableBecause(error),
            ),
          )
          if (!isCurrent()) return yield* changed()
          unanswered.delete(sessionId)
          yield* Ref.set(ready, true)
          return {
            connection: { hello, client, generation: access.generation, egress: access.egress },
            checkAccess: Effect.asVoid(freshAccess),
          }
        }).pipe(
          Scope.provide(attempt),
          Effect.onError(() => invalidateSelf.pipe(Effect.andThen(Scope.close(attempt, Exit.void)))),
        )
      }),
    })
    return Service.of({
      reset: Effect.gen(function* () {
        const keys = [...(yield* RcMap.keys(connections))]
        unanswered.clear()
        liveEntries.clear()
        yield* Effect.forEach(keys, (sessionId) => RcMap.invalidate(connections, sessionId), { discard: true })
      }).pipe(Effect.withSpan("HandConnections.reset")),
      connect: Effect.fn("HandConnections.connect")(function* (sessionId: Session.ID) {
        const entry = yield* RcMap.get(connections, sessionId)
        yield* entry.checkAccess
        return entry.connection
      }),
      release: Effect.fn("HandConnections.release")(function* (sessionId: Session.ID) {
        yield* RcMap.invalidate(connections, sessionId)
        yield* handAccess
          .renew(sessionId)
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning(`Could not renew the reservation of session ${sessionId}: ${error.message}`),
            ),
          )
      }),
    })
  }),
)
