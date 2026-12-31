export * as ObjectBrain from "./object-brain.js"

import { ObjectApi } from "@ren/brain-api/brain-api"
import { Context, Effect, Layer, ManagedRuntime, Option, Schema } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import manifest from "../../package.json"
import { BrainKeys } from "../brain-keys.js"
import { BrainRoutes } from "../brain-routes.js"
import { BrainStorage } from "../brain-storage.js"
import { Brain } from "../brain.js"
import { Chat } from "../chat.js"
import { ChatSettings } from "../chat-settings.js"
import { ClaudeState } from "../claude-state.js"
import { CodeUpdate } from "../code-update.js"
import { EgressFetch } from "../egress-fetch.js"
import { Entry } from "../entry.js"
import { Env } from "../env.js"
import { RenClient } from "../ren-client.js"
import { HotReload } from "../hot-reload.js"
import { Jobs } from "../jobs.js"
import { pageScript } from "@ren/annotations/page-script"
import { ObjectSocket } from "./object-socket.js"
import { PreviewAddress } from "../preview-address.js"
import { PreviewDoor } from "../preview-door.js"
import { Previews } from "../previews.js"
import { Reconcile } from "../reconcile.js"
import { Restore } from "../restore.js"
import { Sync } from "../sync.js"
import { Caller } from "./caller.js"
import { ClaudeContainer } from "../harness/opencode/claude-container.js"
import { ClaudeRequests } from "./claude-requests.js"
import { Generations } from "./generations.js"
import { DurableObjectHarnessStorage } from "./harness-storage.js"
import { DurableObjectOpenCode } from "./open-code.js"
import { DurableObjectScheduler } from "./scheduler.js"

const base = (storage: DurableObjectStorage, generation: number, name: string | undefined, env: unknown) => {
  const info = Layer.effect(
    Brain.Info,
    Effect.gen(function* () {
      if (!name) return yield* Effect.die(new Error("A brain object has no name, so no brain id"))
      return {
        nextAlarm: Effect.map(
          Effect.promise(() => storage.getAlarm()),
          Option.fromNullishOr,
        ),
        brainId: yield* Schema.decodeUnknownEffect(Brain.ID)(name).pipe(Effect.orDie),
        generation,
        version: manifest.version,
        vars: yield* Schema.decodeUnknownEffect(Env.Vars)(env).pipe(Effect.orDie),
      }
    }),
  )
  const sync = Layer.unwrap(
    Effect.map(Brain.Info, (brain) =>
      Sync.layer(
        Effect.succeed({
          read: (read) => read((query, ...bindings) => storage.sql.exec(query, ...bindings)),
          write: (write) =>
            storage.transactionSync(() => write((query, ...bindings) => storage.sql.exec(query, ...bindings))),
        }),
        // oxlint-disable-next-line ren/no-comments -- A new generation starts with an empty storage, so one generation never gets a second disk.
        { url: brain.vars.REN_URL, generation: brain.generation, hasOneDisk: true },
      ),
    ),
  )
  return Layer.mergeAll(Brain.activityLayer, sync).pipe(
    Layer.provideMerge(Brain.servicesLayer),
    Layer.provideMerge(EgressFetch.layer),
    Layer.provideMerge(DurableObjectScheduler.layer(storage)),
    Layer.provideMerge(Layer.succeed(BrainStorage.Service, storage)),
    Layer.provideMerge(info),
  )
}

// oxlint-disable-next-line ren/no-comments -- Empty for a worker that was deployed without containers.
const claudeOf = (context: DurableObjectState, generation: number) => {
  const brain = context.id.name
  if (!context.container || !brain) return Layer.empty
  return Layer.effectContext(
    ClaudeContainer.make({
      container: context.container,
      generation,
      models: context.exports.ClaudeModel({ props: { brain, generation } }),
    }).pipe(
      Effect.map((claude) =>
        Context.make(ClaudeContainer.Service, claude).pipe(Context.add(ClaudeState.Service, claude)),
      ),
    ),
  )
}

