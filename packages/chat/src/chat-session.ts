export * as ChatSession from "./chat-session.js"

import { ClientError, Ren } from "@ren/client/chat/effect"
import type { FileSystem } from "@ren/schema/file-system"
import type { Form } from "@ren/schema/form"
import type { Permission } from "@ren/schema/permission"
import type { MachineProvider } from "@ren/schema/machine-provider"
import { Session } from "@ren/schema/session"
import { SessionEvent } from "@ren/schema/session/event"
import type { SessionInbox } from "@ren/schema/session/inbox"
import { SessionMessage } from "@ren/schema/session/message"
import type { SessionModel } from "@ren/schema/session/model"
import type { SessionVcs } from "@ren/schema/session/vcs"
import type { Shell } from "@ren/schema/shell"
import {
  Clock,
  Data,
  DateTime,
  Deferred,
  Effect,
  Duration,
  Fiber,
  Latch,
  Option,
  Predicate,
  PubSub,
  Schedule,
  Semaphore,
  Stream,
  Struct,
  SubscriptionRef,
} from "effect"
import { HttpClient, HttpClientError, HttpClientRequest } from "effect/http"
import { ChatCache } from "./chat-cache.js"
import { ChatState } from "./chat-state.js"
import { Connection } from "./connection.js"
import { Hydrate } from "./hydrate.js"
import { Outbox } from "./outbox.js"
import { QueueRewrite } from "./queue-rewrite.js"
import { Reads } from "./reads.js"
import { Reducer } from "./reducer.js"
import { WebSearch } from "./websearch.js"

export const messagePageLimit = 20
export const olderPageLimit = 200
export const settleMs = 150
export const headersTimeout = "60 seconds"
const respondedLimit = 1_000
const autoApproveRetries = 2
const refreshBefore = 60_000

const startingPollMs = 2_000
const endedPollMs = 30_000
const unreachableAfter = "20 seconds"
const retryCap = "30 seconds"
const retryLimit = "2 minutes"

const unreadAfter = 5_000

export const retrySchedule = Schedule.exponential(startingPollMs).pipe(
  Schedule.modifyDelay(({ duration }) => Effect.succeed(Duration.min(duration, Duration.fromInputUnsafe(retryCap)))),
  Schedule.upTo({ duration: retryLimit }),
)

// oxlint-disable-next-line ren/no-comments -- Ren refuses a page of saved history over its size limit with 413; the runtime asks again for fewer messages.
export const savedPageSizes = [messagePageLimit, 5, 1]

const savedRetries = 3

const prepareEveryMs = 5 * 60_000

// oxlint-disable-next-line ren/no-comments -- The sandbox provider's proxy answers 502 or 504 when it cannot reach the sandbox, for example after the sandbox was killed.
const gateway = new Set([502, 504])

const isEvent = (frame: SessionEvent.Frame): frame is SessionEvent.Event => SessionEvent.types.has(frame.type)

const httpErrorOf = (error: unknown) =>
  error instanceof ClientError && HttpClientError.isHttpClientError(error.cause)
    ? Option.some(error.cause)
    : Option.none()

const isUnauthorized = (error: unknown) =>
  Option.exists(httpErrorOf(error), (cause) => "response" in cause.reason && cause.reason.response.status === 401)

// oxlint-disable-next-line ren/no-comments -- The brain did not answer, restarts, its sandbox is gone, or it refused a token of an old generation: the message stays pending and is sent again with the same id after new access; the brain skips an id it has.
const isUnreachable = (error: unknown) =>
  Predicate.isTagged(error, "UnavailableError") ||
  isUnauthorized(error) ||
  Option.exists(
    httpErrorOf(error),
    (cause) =>
      cause.reason._tag === "TransportError" ||
      ("response" in cause.reason && gateway.has(cause.reason.response.status)),
  )

const readFailure = (error: unknown) => {
  if (isUnreachable(error) && !Predicate.isTagged(error, "UnavailableError")) return "the chat did not answer"
  return Predicate.isError(error) && !(error instanceof ClientError) && error.message
    ? error.message.replace(/\.$/u, "")
    : "the chat gave an answer that this page cannot read"
}

// oxlint-disable-next-line ren/no-comments -- The answer to a question whose turn stopped, as a message that quotes each question.
export const quote = (form: Form.Info, answer: Form.Answer) =>
  [
    `An answer to an earlier question, "${form.title}":`,
    ...form.fields.map((field) => {
      const value = answer[field.key]
      const text = Array.isArray(value) ? value.join(", ") : String(value ?? "")
      const asked = [
        "title" in field && field.title ? field.title : field.key,
        ...("description" in field && field.description ? [field.description] : []),
      ]
      return [...asked.map((line) => `> ${line}`), text].join("\n")
    }),
  ].join("\n\n")

export class AccessFailed extends Data.TaggedError("ChatSession.AccessFailed")<{ readonly cause: unknown }> {}

const refusedBy = (ended: Ended) =>
  new AccessFailed({ cause: new Error(ended._tag === "Failed" ? ended.reason : "The space was shut down") })

export interface Options {
  readonly sessionID: Session.ID
  readonly access: (input: { readonly unreachable: boolean }) => Effect.Effect<Session.ClientAccess, unknown>
  // oxlint-disable-next-line ren/no-comments -- Starts the chat again after its space was shut down (Ren's `chat.retry`). A prompt to a stopped chat calls it first; reads and reconnects never do.
  readonly restart?: Effect.Effect<void, unknown>
  readonly saved?: (query: { readonly limit: number }) => Effect.Effect<SessionMessage.Page, unknown>
  // oxlint-disable-next-line ren/no-comments -- The chat's newest turns on this device: they paint before any network call, and the brain's read replaces them (#254).
  readonly cache?: ChatCache.Cache
  // oxlint-disable-next-line ren/no-comments -- The messages on this device that the brain does not have yet. Every open page of the chat shares them, so a page adds and removes single messages.
  readonly outbox?: {
    readonly load: Effect.Effect<ReadonlyArray<Outbox.Kept>>
    readonly put: (item: Outbox.Kept) => Effect.Effect<void>
    readonly remove: (id: SessionMessage.ID) => Effect.Effect<void>
  }
  readonly initialMessageLimit?: number
  readonly sender?: SessionMessage.Sender
  readonly handoff?: Handoff
  readonly autoApprove?: boolean
  readonly connection?: Partial<
    Pick<Connection.Options, "connectTimeout" | "idleTimeout" | "reconnectDelay" | "flushInterval">
  >
  readonly onError?: (error: unknown) => Effect.Effect<void>
}

export type Boot =
  | { readonly _tag: "Checking" }
  | { readonly _tag: "Ready" }
  | {
      readonly _tag: "Starting"
      readonly phase: string
      readonly since: number
      readonly changingTo?: MachineProvider.ID
    }
  | {
      readonly _tag: "Failed"
      readonly reason: string
      readonly retryAt: number | null
      readonly isPermanent: boolean
    }
  | { readonly _tag: "Stopped" }

type Ended = Extract<Boot, { readonly _tag: "Failed" | "Stopped" }>

const endedOf = (answer: Extract<Session.ClientAccess, { readonly status: "failed" | "stopped" }>): Ended =>
  answer.status === "stopped"
    ? { _tag: "Stopped" }
    : {
        _tag: "Failed",
        reason: answer.reason,
        retryAt: answer.retryAt ? DateTime.toEpochMillis(answer.retryAt) : null,
        isPermanent: answer.isPermanent === true,
      }

