export * as HandConnections from "./connections.js"

import type { DriveCopy } from "@ren/hand-api/drive-copy"
import { HandApi } from "@ren/hand-api/hand-api"
import { HandClient } from "@ren/hand-api/hand-client"
import { PreviewClient } from "@ren/hand-api/preview-client"
import type { PreviewFrames } from "@ren/hand-api/preview-frames"
import type { RelayFrames } from "@ren/hand-api/relay-frames"
import type { Credential } from "@ren/schema/credential"
import type { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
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
  type Result,
  Schema,
  Scope,
  Stream,
} from "effect"
import { HttpClient } from "effect/http"
import { CurrentToken } from "../current-token.js"
import { HandAccess } from "./access.js"
import { HandCheckpoints } from "./checkpoints.js"
import { HandError } from "./error.js"

export class Unavailable extends Schema.TaggedError<Unavailable>()("HandConnections.Unavailable", {
  sessionId: Session.ID,
  failure: HandError.Failed,
}) {
  override get message(): string {
    return this.failure.message
  }
}

// oxlint-disable-next-line ren/no-comments -- A call that the device got may have run, whatever happened to its answer.
const refused = (refusal: Pick<RelayFrames.Refusal, "reason" | "wasSent">) => {
  if (refusal.wasSent) return HandError.failed("lineDropped", "The connection to the device dropped.")
  switch (refusal.reason) {
    case "deviceOffline":
    case "lineDropped":
      return HandError.failed("offline", "The device is offline.")
    case "noAnswer":
      return HandError.failed("noAnswer", "The device did not answer.")
    case "brainRefused":
      return HandError.failed("spaceRemoved", "This space can no longer use the device.")
    case "deviceRemoved":
      return HandError.failed("deviceRemoved", "The device was removed from Ren.")
    case "tooLarge":
      return HandError.failed("tooLarge", "The call is too large for the device.")
  }
}

export const failureOf = (value: unknown): HandError.Failed | undefined => {
  if (value instanceof HandError.Failed) return value
  if (value instanceof Unavailable) return value.failure
  if (value instanceof HandClient.TokenUnavailable && value.cause instanceof Unavailable) return value.cause.failure
  if (value instanceof HandApi.TokenExpiredError) return HandError.failed("clockWrong", "The device clock is wrong.")
  if (value instanceof HandApi.UnauthorizedError)
    return HandError.failed("tokenRefused", "The device refused the access token from Ren.")
  const refusal = value instanceof PreviewClient.Unreached ? value.refusal : HandClient.refusalOf(value)
  if (refusal) return refused(refusal)
  if (value instanceof PreviewClient.Unreached) return HandError.failed("noAnswer", "The device did not answer.")
  if (HandClient.isNoAnswer(value)) return HandError.failed("lostDuringCall", "The device stopped answering.")
  return undefined
}

export const refreshBefore = Duration.minutes(5)

const holdWithin = Duration.seconds(10)

// oxlint-disable-next-line ren/no-comments -- A server that a chat leaves running must not keep a person's computer awake for ever. A machine in the cloud has the same limit.
const backgroundFor = Duration.hours(2)

const canGetKeys = (access: Hand.Access) => access.canGetKeys !== false

const isSameHand = (held: Hand.Access, fresh: Hand.Access) =>
  fresh.url.href === held.url.href &&
  fresh.generation === held.generation &&
  fresh.directory === held.directory &&
  fresh.egress === held.egress &&
  canGetKeys(fresh) === canGetKeys(held)

export interface Connection {
  readonly hello: HandApi.Hello
  readonly client: HandClient.Client
  readonly directory: Hand.Access["directory"]
  readonly preview: (
    request: PreviewFrames.Request,
    body?: Uint8Array | Stream.Stream<Uint8Array>,
  ) => Stream.Stream<PreviewFrames.Frame, PreviewClient.Unreached | Unavailable>
  readonly generation: Hand.Access["generation"]
  readonly egress: Hand.Access["egress"]
  readonly canGetKeys: boolean
  readonly abilities: Hand.Access["abilities"]
  readonly template: Hand.Access["template"]
}

// oxlint-disable-next-line ren/no-comments -- The env vars of each pull: values that are no secret, the real values of delivered keys, and ren:<LABEL> placeholders that only an egress makes work.
export interface Env {
  readonly variables: Readonly<Record<string, string>>
  readonly delivered?: Readonly<Record<string, string>>
  readonly placeholders: Readonly<Record<string, string>>
  readonly decryptList?: Credential.DecryptList
}

