export * as HotReload from "./hot-reload.js"

import { HandConnections } from "./hand/connections.js"
import { Session } from "@ren/schema/session"
import { Clock, Context, DateTime, Duration, Effect, Equal, Layer, Option, Ref, Schema, Semaphore } from "effect"
import { FetchHttpClient } from "effect/http"
import { AppStore } from "./app-store.js"
import { ChannelStore } from "./channel-store.js"
import { BrainKeys } from "./brain-keys.js"
import { BrainStorage } from "./brain-storage.js"
import { Brain } from "./brain.js"
import { ChatSettings } from "./chat-settings.js"
import { CredentialEnv } from "./credential-env.js"
import { Fence } from "./fence.js"
import { Harness } from "./harness/harness.js"
import { CurrentToken } from "./current-token.js"
import { MemoryStore } from "./memory-store.js"
import { ModelCatalog } from "./model-catalog.js"
import { RenAddress } from "./ren-address.js"

const deletedKey = "ren:deleted"

const folderAfter = Duration.days(7)

const Since = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Number))

export interface Interface {
  readonly pull: Effect.Effect<void>
  readonly push: Effect.Effect<void>
  readonly tick: Effect.Effect<void>
  readonly ensureChat: (chat: Session.ID) => Effect.Effect<boolean>
}