const runtimeOf = (context: DurableObjectState, storage: DurableObjectStorage, generation: number, env: unknown) =>
  ManagedRuntime.make(
    Layer.mergeAll(BrainRoutes.layer, Chat.layer, Layer.effectDiscard(Jobs.start)).pipe(
      Layer.provideMerge(Restore.layer),
      Layer.provideMerge(Reconcile.layer),
      Layer.provideMerge(CodeUpdate.layerNone),
      Layer.provideMerge(HotReload.layer),
      Layer.provideMerge(
        Layer.unwrap(
          Effect.map(EgressFetch.Service, (egress) => DurableObjectOpenCode.layer(storage, egress.fetch)),
        ).pipe(Layer.provide(DurableObjectHarnessStorage.layer(storage))),
      ),
      Layer.provideMerge(claudeOf(context, generation)),
      Layer.provideMerge(Previews.layer),
      Layer.provideMerge(RenClient.connections),
      Layer.provideMerge(Layer.mergeAll(ChatSettings.layer, BrainKeys.layer)),
      Layer.provideMerge(base(storage, generation, context.id.name, env)),
    ),
  )

const erasePath = ObjectApi.groups.object.endpoints["object.erase"].path

export const make = async (context: DurableObjectState, env: unknown) => {
  const own = await Generations.make(context)
  const runtime = runtimeOf(context, own.storage, own.generation, env)
  // oxlint-disable-next-line ren/no-comments -- The container outlives a reset of the object, so a retired generation ends its own. If that fails, the next generation does it before it uses the container, and an erase stays unconfirmed until it is gone.
  const raise = async (next: number) => {
    if (next > own.generation && context.container) await ClaudeContainer.destroy(context.container)
    return own.raise(next)
  }
  // oxlint-disable-next-line ren/no-comments -- A raise never returns: the front door sends the erase again, and the new object looks for the container.
  const erase = async (next: number) => {
    await raise(next)
    if (context.container) await ClaudeContainer.end(context.container, next)
  }
  const object = HttpRouter.toWebHandler(
    HttpApiBuilder.layer(ObjectApi).pipe(
      Layer.provide(
        HttpApiBuilder.group(ObjectApi, "object", (group) =>
          Effect.succeed(
            group.handle("object.erase", (request) => Effect.promise(() => erase(request.payload.nextGeneration))),
          ),
        ),
      ),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  )
  // oxlint-disable-next-line ren/no-comments -- The address names the app. The front door found this object by the same address.
  const preview = async (request: Request) => {
    // oxlint-disable-next-line ren/no-comments -- Anyone can ask for any address. An object without previews answers without the work to start its brain.
    if (!(await own.storage.get(Previews.storageKey))) return new Response(null, { status: 404 })
    const response = await runtime.runPromise(
      Effect.gen(function* () {
        const { vars, brainId } = yield* Brain.Info
        const target = PreviewAddress.targetOf(vars.REN_PREVIEW_URL, new URL(request.url))
        if (Option.isNone(target) || target.value.brain !== brainId) return new Response(null, { status: 404 })
        return yield* PreviewDoor.fetch(request, target.value, {
          accept: ObjectSocket.accept,
          script: pageScript,
        })
      }),
    )
    return response ?? new Response(null, { status: 500 })
  }
  return {
    runtime,
    modelRequest: (request: Request, generation: number) =>
      generation === own.generation
        ? runtime.runPromise(ClaudeRequests.forward(request))
        : Promise.resolve(Entry.forbidden("The container is of another generation of this brain")),
    alarm: () => runtime.runPromise(DurableObjectScheduler.Alarm.use((alarm) => alarm.fired)),
    fetch: async (request: Request) => {
      if (Caller.isPreview(request)) return preview(request)
      const caller = Caller.read(request)
      if (caller.isRen && new URL(request.url).pathname === erasePath) return object.handler(request)
      if (caller.isRen) await raise(caller.generation)
      return caller.generation === own.generation
        ? runtime.runPromise(Brain.fetch(request))
        : Entry.forbidden("The token is for another generation of this brain")
    },
  }
}