export interface Reconnecting {
  readonly since: number
  // oxlint-disable-next-line ren/no-comments -- When the next try starts; 0 while one runs.
  readonly retryAt: number
}

export interface Handoff {
  readonly id: SessionMessage.ID
  readonly text: string
  readonly files?: ReadonlyArray<SessionMessage.DriveFile>
}

type Client = Effect.Success<ReturnType<typeof Ren.make>>

export interface Mentions {
  readonly agents?: ReadonlyArray<SessionMessage.AgentAttachment>
  readonly skills?: ReadonlyArray<{ readonly id: string; readonly mention?: SessionMessage.Mention }>
}

export interface PromptInput extends Mentions {
  readonly text: string
  readonly presentation?: SessionMessage.Presentation
  readonly files?: ReadonlyArray<SessionMessage.DriveFile>
  readonly delivery?: SessionInbox.Delivery
  readonly id?: SessionMessage.ID
  readonly model?: SessionModel.Ref
  readonly resume?: boolean
}

export class QueueRefused extends Data.TaggedError("ChatSession.QueueRefused")<{
  readonly reason: QueueRewrite.Refusal | "reverted"
}> {}

export interface CommandInput extends Mentions {
  readonly name: string
  readonly text: string
  readonly delivery?: SessionInbox.Delivery
  readonly model?: SessionModel.Ref
}

export const leadingTurnPageDelay = "200 millis"
export const leadingTurnPageLimit = 3

export const enrichLeadingTurn = <E>(input: {
  readonly messages: Effect.Effect<ReadonlyArray<SessionMessage.Info>>
  readonly more: Effect.Effect<boolean>
  readonly loading: Effect.Effect<boolean>
  readonly loadMore: Effect.Effect<void, E>
  readonly pause: Effect.Effect<void>
  readonly maxPages: number
}) => {
  const needed = Effect.zipWith(input.messages, input.more, (messages, more) => {
    const assistant = messages.findIndex((message) => message.type === "assistant")
    const boundary = messages.findIndex((message) => message.type === "user" || message.type === "shell")
    return more && assistant !== -1 && (boundary === -1 || assistant < boundary)
  })
  const load = (pages: number): Effect.Effect<void, E> =>
    Effect.gen(function* () {
      if (pages >= input.maxPages || !(yield* needed)) return
      yield* input.pause
      if (!(yield* needed)) return
      if (yield* input.loading) return yield* load(pages)
      yield* input.loadMore
      return yield* load(pages + 1)
    })
  return load(0)
}

