export * as Brain from "./brain.js"

import { Brain } from "@ren/schema/brain"
import type { Session } from "@ren/schema/session"
import { Context, DateTime, Deferred, Effect, Exit, Layer, Option, Ref, Scope, Semaphore } from "effect"
import { FetchHttpClient } from "effect/http"
import type { State as BrainApiState } from "@ren/brain-api/brain-api"
import type { PullNote } from "@ren/brain-api/ren-api"
import { AppStore } from "./app-store.js"
import { ChannelStore } from "./channel-store.js"
import { MemoryStore } from "./memory-store.js"
import { Env } from "./env.js"
import { Fence } from "./fence.js"
import { Harness } from "./harness/harness.js"
import { Holds } from "./holds.js"
import { CredentialEnv } from "./credential-env.js"
import { GitSources } from "./git-sources.js"
import { CurrentToken } from "./current-token.js"
import { ModelCatalog } from "./model-catalog.js"
import { ModelStore } from "./model-store.js"
import { ModelRefresh } from "./model-refresh.js"
import { RenAddress } from "./ren-address.js"
import { Scheduler } from "./scheduler.js"

export const ID = Brain.ID

export class Info extends Context.Service<
  Info,
  {
    // oxlint-disable-next-line ren/no-comments -- When Cloudflare next wakes this brain. A process has no alarm.
    readonly nextAlarm: Effect.Effect<Option.Option<number>>
    readonly keepsHarnessOpen?: boolean
    readonly brainId: Brain.ID
    readonly generation: number
    readonly version: string
    readonly runningVersion?: Effect.Effect<string>
    readonly vars: Env.Vars
  }
>()("@ren/brain/Brain/Info") {}

interface Usage {
  readonly requests: number
  readonly open: number
  // oxlint-disable-next-line ren/no-comments -- `asked`: a request wants a check-up after its work, so the run that it triggers only sets the time. `timed`: the next check-up has a time.
  readonly checkUp: "none" | "asked" | "timed"
}

export class Activity extends Context.Service<
  Activity,
  {
    readonly usage: Ref.Ref<Usage>
    readonly boot: Scope.Closeable
    readonly dirty: Ref.Ref<boolean>
    // oxlint-disable-next-line ren/no-comments -- When the save job runs next by itself, in milliseconds. A check-up leaves an earlier save to it, so a chat that keeps changing cannot shorten the delay after a failed save.
    readonly saveAt: Ref.Ref<number>
    readonly interrupting: Ref.Ref<number>
    readonly configuring: Semaphore.Semaphore
    readonly pulledAt: Ref.Ref<Option.Option<DateTime.Utc>>
    // oxlint-disable-next-line ren/no-comments -- The chats whose files or diff a person asked for since the last pull: Ren keeps their reservations on their hands.
    readonly touched: Ref.Ref<ReadonlySet<string>>
    readonly inFlight: Ref.Ref<ReadonlyArray<Session.ID>>
    // oxlint-disable-next-line ren/no-comments -- The notes of Ren that this brain has not added yet. Each pull sends all that no save has confirmed, so nothing here needs to outlive the process.
    readonly notes: Ref.Ref<ReadonlyArray<PullNote>>
  }
>()("@ren/brain/Brain/Activity") {}

export class Routes extends Context.Service<
  Routes,
  { readonly owns: (pathname: string) => boolean; readonly fetch: (request: Request) => Promise<Response> }
>()("@ren/brain/Brain/Routes") {}

export class Chat extends Context.Service<
  Chat,
  { readonly owns: (pathname: string) => boolean; readonly fetch: (request: Request) => Promise<Response> }
>()("@ren/brain/Brain/Chat") {}

export class CheckUp extends Context.Service<
  CheckUp,
  {
    readonly open: Effect.Effect<Harness.Instance, never, Scope.Scope>
    readonly checkUp: Effect.Effect<Scheduler.Next>
  }
>()("@ren/brain/Brain/CheckUp") {}

// oxlint-disable-next-line ren/no-comments -- The next check-up has a time before the request can start work, so a brain that stops during that work is started again.
const acquireFor = (options: { readonly stopping: boolean }) =>
  Effect.gen(function* () {
    const activity = yield* Activity
    const harness = yield* Harness.Service
    const scheduler = yield* Scheduler.Service
    const reconcile = yield* CheckUp
    yield* Effect.acquireRelease(
      Ref.update(activity.usage, (usage) => ({ ...usage, requests: usage.requests + 1, open: usage.open + 1 })),
      () => Ref.update(activity.usage, (usage) => ({ ...usage, open: usage.open - 1 })),
    )
    const isAsked = yield* Ref.modify(activity.usage, (usage) =>
      usage.checkUp === "timed" ? [false, usage] : [true, { ...usage, checkUp: "asked" as const }],
    )
    if (isAsked) yield* scheduler.trigger("reconcile")
    const wasOpen = (yield* harness.state).isOpen
    const opened = options.stopping ? yield* harness.get : yield* reconcile.open
    if (!wasOpen) yield* scheduler.trigger("pull")
    return opened
  })

