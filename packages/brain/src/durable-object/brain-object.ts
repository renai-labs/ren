import { Brain } from "@ren/schema/brain"
import { DurableObject } from "cloudflare:workers"
import { Effect, Layer, ManagedRuntime, Schema } from "effect"
import manifest from "../../package.json"
import { BrainKeys } from "../brain-keys.js"
import { BrainRoutes } from "../brain-routes.js"
import { BrainStorage } from "../brain-storage.js"
import { Cell } from "../cell.js"
import { Chat } from "../chat.js"
import { ChatSettings } from "../chat-settings.js"
import { CodeUpdate } from "../code-update.js"
import { Env } from "../env.js"
import { HostAccess } from "../host-access.js"
import { HotReload } from "../hot-reload.js"
import { Restore } from "../restore.js"
import { Sync } from "../sync.js"
import { DurableObjectHarnessStorage } from "./harness-storage.js"
import { DurableObjectOpenCode } from "./open-code.js"

const base = (storage: DurableObjectStorage, name: string | undefined, env: unknown) => {
  const info = Layer.effect(
    Cell.Info,
    Effect.gen(function* () {
      if (!name) return yield* Effect.die(new Error("A brain object has no name, so no brain id"))
      return {
        alarm: storage,
        brainId: yield* Schema.decodeUnknownEffect(Brain.ID)(name).pipe(Effect.orDie),
        generation: 1,
        version: manifest.version,
        vars: yield* Schema.decodeUnknownEffect(Env.Vars)(env).pipe(Effect.orDie),
      }
    }),
  )
  const sync = Layer.unwrap(
    Effect.map(Cell.Info, (brain) =>
      Sync.layer(
        Effect.succeed({ read: (read) => read((query, ...bindings) => storage.sql.exec(query, ...bindings)) }),
        brain.vars.REN_URL,
      ),
    ),
  )
  return Layer.mergeAll(Cell.activityLayer, sync).pipe(
    Layer.provideMerge(Cell.hostLayer),
    Layer.provideMerge(Layer.succeed(BrainStorage.Service, storage)),
    Layer.provideMerge(info),
  )
}

export class SessionCell extends DurableObject {
  readonly runtime = ManagedRuntime.make(
    Layer.mergeAll(BrainRoutes.layer, Chat.layer).pipe(
      Layer.provideMerge(Restore.layer),
      Layer.provideMerge(CodeUpdate.layerNone),
      Layer.provideMerge(HotReload.layer),
      Layer.provideMerge(
        DurableObjectOpenCode.layer(this.ctx.storage).pipe(
          Layer.provide(DurableObjectHarnessStorage.layer(this.ctx.storage)),
        ),
      ),
      Layer.provideMerge(HostAccess.connections),
      Layer.provideMerge(Layer.mergeAll(ChatSettings.layer, BrainKeys.layer)),
      Layer.provideMerge(base(this.ctx.storage, this.ctx.id.name, this.env)),
    ),
  )

  override fetch(request: Request) {
    return this.runtime.runPromise(Cell.fetch(request))
  }

  override alarm() {
    return this.runtime.runPromise(
      HotReload.Service.use((hotReload) => hotReload.tick).pipe(Effect.andThen(Cell.alarm())),
    )
  }
}
