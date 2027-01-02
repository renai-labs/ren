import { DurableObject } from "cloudflare:workers"
import { Effect, Layer, ManagedRuntime, Option, Schema } from "effect"
import manifest from "../../package.json"
import { BrainKeys } from "../brain-keys.js"
import { BrainRoutes } from "../brain-routes.js"
import { BrainStorage } from "../brain-storage.js"
import { Brain } from "../brain.js"
import { Chat } from "../chat.js"
import { ChatSettings } from "../chat-settings.js"
import { CodeUpdate } from "../code-update.js"
import { Env } from "../env.js"
import { RenClient } from "../ren-client.js"
import { HotReload } from "../hot-reload.js"
import { Jobs } from "../jobs.js"
import { Reconcile } from "../reconcile.js"
import { Restore } from "../restore.js"
import { Sync } from "../sync.js"
import { DurableObjectHarnessStorage } from "./harness-storage.js"
import { DurableObjectOpenCode } from "./open-code.js"
import { DurableObjectScheduler } from "./scheduler.js"

const base = (storage: DurableObjectStorage, name: string | undefined, env: unknown) => {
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
        generation: 1,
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
        { url: brain.vars.REN_URL, generation: brain.generation, hasOneDisk: true },
      ),
    ),
  )
  return Layer.mergeAll(Brain.activityLayer, sync).pipe(
    Layer.provideMerge(Brain.servicesLayer),
    Layer.provideMerge(DurableObjectScheduler.layer(storage)),
    Layer.provideMerge(Layer.succeed(BrainStorage.Service, storage)),
    Layer.provideMerge(info),
  )
}

export class BrainObject extends DurableObject {
  readonly runtime = ManagedRuntime.make(
    Layer.mergeAll(BrainRoutes.layer, Chat.layer, Layer.effectDiscard(Jobs.start)).pipe(
      Layer.provideMerge(Restore.layer),
      Layer.provideMerge(Reconcile.layer),
      Layer.provideMerge(CodeUpdate.layerNone),
      Layer.provideMerge(HotReload.layer),
      Layer.provideMerge(
        DurableObjectOpenCode.layer(this.ctx.storage).pipe(
          Layer.provide(DurableObjectHarnessStorage.layer(this.ctx.storage)),
        ),
      ),
      Layer.provideMerge(RenClient.connections),
      Layer.provideMerge(Layer.mergeAll(ChatSettings.layer, BrainKeys.layer)),
      Layer.provideMerge(base(this.ctx.storage, this.ctx.id.name, this.env)),
    ),
  )

  override fetch(request: Request) {
    return this.runtime.runPromise(Brain.fetch(request))
  }

  override alarm() {
    return this.runtime.runPromise(DurableObjectScheduler.Alarm.use((alarm) => alarm.fired))
  }
}