export const acquire = acquireFor({ stopping: false })
export const acquireForStop = acquireFor({ stopping: true })

export const checkUpNow = Effect.gen(function* () {
  const activity = yield* Activity
  const scheduler = yield* Scheduler.Service
  yield* Ref.update(activity.usage, (usage) => ({ ...usage, checkUp: "timed" as const }))
  yield* scheduler.trigger("reconcile")
})

export const holdInFlight = Effect.fnUntraced(function* (chat: Session.ID) {
  const activity = yield* Activity
  yield* Effect.acquireRelease(
    Ref.update(activity.inFlight, (chats) => [...chats, chat]),
    () => Ref.update(activity.inFlight, (chats) => chats.toSpliced(chats.indexOf(chat), 1)),
  )
})

export const state = Effect.gen(function* () {
  const info = yield* Info
  const activity = yield* Activity
  const harness = yield* Harness.Service
  const opened = yield* harness.state
  const alarm = yield* info.nextAlarm
  return {
    brain: info.brainId,
    generation: info.generation,
    version: info.runningVersion ? yield* info.runningVersion : info.version,
    isOpen: opened.isOpen,
    holders: opened.holders,
    // oxlint-disable-next-line ren/no-comments -- A server from before the jobs needs this field.
    waitingSince: null,
    pulledAt: Option.getOrNull(yield* Ref.get(activity.pulledAt)),
    nextReconcileAt: Option.getOrNull(Option.map(alarm, DateTime.makeUnsafe)),
  } satisfies BrainApiState
})

export const fetch = Effect.fn("Brain.fetch")(function* (request: Request) {
  const address = request.headers.get(RenAddress.header)
  if (address) yield* RenAddress.Service.use((ren) => ren.adopt(address))
  const brain = yield* Routes
  const chat = yield* Chat
  const pathname = new URL(request.url).pathname
  if (brain.owns(pathname)) return yield* Effect.promise(() => brain.fetch(request))
  if (chat.owns(pathname)) return yield* Effect.promise(() => chat.fetch(request))
  const ready = yield* Deferred.make<Response>()
  yield* Effect.scoped(
    Effect.gen(function* () {
      const harness = yield* acquire
      const response = yield* Effect.promise(() => harness.fetch(request))
      const body = response.body
      if (!body) {
        yield* Deferred.succeed(ready, response)
        return
      }
      const stream: { readonly readable: ReadableStream; readonly writable: WritableStream } =
        "IdentityTransformStream" in globalThis ? new IdentityTransformStream() : new TransformStream()
      yield* Deferred.succeed(ready, new Response(stream.readable, response))
      yield* Effect.tryPromise(() => body.pipeTo(stream.writable)).pipe(Effect.ignore)
    }),
  ).pipe(
    Effect.onExit((exit) => (Exit.isFailure(exit) ? Deferred.failCause(ready, exit.cause) : Effect.void)),
    Effect.forkDetach,
  )
  return yield* Deferred.await(ready)
})

export const activityLayer = Layer.effect(
  Activity,
  Effect.all({
    usage: Ref.make<Usage>({ requests: 0, open: 0, checkUp: "none" }),
    boot: Effect.flatMap(Effect.scope, Scope.fork),
    dirty: Ref.make(false),
    saveAt: Ref.make(0),
    interrupting: Ref.make(0),
    configuring: Semaphore.make(1),
    pulledAt: Ref.make(Option.none<DateTime.Utc>()),
    touched: Ref.make<ReadonlySet<string>>(new Set()),
    inFlight: Ref.make<ReadonlyArray<Session.ID>>([]),
    notes: Ref.make<ReadonlyArray<PullNote>>([]),
  }),
)

export const servicesLayer = Layer.unwrap(
  Effect.gen(function* () {
    const brain = yield* Info
    const behindEgress = brain.vars.REN_EGRESS === "1"
    return (behindEgress ? ModelRefresh.layerEgress : ModelRefresh.layer(brain.vars.REN_URL)).pipe(
      Layer.provideMerge(behindEgress ? CurrentToken.layerEgress : CurrentToken.layer(brain.vars.REN_URL)),
      Layer.provideMerge(GitSources.layer),
      Layer.provideMerge(
        Layer.mergeAll(
          ModelStore.layer,
          Holds.layer,
          CredentialEnv.layer,
          AppStore.layer,
          ChannelStore.layer,
          MemoryStore.layer,
          ModelCatalog.layer,
        ),
      ),
      Layer.provideMerge(Fence.layer),
      Layer.provide(RenAddress.http),
      Layer.provide(FetchHttpClient.layer),
      Layer.provideMerge(
        behindEgress ? RenAddress.layerFixed(brain.vars.REN_URL) : RenAddress.layer(brain.vars.REN_URL),
      ),
    )
  }),
)
