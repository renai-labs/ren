export * as HotReload from "./hot-reload.js"

import { HandConnections } from "./hand/connections.js"
import { Feature, type PullReply } from "@ren/brain-api/ren-api"
import { Session } from "@ren/schema/session"
import { Clock, Context, DateTime, Duration, Effect, Equal, Layer, Option, Ref, Schema, Semaphore } from "effect"
import { FetchHttpClient } from "effect/http"
import { AppStore } from "./app-store.js"
import { ChannelStore } from "./channel-store.js"
import { ChatHand } from "./chat-hand.js"
import { BrainKeys } from "./brain-keys.js"
import { BrainStorage } from "./brain-storage.js"
import { Brain } from "./brain.js"
import { ChatSettings } from "./chat-settings.js"
import { CredentialEnv } from "./credential-env.js"
import { EgressFetch } from "./egress-fetch.js"
import { Fence } from "./fence.js"
import { Harness } from "./harness/harness.js"
import { CurrentToken } from "./current-token.js"
import { MemoryStore } from "./memory-store.js"
import { ModelCatalog } from "./model-catalog.js"
import { RenAddress } from "./ren-address.js"
import { Stop } from "./stop.js"

const deletedKey = "ren:deleted"

const folderAfter = Duration.days(7)

const Since = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Number))

export interface Interface {
  readonly pull: Effect.Effect<boolean>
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
    const egress = Option.getOrElse(yield* Effect.serviceOption(EgressFetch.Service), () => EgressFetch.none)
    const url = info.vars.REN_URL
    if (!url)
      return Service.of({
        pull: Effect.succeed(true),
        ensureChat: () => Effect.succeed(true),
      })
    const ren = yield* CurrentToken.client(url).pipe(
      Effect.provide(RenAddress.http.pipe(Layer.provide(FetchHttpClient.layer))),
    )
    const stopServices = yield* Effect.context<Fence.Service | Harness.Service | BrainStorage.Service>()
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

    // oxlint-disable-next-line ren/no-comments -- A chat whose hand is another one now asks Ren for access again, so no call reaches the hand it used before. The other chats keep their connections. An older Ren says only that the hand of the whole brain changed, which counts for each chat until Ren names its hand.
    const closeReplaced = Effect.fnUntraced(function* (reply: PullReply) {
      if (Option.isNone(connections)) return
      const known = new Map((yield* settings.chats).map((chat) => [chat.id, chat.hand]))
      const revision = Option.fromNullishOr(reply.computeRevision)
      const previous = yield* Ref.getAndSet(computeRevision, revision)
      const isChanged = Option.isSome(previous) && Option.isSome(revision) && previous.value !== revision.value
      if (!reply.chats.some((chat) => chat.hand)) {
        if (isChanged) yield* connections.value.reset
        return
      }
      yield* Effect.forEach(
        reply.chats.filter((chat) => {
          if (!chat.hand || !known.has(chat.id)) return false
          const before = known.get(chat.id)
          return before ? ChatHand.isReplaced(before, chat.hand) : isChanged
        }),
        (chat) => connections.value.release(chat.id),
        { discard: true },
      )
    })

    const keepNotes = (reply: PullReply) => Ref.set(activity.notes, reply.notes ?? [])

    const pull = Effect.gen(function* () {
      if (yield* fence.isRetired) return false
      const token = yield* brainToken.current
      if (Option.isNone(token)) {
        yield* Effect.logWarning("The brain has no valid token; it skips a pull")
        return false
      }
      // oxlint-disable-next-line ren/no-comments -- Read before Ren answers: an answer from before the stop knows nothing of it.
      const wasStopped = yield* Stop.isStopped.pipe(Effect.provide(stopServices))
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
      const asked = yield* egress.asked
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
              seq: session.seq,
              ...(touched.has(session.id) && { touched: true }),
            })),
            roots,
            chatsNeeded: [...new Set([...inFlight, ...loaded])],
            ...(Option.isSome(received) && { appsFingerprint: received.value }),
            ...asked,
            features: [Feature.delivered, Feature.notes, ...asked.features],
          },
        })
        .pipe(CurrentToken.withToken(token.value), Effect.timeout(CurrentToken.renAnswersWithin))
      yield* Ref.set(activity.pulledAt, Option.some(yield* DateTime.now))
      // oxlint-disable-next-line ren/no-comments -- Before the apps: their servers connect with it at once.
      yield* egress.save(reply.egress)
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
      yield* closeReplaced(reply)
      yield* keys.save(reply.publicKeys)
      yield* credentialEnv.apply({ ...reply.env, ...(reply.decryptList && { decryptList: reply.decryptList }) })
      if (reply.providers) yield* catalog.register(reply.providers, reply.closed)
      yield* fence.dispatch(settings.save(reply.layers, reply.chats))
      yield* keepNotes(reply)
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
      if (wasStopped && reply.isStopping === false) yield* Stop.undo.pipe(Effect.provide(stopServices))
      return true
    }).pipe(
      Effect.catchTag("GenerationRetiredError", (error) => fence.retire(error.message).pipe(Effect.as(false))),
      Effect.catch((error) =>
        Effect.logWarning("The pull failed; the brain keeps its last settings", error).pipe(Effect.as(false)),
      ),
      // oxlint-disable-next-line ren/no-comments -- A storage write that fails is a defect; the brain keeps its last settings and serves the request that pulled.
      Effect.catchDefect((defect) =>
        Effect.logError("The pull failed; the brain keeps its last settings", defect).pipe(Effect.as(false)),
      ),
      Effect.withSpan("HotReload.pull"),
    )

    const locked = pulls.withPermit(pull)
    const isKnown = (chat: Session.ID) => Effect.map(settings.chats, (chats) => chats.some((each) => each.id === chat))
    return Service.of({
      pull: locked,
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
