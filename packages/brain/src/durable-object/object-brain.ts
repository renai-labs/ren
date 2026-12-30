export * as ObjectBrain from "./object-brain.js"

import { ObjectApi } from "@ren/brain-api/brain-api"
import { Effect, Layer, ManagedRuntime, Option, Schema } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import manifest from "../../package.json"
import { BrainKeys } from "../brain-keys.js"
import { BrainRoutes } from "../brain-routes.js"
import { BrainStorage } from "../brain-storage.js"
import { Brain } from "../brain.js"
import { Chat } from "../chat.js"
import { ChatSettings } from "../chat-settings.js"
import { CodeUpdate } from "../code-update.js"
import { EgressFetch } from "../egress-fetch.js"
import { Entry } from "../entry.js"
import { Env } from "../env.js"
import { RenClient } from "../ren-client.js"
import { HotReload } from "../hot-reload.js"
import { Jobs } from "../jobs.js"
import { Reconcile } from "../reconcile.js"
import { Restore } from "../restore.js"
import { Sync } from "../sync.js"
import { Caller } from "./caller.js"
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

const runtimeOf = (storage: DurableObjectStorage, generation: number, name: string | undefined, env: unknown) =>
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
      Layer.provideMerge(RenClient.connections),
      Layer.provideMerge(Layer.mergeAll(ChatSettings.layer, BrainKeys.layer)),
      Layer.provideMerge(base(storage, generation, name, env)),
    ),
  )

const erasePath = ObjectApi.groups.object.endpoints["object.erase"].path

export const make = async (context: DurableObjectState, env: unknown) => {
  const own = await Generations.make(context)
  const runtime = runtimeOf(own.storage, own.generation, context.id.name, env)
  const object = HttpRouter.toWebHandler(
    HttpApiBuilder.layer(ObjectApi).pipe(
      Layer.provide(
        HttpApiBuilder.group(ObjectApi, "object", (group) =>
          Effect.succeed(
            group.handle("object.erase", (request) => Effect.promise(() => own.raise(request.payload.nextGeneration))),
          ),
        ),
      ),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  )
  return {
    runtime,
    alarm: () => runtime.runPromise(DurableObjectScheduler.Alarm.use((alarm) => alarm.fired)),
    fetch: async (request: Request) => {
      const caller = Caller.read(request)
      if (caller.isRen && new URL(request.url).pathname === erasePath) return object.handler(request)
      if (caller.isRen) await own.raise(caller.generation)
      return caller.generation === own.generation
        ? runtime.runPromise(Brain.fetch(request))
        : Entry.forbidden("The token is for another generation of this brain")
    },
  }
}
