export * as BrainTest from "./brain.js"

import { OpenCode } from "@opencode/client/effect"
import { SdkPlugins } from "@opencode/core/plugin/sdk"
import { Plugin } from "@opencode/plugin/effect"
import { createEmbeddedRoutes } from "@opencode/server/routes"
import { BrainApi } from "@ren/brain-api/brain-api"
import type { PullNote } from "@ren/brain-api/ren-api"
import { ChatApi } from "@ren/protocol/chat"
import type { AppCatalog } from "@ren/schema/app-catalog"
import { Models } from "@ren/schema/models"
import { Session } from "@ren/schema/session"
import { Context, Effect, Layer, Option, Predicate, Ref, Schema, Stream, SubscriptionRef } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { FetchHttpClient, HttpServer } from "effect/http"
import { HttpApiClient, HttpApiTest } from "effect/http-api"
import { BrainStorage } from "../../src/brain-storage.js"
import { BrainRoutes } from "../../src/brain-routes.js"
import { ClaudeState } from "../../src/claude-state.js"
import { Brain } from "../../src/brain.js"
import { Chat } from "../../src/chat.js"
import { ChatSettings } from "../../src/chat-settings.js"
import { Env } from "../../src/env.js"
import { Harness } from "../../src/harness/harness.js"
import type { HarnessConfig } from "../../src/harness/config.js"
import { OpenCodeHarness } from "../../src/harness/opencode/harness.js"
import { OpenCodeServer } from "../../src/harness/opencode/server.js"
import { OpenCodeEvents } from "../../src/harness/opencode/events.js"
import { Fence } from "../../src/fence.js"
import { Holds } from "../../src/holds.js"
import { CurrentToken } from "../../src/current-token.js"
import { HotReload } from "../../src/hot-reload.js"
import { Previews } from "../../src/previews.js"
import { ModelCatalog } from "../../src/model-catalog.js"
import { ModelRefresh } from "../../src/model-refresh.js"
import { ModelStore } from "../../src/model-store.js"
import { CodeUpdate } from "../../src/code-update.js"
import { DurableObjectScheduler } from "../../src/durable-object/scheduler.js"
import { Jobs } from "../../src/jobs.js"
import { Reconcile } from "../../src/reconcile.js"
import { Restore } from "../../src/restore.js"
import { Scheduler } from "../../src/scheduler.js"
import { Sync } from "../../src/sync.js"
import { ModelsTest } from "./models.js"
import { OpenCodeDriver } from "./opencode-driver.js"
import { Shared } from "./shared.js"
import { TestToken } from "./token.js"

// oxlint-disable-next-line ren/no-comments -- OpenCode waits seconds before it retries a failed model call; a test that only needs the retry to happen retries at once.
export const instantRetry = Plugin.define({
  id: "instant-retry",
  effect: (context) =>
    context.session
      .hook("retry", (event) =>
        Effect.sync(() => {
          if (event.decision.retry) event.decision = { retry: true, delay: 0 }
        }),
      )
      .pipe(Effect.asVoid),
})