export interface Interface {
  readonly connect: (sessionId: Session.ID) => Effect.Effect<Connection, Unavailable, Scope.Scope>
  // oxlint-disable-next-line ren/no-comments -- Env vars the host adds to every process a session starts, read at each start.
  readonly env?: Effect.Effect<Env>
  // oxlint-disable-next-line ren/no-comments -- Whether the chat's hand answers now. It takes a few seconds at most, and no time when the last call got no answer.
  readonly answers: (sessionId: Session.ID) => Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- Ren’s links to the files of a chat’s drives, for a chat on a person’s own device.
  readonly links?: (sessionId: Session.ID) => DriveCopy.Ren
  readonly release: (sessionId: Session.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Ends each connection of a chat that moves, also the one of work that goes on after its turn. The next call asks Ren again.
  readonly drop: (sessionId: Session.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Copies the chat's unpushed work to Ren in the background, if its hand is a person's device. It opens no connection: a chat that did not use its device since the last release has nothing new there.
  readonly checkpoint: (sessionId: Session.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Closes every connection after Ren applied another hand at the brain's start or wake; the next call of each session asks Ren for its access again.
  readonly reset: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Names every chat that works now. A device that such a chat uses stays awake for two minutes more, from the chat's first call on. The caller names them again while they work, so a brain that stops lets each device sleep. A background command does so for two hours after the last turn. A device that sends the last copy of a chat's work stays awake too. True when a device must stay awake after the turns too, so the caller has to come again.
  readonly keepAwake: (working: Working) => Effect.Effect<boolean>
  readonly lost: Lost
}

// oxlint-disable-next-line ren/no-comments -- The last command of each chat that ran when its device went away.
export interface Lost {
  readonly note: (sessionId: Session.ID, failure: HandError.Failed) => Effect.Effect<void>
  readonly since: (sessionId: Session.ID, atMs: number) => Effect.Effect<HandError.Failed | undefined>
}

export const makeLost = (): Lost => {
  const last = new Map<Session.ID, { readonly failure: HandError.Failed; readonly atMs: number }>()
  return {
    note: (sessionId, failure) =>
      Effect.map(Clock.currentTimeMillis, (atMs) => void last.set(sessionId, { failure, atMs })),
    since: (sessionId, atMs) =>
      Effect.sync(() => {
        const found = last.get(sessionId)
        return found && found.atMs >= atMs ? found.failure : undefined
      }),
  }
}

export interface Working {
  // oxlint-disable-next-line ren/no-comments -- In a turn that does not wait for a person: the device counts once the turn used it.
  readonly turns: ReadonlySet<Session.ID>
  // oxlint-disable-next-line ren/no-comments -- With a command that still runs after its turn.
  readonly background: ReadonlySet<Session.ID>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/HandConnections") {}

const answersWithin = Duration.seconds(3)

interface Entry {
  readonly connection: Connection
  readonly access: Hand.Access
  readonly checkAccess: Effect.Effect<void, Unavailable>
  readonly hold: Effect.Effect<void>
}

interface Borrowed {
  readonly access: Hand.Access
  retired?: Unavailable
}

interface SessionEntries {
  current?: Scope.Closeable
  // oxlint-disable-next-line ren/no-comments -- The access of the current connection, once it is open.
  access?: Hand.Access
  revision: number
  readonly borrowed: Set<Borrowed>
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const handAccess = yield* HandAccess.Service
    const http = yield* HttpClient.HttpClient
    const layerScope = yield* Effect.scope
    const sessions = new Map<Session.ID, SessionEntries>()
    // oxlint-disable-next-line ren/no-comments -- Sessions whose hand gave no answer; their next access asks Ren to check the machine.
    const unanswered = new Set<Session.ID>()
    // oxlint-disable-next-line ren/no-comments -- The chats whose hand can sleep, as Ren said with their last access.
    const canSleep = new Set<Session.ID>()
    const setCanSleep = (sessionId: Session.ID, options: { readonly isSleeper: boolean }) =>
      options.isSleeper ? canSleep.add(sessionId) : canSleep.delete(sessionId)
    const used = new Set<Session.ID>()
    // oxlint-disable-next-line ren/no-comments -- When each chat with a background command had its last turn.
    const lastTurns = new Map<Session.ID, number>()
    // oxlint-disable-next-line ren/no-comments -- The copies that go to Ren now. Each one has its own connection, which outlives the turn, and an end.
    const copying = new Map<Scope.Closeable, { readonly sessionId: Session.ID; readonly hold: Effect.Effect<void> }>()
    const holding: { turns: ReadonlySet<Session.ID> } = { turns: new Set() }
    const openAccess = Effect.fn("HandConnections.openAccess")(function* (
      sessionId: Session.ID,
      mode: "open" | "refresh",
    ) {
      const request = handAccess.open(sessionId, {
        unreachable: unanswered.has(sessionId),
        refresh: mode === "refresh",
      })
      if (mode === "open") return yield* request
      return yield* request.pipe(
        Effect.timeoutOrElse({
          duration: CurrentToken.renAnswersWithin,
          orElse: () => HandError.retryLater("renUnreachable", "Ren can't be reached."),
        }),
      )
    })

    const connections: RcMap.RcMap<Session.ID, Entry, Unavailable> = yield* RcMap.make({
      idleTimeToLive: Duration.infinity,
      lookup: Effect.fn("HandConnections.lookup")(function* (sessionId: Session.ID) {
        const entryScope = yield* Effect.scope
        const attempt = yield* Scope.fork(entryScope)
        const entries: SessionEntries = sessions.get(sessionId) ?? { revision: 0, borrowed: new Set() }
        entries.current = attempt
        delete entries.access
        sessions.set(sessionId, entries)
        const isCurrent = () => sessions.get(sessionId) === entries && entries.current === attempt
        const invalidateSelf = Effect.suspend(() =>
          isCurrent() ? RcMap.invalidate(connections, sessionId) : Effect.void,
        )
        const changed = () =>
          new Unavailable({ sessionId, failure: HandError.failed("noAnswer", "The device connection changed.") })
        const retire = (borrowed: Iterable<Borrowed>, result: Result.Result<Hand.Access, HandError.Failed>) => {
          if (result._tag === "Failure" && result.failure.kind !== "final") return false
          let retired = false
          for (const held of borrowed) {
            if (held.retired || (result._tag === "Success" && isSameHand(held.access, result.success))) continue
            retired = true
            if (result._tag === "Failure") held.retired = new Unavailable({ sessionId, failure: result.failure })
            else if (held.access.generation === result.success.generation) held.retired = changed()
            else
              held.retired = new Unavailable({
                sessionId,
                failure: HandError.failed("replaced", "This chat has a new device. Files from the old one are gone."),
              })
          }
          return retired
        }
        return yield* Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              if (isCurrent()) delete entries.current
              if (!entries.current && !entries.borrowed.size && sessions.get(sessionId) === entries)
                sessions.delete(sessionId)
            }),
          )
          const openingRevision = entries.revision
          const opened = yield* openAccess(sessionId, "open").pipe(Effect.result)
          if (sessions.get(sessionId) !== entries || entries.revision !== openingRevision) return yield* changed()
          if (isCurrent() && retire(entries.borrowed, opened)) entries.revision++
          if (opened._tag === "Failure") return yield* new Unavailable({ sessionId, failure: opened.failure })
          const access = opened.success
          // oxlint-disable-next-line ren/no-comments -- The turn that began this contact can end, and the next turn can connect, before Ren answers. Work of the ended turn still gets its connection, but only to the device that the next turn found.
          if (!isCurrent() && [...entries.borrowed].some((held) => !held.retired && !isSameHand(held.access, access)))
            return yield* changed()
          const held: Borrowed = { access }
          entries.borrowed.add(held)
          yield* Effect.addFinalizer(() => Effect.sync(() => entries.borrowed.delete(held)))
          const checkRetired = Effect.suspend(() => {
            if (held.retired) return Effect.fail(held.retired)
            return sessions.get(sessionId) === entries && entries.borrowed.has(held)
              ? Effect.void
              : Effect.fail(changed())
          })
          const receivedAtMs = yield* Clock.currentTimeMillis
          const refreshWindow = Duration.min(
            refreshBefore,
            Duration.millis((DateTime.toEpochMillis(access.expiresAt) - receivedAtMs) / 3),
          )
          const storedAccess = yield* Ref.make(access)
          const ready = yield* Ref.make(false)
          const refusedToken = yield* Ref.make<string | undefined>(undefined)
          const retryRefreshAtMs = yield* Ref.make(0)
          const freshAccess = yield* Effect.gen(function* () {
            yield* checkRetired
            const latest = yield* Ref.get(storedAccess)
            const isRefused = (yield* Ref.get(refusedToken)) === Redacted.value(latest.token)
            const now = yield* Clock.currentTimeMillis
            const remainingMs = DateTime.toEpochMillis(latest.expiresAt) - now
            if (
              !isRefused &&
              remainingMs > 0 &&
              (remainingMs > Duration.toMillis(refreshWindow) || now < (yield* Ref.get(retryRefreshAtMs)))
            )
              return latest
            const revision = entries.revision
            const renewed = yield* openAccess(sessionId, "refresh").pipe(Effect.result)
            yield* checkRetired
            if (revision !== entries.revision) retire([held], renewed)
            else if (retire(entries.borrowed, renewed)) {
              entries.revision++
              delete entries.current
              yield* RcMap.invalidate(connections, sessionId)
            }
            yield* checkRetired
            if (renewed._tag === "Failure") {
              const failedAtMs = yield* Clock.currentTimeMillis
              if (
                (yield* Ref.get(refusedToken)) === Redacted.value(latest.token) ||
                DateTime.toEpochMillis(latest.expiresAt) <= failedAtMs
              ) {
                yield* invalidateSelf
                return yield* new Unavailable({ sessionId, failure: renewed.failure })
              }
              yield* Ref.set(retryRefreshAtMs, failedAtMs + Duration.toMillis(HandError.retryAfter))
              yield* Effect.logWarning(`Could not refresh the access of session ${sessionId}: ${renewed.failure.what}`)
              return latest
            }
            yield* Ref.set(retryRefreshAtMs, 0)
            yield* Ref.set(storedAccess, renewed.success)
            return renewed.success
          }).pipe(Effect.cachedWithTTL(Duration.zero))
          const client = yield* HandClient.make({
            url: access.url,
            // oxlint-disable-next-line ren/no-comments -- Work such as an image job goes on after its turn released the connection, and still writes to the same device. Only a device that Ren took from the chat, or a reset, ends it.
            token: Effect.gen(function* () {
              const latest = yield* freshAccess
              yield* checkRetired
              return Redacted.value(latest.token)
            }),
            onNoAnswer: Effect.gen(function* () {
              if (!isCurrent()) return
              unanswered.add(sessionId)
              if (yield* Ref.get(ready)) yield* invalidateSelf
            }),
            onRefused: (token) => Ref.set(refusedToken, token),
          }).pipe(Effect.provideService(HttpClient.HttpClient, http))
          const unreachableBecause = (cause: unknown) => {
            const refusal = HandClient.refusalOf(cause)
            // oxlint-disable-next-line ren/no-comments -- Only the first contact failed, so no command of the chat was sent.
            const failure = refusal ? refused({ reason: refusal.reason, wasSent: false }) : failureOf(cause)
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
          yield* checkRetired
          unanswered.delete(sessionId)
          yield* Ref.set(ready, true)
          const isSleeper = access.abilities?.includes(Machine.Ability.awake) ?? false
          setCanSleep(sessionId, { isSleeper })
          const heldAtMs = yield* Ref.make(Number.NEGATIVE_INFINITY)
          const hold = Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            if (!isSleeper || now - (yield* Ref.get(heldAtMs)) < Duration.toMillis(HandApi.holdEvery)) return
            yield* Ref.set(heldAtMs, now)
            yield* client["awake.hold"]({ forMs: Duration.toMillis(HandApi.holdFor) })
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning(`The device of session ${sessionId} can go to sleep`, cause),
            ),
          )
          if (isCurrent()) entries.access = access
          return {
            hold,
            connection: {
              hello,
              client,
              directory: access.directory,
              preview: (request: PreviewFrames.Request, body?: Uint8Array | Stream.Stream<Uint8Array>) =>
                Stream.unwrap(
                  Effect.map(freshAccess, (latest) =>
                    PreviewClient.open({ url: access.url, token: Redacted.value(latest.token) }, request, body),
                  ),
                ).pipe(Stream.provideService(HttpClient.HttpClient, http)),
              generation: access.generation,
              egress: access.egress,
              canGetKeys: canGetKeys(access),
              abilities: access.abilities,
              template: access.template,
            },
            checkAccess: Effect.asVoid(freshAccess),
            access,
          }
        }).pipe(
          Scope.provide(attempt),
          Effect.onError(() => invalidateSelf.pipe(Effect.andThen(Scope.close(attempt, Exit.void)))),
        )
      }),
    })
    const open = Effect.fnUntraced(function* (sessionId: Session.ID) {
      const entry = yield* RcMap.get(connections, sessionId)
      yield* entry.checkAccess
      return entry
    })
    const copy = yield* HandCheckpoints.make(handAccess)
    return Service.of({
      answers: Effect.fn("HandConnections.answers")(function* (sessionId: Session.ID) {
        if (unanswered.has(sessionId)) return false
        const closeSilent = Effect.sync(() => unanswered.add(sessionId)).pipe(
          Effect.andThen(RcMap.invalidate(connections, sessionId)),
          Effect.as(false),
        )
        return yield* open(sessionId).pipe(
          Effect.timeout(answersWithin),
          Effect.flatMap((entry) =>
            entry.connection.client["executor.hello"]().pipe(
              Effect.as(true),
              Effect.timeoutOrElse({ duration: answersWithin, orElse: () => closeSilent }),
            ),
          ),
          Effect.scoped,
          Effect.orElseSucceed(() => false),
        )
      }),
      checkpoint: Effect.fn("HandConnections.checkpoint")(function* (sessionId: Session.ID) {
        const live = sessions.get(sessionId)
        if (!live?.current || !live.access || !HandCheckpoints.isNeeded(live.access)) return
        const held = yield* Scope.fork(layerScope)
        yield* RcMap.get(connections, sessionId).pipe(
          Scope.provide(held),
          Effect.tap((entry) =>
            Effect.sync(() => copying.set(held, { sessionId, hold: entry.hold })).pipe(
              Effect.andThen(
                Scope.addFinalizer(
                  held,
                  Effect.sync(() => copying.delete(held)),
                ),
              ),
            ),
          ),
          Effect.flatMap((entry) => copy(sessionId, { access: entry.access, client: entry.connection.client, held })),
          Effect.onError(() => Scope.close(held, Exit.void)),
          Effect.ignore,
        )
      }),
      reset: Effect.gen(function* () {
        const keys = [...(yield* RcMap.keys(connections))]
        unanswered.clear()
        sessions.clear()
        yield* Effect.forEach(keys, (sessionId) => RcMap.invalidate(connections, sessionId), { discard: true })
      }).pipe(Effect.withSpan("HandConnections.reset")),
      connect: Effect.fn("HandConnections.connect")(function* (sessionId: Session.ID) {
        const entry = yield* open(sessionId)
        used.add(sessionId)
        if (holding.turns.has(sessionId)) yield* entry.hold.pipe(Effect.withErrorReporting, Effect.forkIn(layerScope))
        return entry.connection
      }),
      keepAwake: Effect.fn("HandConnections.keepAwake")(function* (working: Working) {
        holding.turns = working.turns
        const now = yield* Clock.currentTimeMillis
        for (const sessionId of lastTurns.keys()) if (!working.background.has(sessionId)) lastTurns.delete(sessionId)
        for (const sessionId of working.background)
          if (working.turns.has(sessionId) || !lastTurns.has(sessionId)) lastTurns.set(sessionId, now)
        const background = new Set(
          [...lastTurns].flatMap(([sessionId, at]) => (now - at < Duration.toMillis(backgroundFor) ? [sessionId] : [])),
        )
        const wanted = [...canSleep].filter(
          (sessionId) => background.has(sessionId) || (working.turns.has(sessionId) && used.has(sessionId)),
        )
        const copies = [...copying.values()].filter((each) => canSleep.has(each.sessionId))
        yield* Effect.forEach(
          [
            ...wanted.map((sessionId) =>
              RcMap.get(connections, sessionId).pipe(
                Effect.flatMap((entry) => entry.hold),
                Effect.scoped,
              ),
            ),
            ...copies.map((each) => each.hold),
          ],
          (hold) => hold.pipe(Effect.timeoutOption(holdWithin), Effect.ignore),
          { concurrency: "unbounded", discard: true },
        )
        return copies.length > 0 || wanted.some((sessionId) => background.has(sessionId))
      }),
      lost: makeLost(),
      drop: (sessionId: Session.ID) =>
        Effect.sync(() => {
          unanswered.delete(sessionId)
          sessions.delete(sessionId)
          // oxlint-disable-next-line ren/no-comments -- The chat leaves this device, so it must not keep it awake.
          used.delete(sessionId)
          canSleep.delete(sessionId)
        }).pipe(Effect.andThen(RcMap.invalidate(connections, sessionId))),
      release: Effect.fn("HandConnections.release")(function* (sessionId: Session.ID) {
        used.delete(sessionId)
        yield* RcMap.invalidate(connections, sessionId)
        yield* handAccess
          .renew(sessionId)
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning(`Could not renew the reservation of session ${sessionId}: ${error.what}`),
            ),
          )
      }),
    })
  }),
)
