export * as BrainHost from "./brain-host.js"

import { Database } from "@ren/db/database"
import type { CallingBrain, PullRequest } from "@ren/brain-api/ren-api"
import type { Brain } from "@ren/schema/brain"
import { eq } from "drizzle-orm"
import { Config, Context, Duration, Effect, Layer, Option, Schema } from "effect"
import { BrainClient } from "./brain-client.js"
import { BrainLifecycle } from "./brain-lifecycle.js"
import type { Hands } from "./hands.js"
import { Setting } from "./setting.js"

export class BrainUnavailable extends Schema.TaggedError<BrainUnavailable>()("BrainUnavailable", {
  cause: Schema.Defect(),
}) {}

export class BrainFailed extends Schema.TaggedError<BrainFailed>()("BrainFailed", { reason: Schema.String }) {}

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Whether Ren manages the brains' machines, so a brain applies its space's settings at its start and wake. A Cloudflare brain has no wake of its own.
  readonly isManaged: boolean
  readonly target: (brainId: Brain.ID) => Effect.Effect<BrainClient.Target, BrainUnavailable | BrainFailed>
  // oxlint-disable-next-line ren/no-comments -- The brain when it runs now. It wakes nothing.
  readonly awake: (brainId: Brain.ID) => Effect.Effect<Option.Option<BrainClient.Target>>
  readonly access: (brainId: Brain.ID) => Effect.Effect<BrainLifecycle.Access>
  readonly ensure: (brainId: Brain.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- What a pull says about the brain's chats. False when Ren retired the calling machine meanwhile, so the report counts for nothing.
  readonly observe: (caller: CallingBrain["Service"], sessions: PullRequest["sessions"]) => Effect.Effect<boolean>
  readonly hand: (brainId: Brain.ID) => Effect.Effect<Option.Option<Hands.Hand>>
  // oxlint-disable-next-line ren/no-comments -- Sends an awake brain's machine its new host list. A Cloudflare brain has none.
  readonly refreshNetwork: (brainId: Brain.ID) => Effect.Effect<void>
  readonly unavailable: (brainId: Brain.ID) => Effect.Effect<void>
  readonly retry: (brainId: Brain.ID) => Effect.Effect<void>
  readonly notify: (brainId: Brain.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Shuts the brain down for its space's shutdown. Returns what it could not confirm.
  readonly stop: (brainId: Brain.ID) => Effect.Effect<ReadonlyArray<string>>
  readonly onInterrupted: (
    listener: (interrupted: BrainLifecycle.Interrupted) => Effect.Effect<void>,
  ) => Effect.Effect<void>
}

// oxlint-disable-next-line ren/no-comments -- A push never waits more than 2 s for a brain, and a failure is ignored: the brain's next timed pull brings the change.
const notifyWithin = Duration.seconds(2)

const pushTo = (
  client: BrainClient.Interface,
  brainId: Brain.ID,
  target: Effect.Effect<Option.Option<BrainClient.Target>>,
) =>
  target.pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.void,
        onSome: (found) => client.brain(found).pipe(Effect.flatMap((brain) => brain.brain["brain.pull"]())),
      }),
    ),
    Effect.timeout(notifyWithin),
    Effect.catchCause((cause) =>
      Effect.logWarning(`A push to brain ${brainId} failed; it gets the change at its next timed pull`, cause),
    ),
    Effect.asVoid,
  )

export class Service extends Context.Service<Service, Interface>()("@ren/core/BrainHost") {}

export const layerCloudflare = Layer.effect(
  Service,
  Effect.gen(function* () {
    const url = (yield* Setting.renamed({ name: "BRAIN_OBJECT_URL", old: "CELL_URL" }, Config.URL)).origin
    const database = yield* Database.Service
    const client = yield* BrainClient.Service
    const target = Effect.fnUntraced(function* (brainId: Brain.ID) {
      const row = (yield* database.db
        .select({
          organizationId: Database.Schema.brain.organization_id,
          generation: Database.Schema.machine.generation,
          keyIds: Database.Schema.brain.key_ids,
        })
        .from(Database.Schema.brain)
        .innerJoin(Database.Schema.machine, eq(Database.Schema.machine.id, Database.Schema.brain.machine_id))
        .where(eq(Database.Schema.brain.id, brainId))
        .pipe(Effect.orDie)).at(0)
      if (!row) return yield* Effect.die(new Error(`Brain ${brainId} does not exist`))
      // oxlint-disable-next-line ren/no-comments -- A Cloudflare brain has no egress in front of it: it always holds its own keys.
      return {
        brainId,
        generation: row.generation,
        organizationId: row.organizationId,
        url,
        keyIds: row.keyIds,
        egress: false,
      }
    })
    return Service.of({
      isManaged: false,
      target,
      awake: (brainId) => Effect.map(target(brainId), Option.some),
      access: (brainId) => Effect.map(target(brainId), (found) => ({ _tag: "Ready", target: found }) as const),
      ensure: () => Effect.void,
      observe: () => Effect.succeed(true),
      hand: () => Effect.succeedNone,
      refreshNetwork: () => Effect.void,
      unavailable: () => Effect.void,
      retry: () => Effect.void,
      notify: (brainId) => pushTo(client, brainId, Effect.map(target(brainId), Option.some)),
      // oxlint-disable-next-line ren/no-comments -- A Cloudflare brain has no machine of its own that Ren can stop or destroy.
      stop: (brainId) => Effect.succeed([`Brain ${brainId} runs on Cloudflare, which Ren cannot shut down`]),
      onInterrupted: () => Effect.void,
    })
  }),
)

export const layerManaged = Layer.effect(
  Service,
  Effect.gen(function* () {
    const lifecycle = yield* BrainLifecycle.Service
    const client = yield* BrainClient.Service
    return Service.of({
      isManaged: true,
      target: (brainId) =>
        lifecycle.ready(brainId).pipe(
          Effect.catchTags({
            "MachineLifecycle.Unavailable": (error) => Effect.fail(new BrainFailed({ reason: error.message })),
            "MachineLifecycle.Starting": (cause) => Effect.fail(new BrainUnavailable({ cause })),
          }),
        ),
      awake: lifecycle.awake,
      access: lifecycle.access,
      ensure: lifecycle.ensure,
      observe: lifecycle.observe,
      hand: lifecycle.hand,
      refreshNetwork: lifecycle.refreshNetwork,
      unavailable: lifecycle.check,
      retry: lifecycle.retry,
      notify: (brainId) => pushTo(client, brainId, lifecycle.awake(brainId)),
      stop: (brainId) => lifecycle.stop(brainId, "shutdown"),
      onInterrupted: lifecycle.onInterrupted,
    })
  }),
)