export const make = Effect.fnUntraced(function* (
  options: {
    readonly database?: string
    readonly directory?: string
    readonly id?: Session.ID
    readonly vars?: Readonly<Record<string, string>>
    readonly plugin?: Plugin.Plugin
    readonly apps?: AppCatalog.Info
    readonly unreadableEvent?: string
    readonly stored?: Map<string, string>
    readonly archived?: ReadonlyArray<string>
    readonly cold?: boolean
    readonly opening?: Effect.Effect<void>
    readonly claude?: ClaudeState.Interface
    readonly restoring?: Effect.Effect<void>
    readonly sync?: Layer.Layer<Sync.Service, never, BrainStorage.Service | CurrentToken.Service>
  } = {},
) {
  const vars = Schema.decodeUnknownSync(Env.Vars)({ ...Shared.vars(Shared.stub().url), ...options.vars })
  const directory =
    options.directory ??
    (yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "ren-brain-"))),
      (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
    ))
  const issuer = yield* ModelsTest.issuer
  const id = options.id ?? Session.ID.create()
  const alarm: { at: number | null } = { at: null }
  const pulls = yield* SubscriptionRef.make(0)
  const onPull = yield* Ref.make(Effect.void)
  const services = yield* Layer.build(
    Previews.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          ModelRefresh.layer(issuer.url).pipe(
            Layer.provideMerge(CurrentToken.layer(issuer.url)),
            Layer.provideMerge(Fence.layer),
            Layer.provide(FetchHttpClient.layer),
          ),
          Layer.succeed(
            HotReload.Service,
            HotReload.Service.of({
              pull: SubscriptionRef.update(pulls, (count) => count + 1).pipe(
                Effect.andThen(Effect.flatten(Ref.get(onPull))),
                Effect.as(true),
              ),
              ensureChat: () => Effect.succeed(true),
            }),
          ),
          Layer.succeed(
            Brain.Info,
            Brain.Info.of({
              brainId: TestToken.brain,
              generation: 1,
              version: "test",
              vars,
              nextAlarm: Effect.sync(() => Option.fromNullishOr(alarm.at)),
            }),
          ),
          Brain.activityLayer,
          DurableObjectScheduler.layer({
            getAlarm: () => Promise.resolve(alarm.at),
            setAlarm: (at: number | Date) => Promise.resolve(void (alarm.at = Number(at))),
            deleteAlarm: () => Promise.resolve(void (alarm.at = null)),
          }),
          ChatSettings.layer,
          ModelCatalog.layer,
          Holds.layer,
        ),
      ),
      Layer.provideMerge(ModelsTest.storage(options.stored)),
    ),
  )
  const settings = Context.get(services, ChatSettings.Service)
  if (options.archived)
    yield* settings.save(
      yield* settings.layers,
      options.archived.map((id) => ({ id: Session.ID.make(id), archived: true, agent: null })),
    )
  const record = Effect.fnUntraced(function* (access: Models.Access, brainToken?: string) {
    yield* Context.get(services, ModelStore.Service).write(access, brainToken)
    yield* Context.get(services, ModelCatalog.Service).save(Models.catalog(access))
  })
  yield* record(Shared.access(undefined, Shared.stub().url))
  const host = yield* OpenCodeServer.make(
    (replacements) =>
      createEmbeddedRoutes(
        {
          database: { path: options.database ?? ":memory:" },
          config: { directory, project: false, content: vars.OPENCODE_CONFIG },
          models: { fetch: false },
          fs: { filewatcher: false, fff: false },
        },
        replacements,
      ).pipe(
        Layer.provide(HttpServer.layerServices),
        Layer.tap((services) => {
          const plugins = Context.get(services, SdkPlugins.Service)
          return options.plugin ? plugins.register(options.plugin) : Effect.void
        }),
      ),
    [],
    Context.get(services, ModelRefresh.Service),
    Option.none(),
    {
      saved: Option.none(),
      directoryOf: () => directory,
      apps: Option.fromUndefinedOr(options.apps),
      turns: {
        storage: Context.get(services, BrainStorage.Service),
        archived: Effect.map(settings.chats, ChatSettings.archived),
        held: Context.get(services, Holds.Service).stopped,
      },
    },
  )
  const harness = yield* OpenCodeHarness.make(
    options.unreadableEvent
      ? {
          ...host,
          fetch: (request) =>
            new URL(request.url).pathname === "/api/event"
              ? Promise.resolve(
                  new Response(
                    OpenCodeEvents.stream(host.fetch).pipe(
                      Stream.map((event) =>
                        Predicate.hasProperty(event, "type") && event.type === options.unreadableEvent
                          ? { ...event, data: {} }
                          : event,
                      ),
                      Stream.map((event) => new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)),
                      Stream.toReadableStream,
                    ),
                    { headers: { "content-type": "text/event-stream" } },
                  ),
                )
              : host.fetch(request),
        }
      : host,
    [],
    Option.none(),
    Option.none(),
    Option.none(),
    Context.get(services, Fence.Service),
    Context.get(services, Holds.Service),
  ).pipe(Effect.provide(services))
  const brain = Context.merge(
    services,
    yield* Layer.build(
      Layer.effectDiscard(Jobs.start).pipe(
        Layer.provideMerge(Restore.layer),
        Layer.provideMerge(Reconcile.layer),
        Layer.provideMerge(CodeUpdate.layerNone),
        Layer.provideMerge(
          options.sync ??
            Layer.effect(
              Sync.Service,
              Effect.map(Sync.make(Option.none()), (sync) =>
                Sync.Service.of({
                  ...sync,
                  restore: (input) => Effect.andThen(options.restoring ?? Effect.void, sync.restore(input)),
                }),
              ),
            ),
        ),
        Layer.provideMerge(Layer.succeedContext(services)),
        Layer.provideMerge(Harness.layer(Effect.as(options.opening ?? Effect.void, harness))),
      ),
    ),
  )
  if (harness.needsRecovery && !options.cold) yield* Effect.scoped(Context.get(brain, Brain.CheckUp).open)
  const client = yield* HttpApiTest.groups(BrainApi, ["brain"]).pipe(
    Effect.provide(BrainRoutes.handlers.pipe(Layer.provide(Layer.succeedContext(brain)))),
    Effect.provide(HttpServer.layerServices),
  )
  const web = Context.get(
    yield* Layer.build(BrainRoutes.layer.pipe(Layer.provide(Layer.succeedContext(brain)))),
    Brain.Routes,
  )
  const chatWeb = Context.get(
    yield* Layer.build(
      Chat.layer.pipe(
        Layer.provide(
          Layer.succeedContext(options.claude ? Context.add(brain, ClaudeState.Service, options.claude) : brain),
        ),
      ),
    ),
    Brain.Chat,
  )
  const chatFetch = (
    path: string,
    init: RequestInit = {},
    member: Parameters<typeof Chat.setMember>[1] = { sub: "user_1" },
  ) => {
    const request = new Request(`http://brain${path}`, init)
    Chat.setMember(request.headers, member)
    return chatWeb.fetch(request)
  }
  const chatAs = (member: Parameters<typeof Chat.setMember>[1]) =>
    HttpApiClient.make(ChatApi, { baseUrl: "http://brain" }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(
        FetchHttpClient.Fetch,
        Object.assign(
          (input: string | URL | Request, init?: RequestInit) => {
            const url = new URL(input instanceof Request ? input.url : String(input))
            return chatFetch(`${url.pathname}${url.search}`, input instanceof Request ? input : (init ?? {}), member)
          },
          { preconnect: fetch.preconnect },
        ),
      ),
    )
  const chat = yield* chatAs({ sub: "user_1" })
  const opencode = yield* OpenCode.make({ baseUrl: "http://opencode" }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(
      FetchHttpClient.Fetch,
      Object.assign(
        (input: string | URL | Request, init?: RequestInit) =>
          host.fetch(new Request(input instanceof Request ? input.url : String(input), init)),
        { preconnect: fetch.preconnect },
      ),
    ),
  )
  const install = (access: Models.Access, brainToken?: string) =>
    Effect.gen(function* () {
      yield* record(access, brainToken)
      const opened = Context.get(brain, Harness.Service)
      if ((yield* opened.state).isOpen)
        yield* Effect.scoped(Effect.flatMap(opened.get, (instance) => instance.configure({ models: access.endpoints })))
    })
  const transcript: Harness.Instance["transcript"] = harness.transcript
  return {
    id,
    directory,
    issuer,
    configureModels: (apiKeys?: Readonly<Record<string, Models.ApiKey>>, brainToken?: string) =>
      install(Shared.access(apiKeys, Shared.stub().url), brainToken),
    install,
    removeModels: install({ endpoints: [] }),
    configure: (update: HarnessConfig.Update) =>
      Effect.scoped(Effect.flatMap(Context.get(brain, Harness.Service).get, (instance) => instance.configure(update))),
    configuration: Effect.scoped(
      Effect.flatMap(Context.get(brain, Harness.Service).get, (instance) => instance.configuration),
    ),
    configureApps: (apps: AppCatalog.Info) =>
      Effect.scoped(
        Effect.flatMap(Context.get(brain, Harness.Service).get, (instance) =>
          instance.configure({ apps: Option.some(apps) }).pipe(Effect.andThen(Shared.appsSettled(instance))),
        ),
      ),
    state: client.brain["brain.state"](),
    checkUp: Ref.update(Context.get(brain, Brain.Activity).usage, (usage) => ({
      ...usage,
      checkUp: "timed" as const,
    })).pipe(Effect.andThen(Context.get(brain, Brain.CheckUp).checkUp)),
    pulls: SubscriptionRef.get(pulls),
    onPull: (work: Effect.Effect<void>) => Ref.set(onPull, work),
    settings,
    keepNotes: (notes: ReadonlyArray<PullNote>) => Ref.set(Context.get(brain, Brain.Activity).notes, notes),
    // oxlint-disable-next-line ren/no-comments -- What a pull that brings notes does.
    offer: (notes: ReadonlyArray<PullNote>) =>
      Ref.set(Context.get(brain, Brain.Activity).notes, notes).pipe(
        Effect.andThen(Context.get(brain, Scheduler.Service).trigger("notes")),
      ),
    waitingNotes: Ref.get(Context.get(brain, Brain.Activity).notes),
    fence: Context.get(brain, Fence.Service),
    opened: Context.get(brain, Harness.Service),
    pulledAgain: (before: number) =>
      SubscriptionRef.changes(pulls).pipe(
        Stream.filter((count) => count > before),
        Stream.runHead,
      ),
    client,
    fetch: (path: string, init?: RequestInit) =>
      Effect.promise(() => web.fetch(new Request(`http://brain${path}`, init))),
    store: Context.get(services, ModelStore.Service),
    opencode,
    driver: OpenCodeDriver.make(opencode, directory),
    transcript,
    continuing: host.continuing,
    sync: Context.get(brain, Sync.Service),
    harness: host.fetch,
    chat,
    chatAs,
    chatFetch,
    credentials: host.credentials,
    start: (input: Partial<Session.StartInput> = {}) =>
      client.brain["brain.start"]({
        payload: {
          sessionId: id,
          harness: "opencode",
          interactive: true,
          ...input,
        },
      }),
    send: (text: string, input: Partial<Omit<Session.SendInput, "sessionId">> = {}) =>
      client.brain["brain.send"]({
        params: { id },
        payload: {
          messageId: Session.MessageID.create(),
          prompt: { text },
          delivery: "steer",
          sender: { userId: "user_1" },
          ...input,
        },
      }),
  }
})

export class Service extends Context.Service<Service, Effect.Success<ReturnType<typeof make>>>()(
  "@ren/brain/test/Brain",
) {}

export const layer = Layer.effect(Service, make())