export const make = Effect.fnUntraced(function* (options: Options) {
  const scope = yield* Effect.scope
  const http = yield* HttpClient.HttpClient
  const root = options.sessionID
  const handoff = options.handoff
  const opened = yield* DateTime.now
  const restored = options.outbox ? yield* options.outbox.load : []
  const proposed = (item: Outbox.Kept): Outbox.Prompt => ({
    sessionID: root,
    ...Struct.omit(item, ["files", "skills"]),
    ...(options.sender && { sender: options.sender }),
    ...(item.files && { uploads: item.files }),
  })
  const state = yield* SubscriptionRef.make(
    restored.reduce(
      (current, item) => Outbox.admit(current, proposed(item), opened),
      handoff
        ? Outbox.handoff(
            ChatState.empty,
            {
              sessionID: root,
              id: handoff.id,
              text: handoff.text,
              delivery: "steer",
              ...(handoff.files && { uploads: handoff.files }),
              ...(options.sender && { sender: options.sender }),
            },
            opened,
          )
        : ChatState.empty,
    ),
  )
  const boot = yield* SubscriptionRef.make<Boot>({ _tag: "Checking" })
  if (options.cache) {
    const cache = options.cache
    yield* cache.read.pipe(
      Effect.flatMap((items) =>
        items?.length
          ? SubscriptionRef.update(state, (current) =>
              current.messages[root] ? current : Hydrate.cached(current, root, items),
            )
          : Effect.void,
      ),
      Effect.forkIn(scope),
    )
    yield* SubscriptionRef.changes(state).pipe(
      Stream.filter((current) => Boolean(current.messages[root]) && !current.partial.has(root)),
      Stream.map((current) => ChatState.messages(current, root).filter((message) => !current.outbox.has(message.id))),
      Stream.debounce(ChatCache.writeDelay),
      Stream.runForEach((messages) => cache.write(ChatCache.newestTurns(messages))),
      Effect.forkIn(scope),
    )
  }
  const events = yield* PubSub.unbounded<SessionEvent.Event>()
  const reads = yield* Reads.make<unknown>()
  const accessLock = yield* Semaphore.make(1)
  const wanted = new Map<string, Reducer.Read>()
  const settling = new Map<string, Fiber.Fiber<void>>()
  const histories = new Map<string, Deferred.Deferred<void, unknown>>()
  const sends = { tail: Deferred.makeUnsafe<void>(), stops: 0 }
  Deferred.doneUnsafe(sends.tail, Effect.void)
  const cached: { current: Option.Option<{ readonly access: Session.ReadyAccess; readonly client: Client }> } = {
    current: Option.none(),
  }
  // oxlint-disable-next-line ren/no-comments -- A request to the brain's URL that got no answer: the next access asks Ren to check the sandbox.
  const reach = { unreachable: false }

  const lost = Effect.sync(() => {
    reach.unreachable = true
    cached.current = Option.none()
  })

  const report = options.onError ?? ((error: unknown) => Effect.logWarning("A chat read failed", error))

  const update = (f: (current: ChatState.State) => ChatState.State) => SubscriptionRef.update(state, f)

  const kept = new Map(restored.map((item) => [item.id, item]))

  // oxlint-disable-next-line ren/no-comments -- A kept message leaves this device only when it leaves the outbox of the state: the brain has it, or the person took it back. An event, a read or a receipt can each be the first to tell.
  yield* SubscriptionRef.changes(state).pipe(
    Stream.map((current) => current.outbox),
    Stream.changes,
    Stream.runForEach(() =>
      Effect.gen(function* () {
        const outbox = (yield* SubscriptionRef.get(state)).outbox
        yield* Effect.forEach(
          [...kept.keys()].filter((id) => !outbox.has(id)),
          (id) => {
            kept.delete(id)
            return options.outbox ? options.outbox.remove(id) : Effect.void
          },
          { discard: true },
        )
      }),
    ),
    Effect.forkIn(scope),
  )

  const savedPage = (sizes: ReadonlyArray<number>): Effect.Effect<SessionMessage.Page, unknown> => {
    const size = sizes.at(0)
    if (!options.saved || !size) return Effect.fail(new Error("Ren has no saved page small enough"))
    return options.saved({ limit: size }).pipe(
      Effect.retry({
        while: (error) => Predicate.isTagged(error, "UnavailableError"),
        times: savedRetries,
        schedule: Schedule.spaced(startingPollMs),
      }),
      Effect.catchIf(
        (error) => Predicate.isTagged(error, "TooLargeError"),
        () => savedPage(sizes.slice(1)),
      ),
    )
  }

  // oxlint-disable-next-line ren/no-comments -- While the brain starts, the chat shows the history Ren saved; the brain's read replaces it at ready, so each message shows once.
  const shown = { saved: false }
  const showSaved = Effect.suspend(() => {
    if (!options.saved || shown.saved) return Effect.void
    shown.saved = true
    return savedPage(savedPageSizes).pipe(
      Effect.flatMap((page) =>
        update((current) => (current.messages[root] ? current : Hydrate.saved(current, root, page))),
      ),
      Effect.catch(report),
      Effect.forkIn(scope),
      Effect.asVoid,
    )
  })

  // oxlint-disable-next-line ren/no-comments -- Ren dates each step of a start; the person waits since the first one, and an older Ren sends no date.
  const startingBoot = (answer: Extract<Session.ClientAccess, { readonly status: "starting" }>) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      SubscriptionRef.update(boot, (current): Boot => {
        const since = answer.since ? DateTime.toEpochMillis(answer.since) : now
        return {
          _tag: "Starting",
          phase: answer.phase,
          since: current._tag === "Starting" ? Math.min(current.since, since) : since,
          ...(answer.changingTo && { changingTo: answer.changingTo }),
        }
      }),
    )

  // oxlint-disable-next-line ren/no-comments -- Only from an ended boot: the answer to a Retry can come after the chat started by itself.
  const restarting = Effect.flatMap(Clock.currentTimeMillis, (since) =>
    SubscriptionRef.update(boot, (current): Boot =>
      current._tag === "Failed" || current._tag === "Stopped"
        ? { _tag: "Starting", phase: "starting", since }
        : current,
    ),
  )

  const returned = yield* Latch.make()

  // oxlint-disable-next-line ren/no-comments -- Ren starts a failed brain again at the first access after its retry time, and somebody else can start the space at any time. Nothing tells an open chat, so it asks; that starts no space that was shut down. After a start it sends what could not go before, as a Retry of the person does.
  const endedBoot: (ended: Ended) => Effect.Effect<void> = Effect.fnUntraced(function* (ended) {
    yield* SubscriptionRef.set(boot, ended)
    const untilRetry =
      ended._tag === "Failed" && ended.retryAt ? ended.retryAt - (yield* Clock.currentTimeMillis) : endedPollMs
    const isOver = Effect.map(SubscriptionRef.get(boot), (current) => current !== ended)
    yield* Effect.gen(function* () {
      yield* Effect.race(Effect.sleep(Math.min(endedPollMs, Math.max(startingPollMs, untilRetry))), returned.await)
      if (yield* isOver) return
      const answer = yield* options.access({ unreachable: false }).pipe(Effect.option)
      if (yield* isOver) return
      if (Option.isNone(answer)) return yield* endedBoot(ended)
      if (answer.value.status === "failed" || answer.value.status === "stopped")
        return yield* endedBoot(endedOf(answer.value))
      yield* restarting
      yield* connection.wake
      yield* resendWhenReady
    }).pipe(Effect.forkIn(scope))
  })

  const client = accessLock.withPermits(1)(
    Effect.gen(function* () {
      const currentBoot = yield* SubscriptionRef.get(boot)
      if (currentBoot._tag === "Failed" || currentBoot._tag === "Stopped") return yield* refusedBy(currentBoot)
      const now = yield* Clock.currentTimeMillis
      if (
        Option.isSome(cached.current) &&
        DateTime.toEpochMillis(cached.current.value.access.expiresAt) - now > refreshBefore
      )
        return cached.current.value.client
      const unreachable = reach.unreachable
      reach.unreachable = false
      const access = yield* options.access({ unreachable }).pipe(
        Effect.mapError((cause) => new AccessFailed({ cause })),
        Effect.flatMap((answer) => {
          if (answer.status === "ready")
            return SubscriptionRef.set(boot, { _tag: "Ready" }).pipe(Effect.as(Option.some(answer)))
          if (answer.status === "failed" || answer.status === "stopped") {
            const ended = endedOf(answer)
            return endedBoot(ended).pipe(Effect.andThen(showSaved), Effect.andThen(Effect.fail(refusedBy(ended))))
          }
          return startingBoot(answer).pipe(
            Effect.andThen(showSaved),
            Effect.andThen(Effect.sleep(startingPollMs)),
            Effect.as(Option.none<Session.ReadyAccess>()),
          )
        }),
        Effect.repeat({ until: Option.isSome }),
        Effect.flatMap((answer) =>
          Option.match(answer, {
            onNone: () => Effect.fail(new AccessFailed({ cause: new Error("The brain did not start") })),
            onSome: Effect.succeed,
          }),
        ),
      )
      const authorized = HttpClient.mapRequest(http, HttpClientRequest.basicAuth("ren", access.token)).pipe(
        HttpClient.transform((response, request) =>
          response.pipe(
            Effect.tap((answer) => (gateway.has(answer.status) ? lost : Effect.void)),
            Effect.tapError((error) => (error.reason._tag === "TransportError" ? lost : Effect.void)),
            Effect.provideService(HttpClient.TracerPropagationEnabled, false),
            Effect.timeoutOrElse({
              duration: headersTimeout,
              orElse: () =>
                Effect.fail(
                  new HttpClientError.HttpClientError({
                    reason: new HttpClientError.TransportError({
                      request,
                      description: "Timed out waiting for the session to respond",
                    }),
                  }),
                ),
            }),
          ),
        ),
      )
      const made = yield* Ren.make({ baseUrl: access.url }).pipe(
        Effect.provideService(HttpClient.HttpClient, authorized),
      )
      cached.current = Option.some({ access, client: made })
      return made
    }),
  )

  const send = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.suspend(() => {
      const previous = sends.tail
      const own = Deferred.makeUnsafe<void>()
      sends.tail = own
      return Deferred.await(previous).pipe(
        Effect.andThen(effect),
        Effect.onExit(() =>
          Deferred.await(previous).pipe(Effect.andThen(Deferred.succeed(own, undefined)), Effect.forkIn(scope)),
        ),
      )
    })

  const load = (read: Reducer.Read): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const api = yield* client
      switch (read._tag) {
        case "Status": {
          const connection = (yield* SubscriptionRef.get(state)).connection
          return yield* api.session.status().pipe(
            Effect.flatMap((family) => update((current) => Hydrate.status(current, family, connection))),
            Effect.tapError(() => update((current) => Hydrate.statusFailed(current, connection))),
          )
        }
        case "Info":
          return yield* api.session
            .get({ sessionID: read.sessionID })
            .pipe(Effect.flatMap((info) => update((current) => Hydrate.info(current, [info]))))
        case "Children":
          return yield* api.session.children({ sessionID: read.sessionID }).pipe(
            Effect.tap((sessions) =>
              Effect.forEach(
                sessions,
                (session) => Effect.sync(() => reads.complete(Reducer.key({ _tag: "Info", sessionID: session.id }))),
                { discard: true },
              ),
            ),
            Effect.flatMap((sessions) => update((current) => Hydrate.info(current, sessions))),
          )
        case "Messages":
          return yield* Reads.snapshot({
            state,
            select: (current) => current.messages[read.sessionID],
            load: (before) =>
              Effect.gen(function* () {
                const known = yield* SubscriptionRef.get(state)
                const partial = known.partial.has(read.sessionID)
                const shown = known.loaded.has(read.sessionID) ? (before ?? []) : []
                const ids = new Set<string>(shown.map((message) => message.id))
                const oldest = shown.at(0)?.id
                const covered = (items: ReadonlyArray<SessionMessage.Info>) =>
                  partial ? items.some((item) => item.id === oldest) : items.some((item) => ids.has(item.id))
                const fetch = (cursor?: string): Effect.Effect<SessionMessage.Page, unknown> =>
                  api.session
                    .messages({
                      sessionID: read.sessionID,
                      limit: cursor ? olderPageLimit : (options.initialMessageLimit ?? messagePageLimit),
                      ...(cursor && { cursor }),
                    })
                    .pipe(
                      Effect.flatMap((page) =>
                        oldest && page.cursor.next && !covered(page.items)
                          ? fetch(page.cursor.next).pipe(
                              Effect.map((older) => ({
                                items: [...page.items, ...older.items],
                                cursor: older.cursor,
                              })),
                            )
                          : Effect.succeed(page),
                      ),
                    )
                const page = yield* fetch()
                const overlap = partial
                  ? -1
                  : shown.findIndex((message) => page.items.some((item) => item.id === message.id))
                if (overlap === -1) return page
                const next = known.cursor[read.sessionID]
                return {
                  items: [...page.items, ...shown.slice(0, overlap).toReversed()],
                  cursor: next ? { next } : {},
                } satisfies SessionMessage.Page
              }),
            apply: (current, page) => Hydrate.messages(current, read.sessionID, page),
          })
        case "Message":
          return yield* api.session
            .message({ sessionID: read.sessionID, messageID: read.messageID })
            .pipe(Effect.flatMap((item) => update((current) => Hydrate.message(current, read.sessionID, item))))
        case "Pending":
          yield* update((current) => Hydrate.startPending(current, read.sessionID))
          return yield* api.session.inbox.list({ sessionID: read.sessionID }).pipe(
            Effect.flatMap((items) => update((current) => Hydrate.pending(current, read.sessionID, items))),
            Effect.tapError(() => update((current) => Hydrate.endPending(current, read.sessionID))),
          )
        case "Permissions":
          return yield* Reads.snapshot({
            state,
            select: (current) => current.permissions[read.sessionID],
            load: () => api.session.permission.list({ sessionID: read.sessionID }),
            apply: (current, items) => Hydrate.permissions(current, read.sessionID, items),
          })
        case "Forms":
          return yield* Reads.snapshot({
            state,
            select: (current) => current.forms[read.sessionID],
            load: () => api.session.form.list({ sessionID: read.sessionID }),
            apply: (current, items) => Hydrate.forms(current, read.sessionID, items),
          })
        case "Shells":
          return yield* api.shell
            .list({ sessionID: root })
            .pipe(Effect.flatMap((shells) => update((current) => Hydrate.shells(current, shells))))
      }
    })

  const quietly = (effect: Effect.Effect<void, unknown>) =>
    effect.pipe(
      Effect.catch((error) =>
        Effect.flatMap(SubscriptionRef.get(connection.status), (current) =>
          current === "connected" ? report(error) : Effect.void,
        ),
      ),
    )

  // oxlint-disable-next-line ren/no-comments -- A new connection reads everything again, so only a read that fails while the event stream is open is tried again here.
  const read = (target: Reducer.Read) =>
    Effect.gen(function* () {
      const started = yield* Clock.currentTimeMillis
      const isConnected = Effect.map(SubscriptionRef.get(connection.status), (current) => current === "connected")
      return yield* reads.run(Reducer.key(target), load(target)).pipe(
        Effect.tapError((error) =>
          Effect.gen(function* () {
            if (target._tag !== "Messages" || !(yield* isConnected)) return
            if ((yield* Clock.currentTimeMillis) - started < unreadAfter) return
            yield* update((current) => Hydrate.messagesFailed(current, target.sessionID, readFailure(error)))
          }),
        ),
        Effect.retry({ while: () => isConnected, schedule: retrySchedule }),
      )
    })

  const refresh = (target: Reducer.Read) =>
    Effect.gen(function* () {
      if ((yield* SubscriptionRef.get(connection.status)) !== "connected") return
      yield* read(target).pipe(quietly, Effect.forkIn(scope))
    })

  const sync = (target: Reducer.Read) => {
    wanted.set(Reducer.key(target), target)
    return read(target)
  }

  const isLoaded = (current: ChatState.State, read: Reducer.Read) => {
    if (read._tag === "Info") return Boolean(current.info[read.sessionID])
    if (read._tag === "Messages") return Boolean(current.messages[read.sessionID])
    if (read._tag === "Shells") return Boolean(current.shells)
    return false
  }

  const execute = (command: Reducer.Command): Effect.Effect<void> =>
    Effect.gen(function* () {
      const key = Reducer.key(command.read)
      if (command._tag === "Complete") return reads.complete(key)
      if (command._tag === "Invalidate") {
        wanted.delete(key)
        return reads.invalidate(key)
      }
      if (command._tag === "Rename") {
        if ((yield* SubscriptionRef.get(connection.status)) !== "connected") return
        return yield* reads
          .run(key, load(command.read))
          .pipe(
            Effect.andThen(update((current) => Hydrate.rename(current, command.read.sessionID, command.title))),
            quietly,
            Effect.forkIn(scope),
            Effect.asVoid,
          )
      }
      if (
        command._tag === "Revalidate" &&
        !reads.has(key) &&
        !isLoaded(yield* SubscriptionRef.get(state), command.read)
      )
        return
      if (command._tag === "Settle") {
        const previous = settling.get(key)
        if (previous) yield* Fiber.interrupt(previous)
        const fiber = yield* Effect.sleep(settleMs).pipe(
          Effect.andThen(Effect.sync(() => settling.delete(key))),
          Effect.andThen(execute({ _tag: "Refresh", read: command.read })),
          Effect.forkIn(scope),
        )
        settling.set(key, fiber)
        return
      }
      reads.invalidate(key)
      yield* refresh(command.read)
    })

  const modelsRevision = yield* SubscriptionRef.make(0)

  const reread = Effect.suspend(() => {
    reads.invalidate()
    return Effect.forEach([...wanted.values()], refresh, { discard: true })
  })

  const onFrames = (frames: ReadonlyArray<SessionEvent.Frame>) =>
    Effect.gen(function* () {
      const commands = yield* SubscriptionRef.modify(state, (current) => {
        const result = frames.reduce<Reducer.Result>(
          (accumulated, frame) => {
            if (frame.type !== "server.connected" && !isEvent(frame)) return accumulated
            const next =
              frame.type === "server.connected"
                ? Reducer.connected(accumulated.state)
                : Reducer.apply(accumulated.state, frame)
            return { state: next.state, commands: [...accumulated.commands, ...next.commands] }
          },
          { state: current, commands: [] },
        )
        return [result.commands, result.state]
      })
      if (frames.some((frame) => frame.type === "server.connected")) yield* reread
      if (frames.some((frame) => frame.type === "models.changed"))
        yield* SubscriptionRef.update(modelsRevision, (n) => n + 1)
      yield* Effect.forEach(commands, execute, { discard: true })
      yield* PubSub.publishAll(events, frames.filter(isEvent))
    })

  const reconnectingSince = yield* SubscriptionRef.make<number | null>(null)

  const connection: Connection.Connection = yield* Connection.make({
    ...options.connection,
    subscribe: Effect.map(client, (api) => api.event.subscribe()),
    canReconnect: Effect.map(
      SubscriptionRef.get(boot),
      (current) => current._tag !== "Failed" && current._tag !== "Stopped",
    ),
    onFrames,
    onUnreachable: lost,
    onStatus: (next) =>
      Effect.gen(function* () {
        yield* SubscriptionRef.set(reconnectingSince, next === "reconnecting" ? yield* Clock.currentTimeMillis : null)
        if (next !== "connected") {
          reads.invalidate()
          yield* update((current) => ({ ...current, unread: {} }))
        }
        // oxlint-disable-next-line ren/no-comments -- A parked brain may be asleep or gone: the next read or send asks Ren first, which wakes it.
        if (next === "reconnecting" || next === "parked") cached.current = Option.none()
      }),
  })

  const open = (sessionID: Session.ID) =>
    Effect.all(
      [
        sync({ _tag: "Info", sessionID }),
        sync({ _tag: "Messages", sessionID }),
        sync({ _tag: "Pending", sessionID }),
        sync({ _tag: "Permissions", sessionID }),
        sync({ _tag: "Forms", sessionID }),
        ...(sessionID === root ? [sync({ _tag: "Children", sessionID }), sync({ _tag: "Shells" })] : []),
      ],
      { concurrency: "unbounded", discard: true },
    )

  const loadMore = (sessionID: Session.ID, all = false): Effect.Effect<void, unknown> =>
    Effect.suspend(() => {
      const active = histories.get(sessionID)
      if (active) return Deferred.await(active).pipe(Effect.andThen(all ? loadMore(sessionID, true) : Effect.void))
      const done = Deferred.makeUnsafe<void, unknown>()
      histories.set(sessionID, done)
      const fetch = (
        api: Client,
        next: string,
        fetched: ReadonlyArray<SessionMessage.Info>,
      ): Effect.Effect<{ readonly items: ReadonlyArray<SessionMessage.Info>; readonly next?: string }, unknown> =>
        api.session.messages({ sessionID, cursor: next, limit: all ? olderPageLimit : messagePageLimit }).pipe(
          Effect.flatMap((page) => {
            const items = [...fetched, ...page.items]
            if (all && page.cursor.next) return fetch(api, page.cursor.next, items)
            return Effect.succeed({ items, ...(page.cursor.next && { next: page.cursor.next }) })
          }),
        )
      return Effect.gen(function* () {
        const cursor = (yield* SubscriptionRef.get(state)).cursor[sessionID]
        if (!cursor) return
        yield* update((current) => Hydrate.loadingHistory(current, sessionID, { loading: true }))
        const api = yield* client
        const result = yield* fetch(api, cursor, [])
        yield* update((current) => Hydrate.older(current, sessionID, result.items, result.next))
      }).pipe(
        Effect.ensuring(update((current) => Hydrate.loadingHistory(current, sessionID, { loading: false }))),
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (histories.get(sessionID) === done) histories.delete(sessionID)
          }).pipe(Effect.andThen(Deferred.done(done, exit))),
        ),
        Effect.forkIn(scope),
        Effect.andThen(Deferred.await(done)),
      )
    })

  const applySelection = Effect.fnUntraced(function* (
    model: SessionModel.Ref | undefined,
    delivery: SessionInbox.Delivery,
  ) {
    const api = yield* client
    const staged = ChatState.revertMessageID(yield* SubscriptionRef.get(state), root)
    if (staged) {
      yield* api.session.revert.commit({ sessionID: root })
      yield* update((current) => Reducer.commitRevert(current, root, staged))
    }
    if (model && delivery === "steer") yield* api.session.model.switch({ sessionID: root, model })
    return api
  })

  const deliver = Effect.fnUntraced(function* (item: Outbox.Kept, input: Pick<PromptInput, "model" | "resume"> = {}) {
    const id = item.id
    yield* connection.wake
    const stopsAtEnqueue = sends.stops
    const unreachableTimer: { current: Option.Option<Fiber.Fiber<void>> } = { current: Option.none() }
    yield* send(
      Effect.gen(function* () {
        if (!(yield* SubscriptionRef.get(state)).outbox.has(id)) return
        if (sends.stops !== stopsAtEnqueue)
          return yield* new AccessFailed({ cause: new Error("An earlier send could not reach Ren") })
        const api = yield* applySelection(input.model, item.delivery)
        yield* api.session.prompt({
          sessionID: root,
          ...Struct.omit(item, ["files"]),
          ...(input.resume === false && { resume: false }),
          ...(item.files && { files: item.files.map((file) => ({ path: file.path, name: file.name })) }),
        })
      }).pipe(
        Effect.tapError((error) =>
          Effect.gen(function* () {
            if (!isUnreachable(error)) return
            if (isUnauthorized(error)) {
              reach.unreachable = true
              cached.current = Option.none()
            }
            if (Option.isSome(unreachableTimer.current)) return
            unreachableTimer.current = Option.some(
              yield* Effect.sleep(unreachableAfter).pipe(
                Effect.andThen(update((current) => Outbox.stall(current, id, "unreachable"))),
                Effect.forkIn(scope),
              ),
            )
          }),
        ),
        Effect.retry({ while: isUnreachable, schedule: retrySchedule }),
        Effect.catchIf(isUnreachable, (cause) =>
          Effect.sync(() => {
            sends.stops += 1
          }).pipe(Effect.andThen(Effect.fail(new AccessFailed({ cause })))),
        ),
        Effect.ensuring(
          Effect.suspend(() =>
            Option.isSome(unreachableTimer.current) ? Fiber.interrupt(unreachableTimer.current.value) : Effect.void,
          ),
        ),
      ),
    ).pipe(Effect.tapError(() => update((current) => Outbox.stall(current, id, "unsent"))))
    const echoed = yield* SubscriptionRef.modify(state, (current) => [
      !current.outbox.has(id),
      Outbox.acknowledge(current, id),
    ])
    if (!echoed) yield* execute({ _tag: "Revalidate", read: { _tag: "Pending", sessionID: root } })
  })

  const prompt = Effect.fnUntraced(function* (input: PromptInput) {
    const item: Outbox.Kept = {
      id: input.id ?? SessionMessage.ID.create(),
      delivery: input.delivery ?? "steer",
      ...Struct.pick(input, ["text", "presentation", "agents", "skills"]),
      ...(input.files?.length && { files: input.files }),
    }
    const id = item.id
    const before = yield* SubscriptionRef.get(state)
    const fresh = Outbox.isFresh(before, root, id)
    if (!fresh && !before.outbox.has(id)) return id
    const now = yield* DateTime.now
    yield* update((current) => Outbox.admit(current, proposed(item), now))
    kept.set(id, item)
    if (options.outbox) yield* options.outbox.put(item)
    const stopped = (yield* SubscriptionRef.get(boot))._tag
    if ((stopped === "Stopped" || stopped === "Failed") && options.restart) {
      yield* options.restart.pipe(
        Effect.mapError((cause) => new AccessFailed({ cause })),
        Effect.tapError(() => update((current) => Outbox.stall(current, id, "unsent"))),
      )
      yield* restarting
    }
    // oxlint-disable-next-line ren/no-comments -- A caller who just wrote a message gets a refused one back with the error. Nobody else holds the text of an older one, so it stays as unsent.
    yield* deliver(item, input).pipe(
      Effect.tapError((error) =>
        fresh && !(error instanceof AccessFailed)
          ? update((current) => Outbox.rollback(current, root, id))
          : Effect.void,
      ),
    )
    return id
  })

  // oxlint-disable-next-line ren/no-comments -- A person and the retry time can both ask for this, so each message goes with the first one that takes it. A refused message stays unsent and holds back none of the others; the refusal of the last one is the answer.
  const sendAgain = (items: ReadonlyArray<Outbox.Kept>) =>
    Effect.gen(function* () {
      const refused = yield* Effect.forEach(
        items,
        Effect.fnUntraced(function* (item) {
          const isUnsent = yield* SubscriptionRef.modify(state, (current) =>
            ChatState.stalled(current, item.id) === "unsent"
              ? [true, Outbox.resume(current, item.id)]
              : [false, current],
          )
          if (!isUnsent) return Option.none()
          return yield* prompt(item).pipe(
            Effect.as(Option.none()),
            Effect.catchIf((error) => !(error instanceof AccessFailed), Effect.succeedSome),
          )
        }),
      )
      const last = Option.flatten(Option.fromNullishOr(refused.at(-1)))
      if (Option.isSome(last)) return yield* Effect.fail(last.value)
    }).pipe(Effect.catchTag("ChatSession.AccessFailed", () => Effect.void))

  // oxlint-disable-next-line ren/no-comments -- Another open page of this chat can have sent or removed an unsent message meanwhile: then it is no longer stored, and this page drops it.
  const resend: Effect.Effect<void> = Effect.gen(function* () {
    if (options.outbox) {
      const stored = new Set((yield* options.outbox.load).map((item) => item.id))
      yield* update((current) =>
        [...kept.keys()]
          .filter((id) => !stored.has(id) && ChatState.stalled(current, id) === "unsent")
          .reduce((next, id) => Outbox.rollback(next, root, id), current),
      )
    }
    yield* sendAgain([...kept.values()])
  }).pipe(Effect.catch(report))

  const resendWhenReady: Effect.Effect<void> = SubscriptionRef.changes(boot).pipe(
    Stream.filter((current) => current._tag !== "Starting"),
    Stream.runHead,
    Effect.flatMap((current) => (Option.exists(current, (each) => each._tag === "Ready") ? resend : Effect.void)),
  )

  const retryMessage = Effect.fnUntraced(function* (id: SessionMessage.ID) {
    const current = yield* SubscriptionRef.get(state)
    const unsent = [...kept.values()].filter((item) => ChatState.stalled(current, item.id) === "unsent")
    yield* sendAgain(unsent.slice(0, unsent.findIndex((item) => item.id === id) + 1))
  })

  const removeMessage = Effect.fnUntraced(function* (id: SessionMessage.ID) {
    if (ChatState.stalled(yield* SubscriptionRef.get(state), id) !== "unsent") return null
    const item = kept.get(id) ?? null
    yield* update((current) => Outbox.rollback(current, root, id))
    return item
  })

  const retry = Effect.gen(function* () {
    const current = (yield* SubscriptionRef.get(boot))._tag
    if (current !== "Failed" && current !== "Stopped" && current !== "Starting") return
    if (!options.restart) return yield* new AccessFailed({ cause: new Error("This chat cannot start again") })
    yield* options.restart.pipe(Effect.mapError((cause) => new AccessFailed({ cause })))
    yield* restarting
    yield* connection.wake
    if (current === "Starting") return
    yield* resend.pipe(Effect.andThen(resendWhenReady), Effect.forkIn(scope))
  })

  const command = Effect.fnUntraced(function* (input: CommandInput) {
    const delivery = input.delivery ?? "steer"
    yield* connection.wake
    yield* send(
      Effect.gen(function* () {
        const api = yield* applySelection(input.model, delivery)
        return yield* api.session.command({
          sessionID: root,
          name: input.name,
          text: input.text,
          delivery,
          ...(input.agents && { agents: input.agents }),
          ...(input.skills && { skills: input.skills }),
        })
      }),
    )
    yield* execute({ _tag: "Revalidate", read: { _tag: "Pending", sessionID: root } })
  })

  const cancelInput = (inboxID: SessionMessage.ID) =>
    connection.wake.pipe(
      Effect.andThen(send(Effect.flatMap(client, (api) => api.session.inbox.cancel({ sessionID: root, inboxID })))),
      Effect.andThen(
        update((current) =>
          ChatState.hasInput(current, root, inboxID)
            ? Reducer.retract(Outbox.acknowledge(current, inboxID), root, inboxID)
            : current,
        ),
      ),
      Effect.ensuring(execute({ _tag: "Revalidate", read: { _tag: "Pending", sessionID: root } })),
    )

  // oxlint-disable-next-line ren/no-comments -- The message moves at once, before the connection wakes and the brain answers, and keeps that place until the prompt leaves the inbox. If the brain refuses, the revalidation puts it back where the brain has it.
  const redirect = (inboxID: SessionMessage.ID, delivery: SessionInbox.Delivery) =>
    update((current) => Reducer.redirect(current, root, inboxID, delivery)).pipe(
      Effect.andThen(connection.wake),
      Effect.andThen(
        send(Effect.flatMap(client, (api) => api.session.inbox.update({ sessionID: root, inboxID, delivery }))),
      ),
      Effect.tapError(() => update((current) => Reducer.redirected(current, inboxID))),
      Effect.ensuring(execute({ _tag: "Revalidate", read: { _tag: "Pending", sessionID: root } })),
    )

  const reorderInput = (inboxIDs: ReadonlyArray<SessionMessage.ID>) =>
    Effect.gen(function* () {
      if (ChatState.revertMessageID(yield* SubscriptionRef.get(state), root))
        return yield* new QueueRefused({ reason: "reverted" })
      yield* connection.wake
      const cancelled = yield* send(
        Effect.gen(function* () {
          const api = yield* client
          const plan = QueueRewrite.plan(yield* api.session.inbox.list({ sessionID: root }), inboxIDs, options.sender)
          if (plan._tag === "Refused") return yield* new QueueRefused({ reason: plan.reason })
          if (plan._tag === "Unchanged") return []
          const admitted: Array<SessionMessage.ID> = []
          yield* Effect.forEach(
            plan.readmit,
            (item) =>
              Effect.suspend(() => {
                const id = SessionMessage.ID.create()
                admitted.push(id)
                return api.session.prompt({
                  sessionID: root,
                  id,
                  text: item.payload.text,
                  delivery: "queue",
                  resume: false,
                  ...(item.payload.presentation && { presentation: item.payload.presentation }),
                  ...(item.payload.agents && { agents: item.payload.agents }),
                  ...(item.payload.uploads && {
                    files: item.payload.uploads.map((file) => ({ path: file.path, name: file.name })),
                  }),
                  ...(item.payload.skills && {
                    skills: item.payload.skills.map((skill) => ({
                      id: skill.id,
                      ...(skill.mention && { mention: skill.mention }),
                    })),
                  }),
                })
              }),
            { discard: true },
          ).pipe(
            Effect.tapError(() =>
              Effect.forEach(
                admitted,
                (inboxID) => api.session.inbox.cancel({ sessionID: root, inboxID }).pipe(Effect.ignore),
                { discard: true },
              ),
            ),
          )
          yield* Effect.forEach(plan.cancel, (inboxID) => api.session.inbox.cancel({ sessionID: root, inboxID }), {
            discard: true,
          })
          return plan.cancel
        }),
      )
      yield* update((current) =>
        cancelled.reduce(
          (next, inboxID) =>
            ChatState.hasInput(next, root, inboxID)
              ? Reducer.retract(Outbox.acknowledge(next, inboxID), root, inboxID)
              : next,
          current,
        ),
      )
    }).pipe(Effect.ensuring(execute({ _tag: "Revalidate", read: { _tag: "Pending", sessionID: root } })))

  const compaction = (id: SessionMessage.ID, model: SessionModel.Ref | undefined) =>
    send(
      Effect.gen(function* () {
        const api = yield* client
        if (model) yield* api.session.model.switch({ sessionID: root, model })
        return yield* api.session.compact({ sessionID: root, id })
      }),
    ).pipe(
      Effect.tap((item) => update((current) => Outbox.compacted(current, root, id, item))),
      Effect.tapError(() => update((current) => Outbox.compactFailed(current, root, id))),
    )

  const compacting: {
    current?:
      | Deferred.Deferred<Effect.Success<ReturnType<typeof compaction>>, Effect.Error<ReturnType<typeof compaction>>>
      | undefined
  } = {}

  const compact = (model?: SessionModel.Ref) =>
    Effect.suspend(() => {
      const active = compacting.current
      if (active) return Deferred.await(active)
      const done = Deferred.makeUnsafe<
        Effect.Success<ReturnType<typeof compaction>>,
        Effect.Error<ReturnType<typeof compaction>>
      >()
      compacting.current = done
      const id = SessionMessage.ID.create()
      return Effect.gen(function* () {
        const now = yield* DateTime.now
        yield* update((current) => Outbox.propose(current, root, id, now))
        yield* connection.wake
        yield* compaction(id, model).pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (compacting.current === done) compacting.current = undefined
            }).pipe(Effect.andThen(Deferred.done(done, exit))),
          ),
          Effect.forkIn(scope),
        )
        return yield* Deferred.await(done)
      })
    })

  const stage = (message: SessionMessage.User) =>
    connection.wake.pipe(
      Effect.andThen(
        send(
          Effect.gen(function* () {
            const api = yield* client
            if (ChatState.hasInput(yield* SubscriptionRef.get(state), root, message.id)) {
              yield* api.session.inbox.cancel({ sessionID: root, inboxID: message.id })
              return yield* update((current) =>
                Reducer.retract(Outbox.acknowledge(current, message.id), root, message.id),
              )
            }
            const boundary = yield* api.session.revert.stage({ sessionID: root, messageID: message.id })
            yield* update((current) => Hydrate.revert(current, root, boundary))
          }),
        ),
      ),
      Effect.as(Option.some(message)),
    )

  const revert = (messageID: SessionMessage.ID) =>
    Effect.flatMap(SubscriptionRef.get(state), (current) => {
      const message = ChatState.userMessages(current, root).find((item) => item.id === messageID)
      return message ? stage(message) : Effect.succeed(Option.none<SessionMessage.User>())
    })

  const undo = Effect.flatMap(SubscriptionRef.get(state), (current) => {
    const message = ChatState.visibleUserMessages(current, root).at(-1)
    return message ? stage(message) : Effect.succeed(Option.none<SessionMessage.User>())
  })

  // oxlint-disable-next-line ren/no-comments -- Undoes also the files that the undo left as they are, because Ren cannot tell who changed them.
  const undoKeptFiles = Effect.gen(function* () {
    const messageID = ChatState.revertMessageID(yield* SubscriptionRef.get(state), root)
    if (!messageID) return
    yield* connection.wake
    yield* send(
      Effect.gen(function* () {
        const api = yield* client
        const boundary = yield* api.session.revert.stage({ sessionID: root, messageID, undoesAll: true })
        yield* update((current) => Hydrate.revert(current, root, boundary))
      }),
    )
  })

  const redo = Effect.gen(function* () {
    if (!ChatState.revertMessageID(yield* SubscriptionRef.get(state), root)) return
    yield* connection.wake
    yield* send(Effect.flatMap(client, (api) => api.session.revert.clear({ sessionID: root })))
    yield* update((current) => Hydrate.revert(current, root, undefined))
  })

  const rename = (title: string) =>
    Effect.gen(function* () {
      const trimmed = title.trim()
      if (!trimmed || (yield* SubscriptionRef.get(state)).info[root]?.title === trimmed) return
      yield* Effect.flatMap(client, (api) => api.session.rename({ sessionID: root, title: trimmed }))
      yield* update((current) => Hydrate.rename(current, root, trimmed))
    })

  const reveal = (sessionID: Session.ID, messageID: SessionMessage.ID): Effect.Effect<boolean, unknown> =>
    Effect.gen(function* () {
      const current = yield* SubscriptionRef.get(state)
      if (ChatState.messages(current, sessionID).some((item) => item.id === messageID)) return true
      if (!ChatState.more(current, sessionID)) return false
      yield* loadMore(sessionID)
      return yield* reveal(sessionID, messageID)
    })

  const enrich = (sessionID: Session.ID) => {
    const select = <A>(f: (current: ChatState.State) => A) => Effect.map(SubscriptionRef.get(state), f)
    return enrichLeadingTurn({
      messages: select((current) => ChatState.messages(current, sessionID)),
      more: select((current) => ChatState.more(current, sessionID)),
      loading: select((current) => ChatState.loadingHistory(current, sessionID)),
      loadMore: loadMore(sessionID),
      pause: Effect.sleep(leadingTurnPageDelay),
      maxPages: leadingTurnPageLimit,
    })
  }

  const removePermission = (sessionID: Session.ID, requestID: Permission.RequestID) =>
    update((current) =>
      Hydrate.permissions(
        current,
        sessionID,
        (current.permissions[sessionID] ?? []).filter((request) => request.id !== requestID),
      ),
    )

  const removeForm = (sessionID: Session.ID, formID: Form.ID) =>
    update((current) =>
      Hydrate.forms(
        current,
        sessionID,
        (current.forms[sessionID] ?? []).filter((form) => form.id !== formID),
      ),
    ).pipe(Effect.andThen(execute({ _tag: "Refresh", read: { _tag: "Forms", sessionID } })))

  const forgetExpired = (sessionID: Session.ID, formID: Form.ID) =>
    update((current) => ({
      ...current,
      expired: ChatState.set(
        current.expired,
        sessionID,
        ChatState.expiredForms(current, sessionID).filter((form) => form.id !== formID),
      ),
    }))

  const replyPermission = (
    sessionID: Session.ID,
    requestID: Permission.RequestID,
    reply: Permission.Reply,
    message?: string,
  ) =>
    Effect.flatMap(client, (api) =>
      api.session.permission.reply({
        sessionID,
        requestID,
        reply,
        ...(message?.trim() && { message: message.trim() }),
      }),
    ).pipe(
      Effect.catchTag("NotFoundError", () => Effect.void),
      Effect.andThen(removePermission(sessionID, requestID)),
    )

  const autoApprove = yield* SubscriptionRef.make(options.autoApprove ?? false)
  const responded = new Set<string>()

  const approve = (request: Permission.Request) => {
    const attempt = (retries: number): Effect.Effect<void, unknown> =>
      replyPermission(request.sessionID, request.id, "once").pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            if (retries >= autoApproveRetries) return yield* Effect.fail(error)
            yield* Effect.sleep(`${retries + 1} seconds`)
            if (!(yield* SubscriptionRef.get(autoApprove))) return
            return yield* attempt(retries + 1)
          }),
        ),
      )
    return attempt(0).pipe(
      Effect.catch((error) => Effect.sync(() => responded.delete(request.id)).pipe(Effect.andThen(report(error)))),
    )
  }

  yield* Stream.zipLatestWith(
    SubscriptionRef.changes(state),
    SubscriptionRef.changes(autoApprove),
    (current, enabled) => (enabled ? Object.values(current.permissions).flat() : []),
  ).pipe(
    Stream.runForEach((requests) =>
      Effect.forEach(
        requests.filter((request) => !responded.has(request.id)),
        (request) =>
          Effect.suspend(() => {
            responded.add(request.id)
            if (responded.size > respondedLimit) responded.delete(responded.values().next().value ?? request.id)
            return Effect.forkIn(approve(request), scope)
          }),
        { discard: true },
      ),
    ),
    Effect.forkIn(scope),
  )

  yield* Effect.addFinalizer(() =>
    Effect.forEach([...settling.values()], (fiber) => Fiber.interrupt(fiber), { discard: true }),
  )

  // oxlint-disable-next-line ren/no-comments -- Typing in a parked chat asks Ren for access, which wakes its brain before the send; at most once per 5 minutes.
  const prepared = { at: Number.NEGATIVE_INFINITY }
  const typing = Effect.gen(function* () {
    if ((yield* SubscriptionRef.get(connection.status)) !== "parked") return
    const now = yield* Clock.currentTimeMillis
    if (now - prepared.at < prepareEveryMs) return
    prepared.at = now
    yield* client.pipe(Effect.ignore, Effect.forkIn(scope))
  })

  // oxlint-disable-next-line ren/no-comments -- Messages kept before a reload go again with their ids; the brain skips an id it already has. Only a person starts a stopped chat, so these do not.
  yield* Effect.forEach(restored, (item) => deliver(item).pipe(Effect.catch(report)), {
    discard: true,
  }).pipe(Effect.forkIn(scope))

  return {
    sessionID: root,
    state,
    status: connection.status,
    retryAt: connection.retryAt,
    reconnectingSince,
    live: Effect.flatMap(client, (api) => api.session.live({ sessionID: root })),
    retryClaude: Effect.flatMap(client, (api) => api.session.retryClaude({ sessionID: root })),
    modelsRevision,
    boot,
    open,
    enrich,
    loadMore,
    reveal,
    prompt,
    retryMessage,
    retryUnsent: resend,
    removeMessage,
    retry,
    compact,
    revert,
    undo,
    undoKeptFiles,
    redo,
    rename,
    command,
    cancelInput,
    steerInput: (inboxID: SessionMessage.ID) => redirect(inboxID, "steer"),
    queueInput: (inboxID: SessionMessage.ID) => redirect(inboxID, "queue"),
    reorderInput,
    wake: connection.wake,
    retryNow: connection.retryNow,
    typing,
    resync: connection.resync,
    foreground: connection.foreground.pipe(Effect.andThen(returned.release)),
    models: Effect.flatMap(client, (api) => api.model.list()),
    agents: Effect.flatMap(client, (api) => api.agent.list({ sessionID: root })),
    skills: Effect.flatMap(client, (api) => api.skill.list({ sessionID: root })),
    commands: Effect.flatMap(client, (api) => api.command.list({ sessionID: root })),
    searchFiles: (query: string, type?: FileSystem.EntryType) =>
      Effect.flatMap(client, (api) => api.file.search({ sessionID: root, query, ...(type && { type }) })),
    listFiles: (path: string) =>
      Effect.flatMap(client, (api) => api.file.list({ sessionID: root, ...(path && { path }) })),
    readFile: (path: string) => Effect.flatMap(client, (api) => api.file.read({ sessionID: root, path })),
    vcs: (path: string) => Effect.flatMap(client, (api) => api.vcs.get({ sessionID: root, ...(path && { path }) })),
    vcsProjects: Effect.flatMap(client, (api) => api.vcs.projects({ sessionID: root })),
    vcsDiff: (mode: SessionVcs.Mode, path: string) =>
      Effect.flatMap(client, (api) => api.vcs.diff({ sessionID: root, mode, ...(path && { path }) })),
    interrupt: Effect.flatMap(client, (api) => api.session.interrupt({ sessionID: root, resume: true })),
    stop: (sessionID: Session.ID) => Effect.flatMap(client, (api) => api.session.interrupt({ sessionID })),
    background: Effect.flatMap(client, (api) => api.session.background({ sessionID: root })),
    switchModel: (model: SessionModel.Ref) =>
      send(Effect.flatMap(client, (api) => api.session.model.switch({ sessionID: root, model }))),
    autoApprove,
    replyPermission,
    replyWebSearch: (form: Form.Info, selection: string | false) =>
      connection.wake.pipe(
        Effect.andThen(
          WebSearch.reply({
            form,
            selection,
            events,
            lost: SubscriptionRef.changes(connection.status).pipe(
              Stream.drop(1),
              Stream.filter((next) => next === "reconnecting" || next === "parked"),
              Stream.runHead,
              Effect.asVoid,
            ),
            reply: (target, answer) =>
              Effect.flatMap(client, (api) =>
                api.session.form.reply({ sessionID: Session.ID.make(target.sessionID), formID: target.id, answer }),
              ).pipe(Effect.andThen(removeForm(Session.ID.make(target.sessionID), target.id))),
          }),
        ),
      ),
    replyForm: (sessionID: Session.ID, formID: Form.ID, answer: Form.Answer) =>
      Effect.gen(function* () {
        const expired = ChatState.expiredForms(yield* SubscriptionRef.get(state), sessionID).find(
          (form) => form.id === formID,
        )
        if (!expired)
          return yield* Effect.flatMap(client, (api) => api.session.form.reply({ sessionID, formID, answer })).pipe(
            Effect.catchTags({ NotFoundError: () => Effect.void, ConflictError: () => Effect.void }),
            Effect.andThen(removeForm(sessionID, formID)),
          )
        yield* forgetExpired(sessionID, formID)
        yield* prompt({ text: quote(expired, answer) })
      }),
    cancelForm: (sessionID: Session.ID, formID: Form.ID) =>
      Effect.flatMap(client, (api) => api.session.form.cancel({ sessionID, formID })).pipe(
        Effect.catchTags({ NotFoundError: () => Effect.void, ConflictError: () => Effect.void }),
        Effect.andThen(removeForm(sessionID, formID)),
        Effect.andThen(forgetExpired(sessionID, formID)),
      ),
    runShell: (command: string) => Effect.flatMap(client, (api) => api.shell.create({ sessionID: root, command })),
    shell: (sessionID: Session.ID, shellID: Shell.ID) =>
      Effect.flatMap(client, (api) => api.shell.get({ sessionID, shellID })),
    shellOutput: (sessionID: Session.ID, shellID: Shell.ID, cursor: number) =>
      Effect.flatMap(client, (api) => api.shell.output({ sessionID, shellID, cursor })),
    stopShell: (sessionID: Session.ID, shellID: Shell.ID) =>
      Effect.flatMap(client, (api) => api.shell.remove({ sessionID, shellID })).pipe(
        Effect.andThen(update((current) => Hydrate.stopShell(current, shellID))),
      ),
  }
})

export type ChatSession = Effect.Success<ReturnType<typeof make>>