export class Service extends Context.Service<Service, Interface>()("@ren/brain/HotReload") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const info = yield* Brain.Info
    const activity = yield* Brain.Activity
    const brainToken = yield* CurrentToken.Service
    const apps = yield* AppStore.Service
    const channels = yield* ChannelStore.Service
    const memory = yield* MemoryStore.Service
    const settings = yield* ChatSettings.Service
    const keys = yield* BrainKeys.Service
    const fence = yield* Fence.Service
    const harness = yield* Harness.Service
    const credentialEnv = yield* CredentialEnv.Service
    const catalog = yield* ModelCatalog.Service
    const connections = yield* Effect.serviceOption(HandConnections.Service)
    const url = info.vars.REN_URL
    if (!url)
      return Service.of({
        pull: Effect.void,
        push: Effect.void,
        tick: Effect.void,
        ensureChat: () => Effect.succeed(true),
      })
    const ren = yield* CurrentToken.client(url).pipe(
      Effect.provide(RenAddress.http.pipe(Layer.provide(FetchHttpClient.layer))),
    )
    const pulls = yield* Semaphore.make(1)
    const computeRevision = yield* Ref.make(Option.none<number>())
    const receivedFingerprint = yield* Ref.make(Option.none<string>())
    const storage = yield* BrainStorage.Service
    const unapplied = yield* Ref.make({ apps: false, channels: false, memory: false })
    const deletedSince = Effect.promise(() => storage.get(deletedKey)).pipe(
      Effect.map((text) =>
        Option.getOrElse(Schema.decodeUnknownOption(Since)(text ?? "{}"), (): Readonly<Record<string, number>> => ({})),
      ),
    )

    const pull = Effect.gen(function* () {
      if (yield* fence.isRetired) return
      const token = yield* brainToken.current
      if (Option.isNone(token)) return yield* Effect.logWarning("The brain has no valid token; it skips a pull")
      const inFlight = yield* Ref.get(activity.inFlight)
      const held = yield* Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* harness.getIfOpen
          return Option.isNone(opened) ? Option.none() : Option.some(yield* opened.value.sessions)
        }),
      )
      const sessions = Option.getOrElse(held, () => [])
      const roots = sessions.filter((session) => session.root).map((session) => Session.ID.make(session.id))
      const loaded = yield* Option.match(held, {
        onNone: () => Effect.map(settings.chats, (chats) => chats.map((chat) => chat.id)),
        onSome: () => Effect.succeed(roots),
      })
      // oxlint-disable-next-line ren/no-comments -- A chat that the harness does not hold now is named at a later pull, when it does.
      const touched = yield* Ref.modify(activity.touched, (all) => {
        const named = new Set(sessions.flatMap((session) => (all.has(session.id) ? [session.id] : [])))
        return [named, new Set([...all].filter((id) => !named.has(id)))]
      })
      const received = yield* Ref.get(receivedFingerprint)
      const reply = yield* ren.pull
        .pull({
          payload: {
            version: info.version,
            keyIds: (yield* keys.current).map((key) => key.id),
            sessions: sessions.map((session) => ({
              id: Session.ID.make(session.id),
              busy: session.active,
              progress: session.progress,
              background: session.background,
              ...(touched.has(session.id) && { touched: true }),
            })),
            roots,
            chatsNeeded: [...new Set([...inFlight, ...loaded])],
            ...(Option.isSome(received) && { appsFingerprint: received.value }),
          },
        })
        .pipe(CurrentToken.withToken(token.value), Effect.timeout(CurrentToken.renAnswersWithin))
      yield* Ref.set(activity.pulledAt, Option.some(yield* DateTime.now))
      // oxlint-disable-next-line ren/no-comments -- Each store compares its part with what it has, and the harness gets only the parts that changed.
      const appsChanged = reply.apps
        ? yield* apps.save(reply.apps).pipe(
            Effect.tap(Ref.set(receivedFingerprint, Option.some(reply.apps.fingerprint))),
            Effect.catch((error) =>
              Effect.logWarning("The brain keeps its last app catalog", error).pipe(Effect.as(false)),
            ),
          )
        : false
      const channelsChanged = yield* channels
        .save(reply.channels ?? [])
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning("The brain keeps its last channel servers", error).pipe(Effect.as(false)),
          ),
        )
      const memoryChanged = reply.memory
        ? yield* memory
            .save(reply.memory)
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning("The brain keeps its last memory", error).pipe(Effect.as(false)),
              ),
            )
        : false
      const changed = yield* Ref.updateAndGet(unapplied, (found) => ({
        apps: found.apps || appsChanged,
        channels: found.channels || channelsChanged,
        memory: found.memory || memoryChanged,
      }))
      // oxlint-disable-next-line ren/no-comments -- Ren applied another hand at the brain's wake: each session asks for its hand again, so no call reaches the one it used before.
      const revision = Option.fromNullishOr(reply.computeRevision)
      const previous = yield* Ref.getAndSet(computeRevision, revision)
      if (Option.isSome(previous) && Option.isSome(revision) && previous.value !== revision.value)
        yield* Option.match(connections, { onNone: () => Effect.void, onSome: (found) => found.reset })
      yield* keys.save(reply.publicKeys)
      yield* credentialEnv.apply({ ...reply.env, ...(reply.decryptList && { decryptList: reply.decryptList }) })
      if (reply.providers) yield* catalog.register(reply.providers, reply.closed)
      yield* settings.save(reply.layers, reply.chats)
      yield* Effect.scoped(
        Effect.gen(function* () {
          const current = yield* harness.getIfOpen
          if (Option.isNone(current)) return
          const opened = current.value
          yield* opened.configure({
            ...(changed.apps && { apps: yield* apps.current }),
            ...(changed.channels && { channels: yield* channels.current }),
            ...(changed.memory && { memory: yield* memory.current }),
          })
          yield* Ref.set(unapplied, { apps: false, channels: false, memory: false })
          yield* opened.refreshModels
          // oxlint-disable-next-line ren/no-comments -- A chat Ren deleted leaves the harness at once; a busy one is interrupted first. Its folder goes after 7 days of Ren naming it deleted.
          yield* Effect.forEach(
            reply.deleted,
            (id) =>
              Effect.gen(function* () {
                const session = sessions.find((each) => each.id === id)
                if (session?.active) yield* session.interrupt
                yield* opened.transcript.drop(id)
              }),
            { discard: true },
          )
          const now = yield* Clock.currentTimeMillis
          const since = yield* deletedSince
          const next = Object.fromEntries(reply.deleted.map((id) => [id, since[id] ?? now]))
          const due = reply.deleted.filter((id) => now - (next[id] ?? now) >= Duration.toMillis(folderAfter))
          yield* Effect.forEach(due, (id) => opened.transcript.removeFolder(id), { discard: true })
          if (!Equal.equals(next, since)) yield* Effect.promise(() => storage.put(deletedKey, JSON.stringify(next)))
        }),
      )
    }).pipe(
      Effect.catchTag("GenerationRetiredError", (error) => fence.retire(error.message)),
      Effect.catch((error) => Effect.logWarning("The pull failed; the brain keeps its last settings", error)),
      // oxlint-disable-next-line ren/no-comments -- A storage write that fails is a defect; the pull must still end, or the push loop stays marked running and no later push or timed pull runs.
      Effect.catchDefect((defect) => Effect.logError("The pull failed; the brain keeps its last settings", defect)),
      Effect.withSpan("HotReload.pull"),
    )

    const locked = pulls.withPermit(pull)
    const isKnown = (chat: Session.ID) => Effect.map(settings.chats, (chats) => chats.some((each) => each.id === chat))
    const scope = yield* Effect.scope
    // oxlint-disable-next-line ren/no-comments -- A push during a running pull marks one more pull, which starts when the running one ends; more pushes in that time add nothing. The caller never waits.
    const state = yield* Ref.make({ running: false, again: false })
    const next = Ref.modify(state, (found) =>
      found.again ? [true, { running: true, again: false }] : [false, { running: false, again: false }],
    )
    const drain: Effect.Effect<void> = Effect.gen(function* () {
      yield* locked
      if (yield* next) yield* drain
    })
    const push = Effect.gen(function* () {
      const start = yield* Ref.modify(state, (found) =>
        found.running ? [false, { running: true, again: true }] : [true, { running: true, again: false }],
      )
      if (start) yield* drain.pipe(Effect.withErrorReporting, Effect.forkIn(scope))
    }).pipe(Effect.withSpan("HotReload.push"))

    return Service.of({
      pull: locked,
      push,
      // oxlint-disable-next-line ren/no-comments -- An open harness pulls every PULL_INTERVAL_MS; the alarm starts the pull and does not wait for it.
      tick: Effect.gen(function* () {
        if (!(yield* harness.state).isOpen) return
        const last = yield* Ref.get(activity.pulledAt)
        const now = yield* DateTime.now
        if (
          Option.isSome(last) &&
          DateTime.toEpochMillis(now) - DateTime.toEpochMillis(last.value) < info.vars.PULL_INTERVAL_MS
        )
          return
        yield* push
      }),
      ensureChat: (chat) =>
        pulls.withPermit(
          Effect.gen(function* () {
            if (yield* isKnown(chat)) return true
            yield* pull
            return yield* isKnown(chat)
          }),
        ),
    })
  }),
)
