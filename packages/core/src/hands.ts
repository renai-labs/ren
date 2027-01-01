export * as Hands from "./hands.js"

import { Machines } from "./machines.js"
import { Observability } from "@ren/schema/observability"
import { ExecutorVariables } from "@ren/hand-api/executor-variables"
import { HandToken } from "@ren/hand-api/hand-token"
import { GenerationRetiredError } from "@ren/brain-api/errors"
import { type CallingBrain, Feature } from "@ren/brain-api/ren-api"
import { HandClient } from "@ren/hand-api/hand-client"
import { HandApi } from "@ren/hand-api/hand-api"
import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Hand } from "@ren/schema/hand"
import { SessionHand } from "@ren/schema/session-hand"
import type { Session } from "@ren/schema/session"
import { Bundle } from "@ren/schema/bundle"
import { Machine } from "@ren/schema/machine"
import type { Space } from "@ren/schema/space"
import {
  and,
  asc,
  count,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notExists,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import {
  Clock,
  Config,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Result,
  Schedule,
  Schema,
  Struct,
} from "effect"
import { HttpClient } from "effect/http"
import { WorkflowEngine } from "effect/workflow"
import { Bundles } from "./bundles.js"
import { Deployment } from "./deployment.js"
import { DurableRunner } from "./durable-runner.js"
import { MachineNetwork } from "./machine-network.js"
import { MachineRows } from "./machine-rows.js"
import { MachineLifecycle } from "./machine-lifecycle.js"
import { MachineEgress } from "./machine-egress.js"
import { MachineProvider } from "./machine-provider.js"
import { Setting } from "./setting.js"
import { Signer } from "./signer.js"

interface Subject {
  readonly sessionId: Session.ID
  readonly organizationId: Auth.OrganizationID
}

type Caller = Subject & CallingBrain["Service"]

export interface Placement {
  readonly organizationId: Auth.OrganizationID
  readonly spaceId: Space.ID
}

export interface Hand {
  readonly brainId: Brain.ID
  readonly generation: number
  readonly hasOldId: boolean
  readonly url: string
  readonly readySince: Date
  readonly workspace: Hand.Directory
  readonly egress: boolean
  readonly canMount: boolean
}

// oxlint-disable-next-line ren/no-comments -- Where the chats of a brain run their tools, from the hand it applied: its own machine (none while it has no machine), a remote hand, or none.
export type Applied =
  | { readonly _tag: "Own"; readonly hand: Option.Option<Hand> }
  | { readonly _tag: "Remote" }
  | { readonly _tag: "None" }

export interface Capability {
  readonly canMount: boolean
  readonly egress: boolean
}

export interface ChatHand {
  readonly placement: Space.AppliedHand["placement"] | "device"
  readonly name: string
  readonly canGetKeys: boolean
  readonly machineId: Machine.ID | null
  readonly generation: number | null
  readonly folder: Hand.Directory | null
  readonly status: string
  readonly changedAt: Date
  readonly capability: Option.Option<Capability>
}

interface Bound {
  readonly directory: Hand.Directory
  readonly handId: SessionHand.ID
  readonly isNew: boolean
}

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Binds a new chat to the template version of the hand its brain applied.
  readonly bind: (
    placement: Subject & Placement,
    version: Machine.OldVersion,
  ) => Effect.Effect<Bound, NotFound | Changed | MachineRows.Contended>
  // oxlint-disable-next-line ren/no-comments -- Where the tools of each chat run now. A chat with a hand of its own uses it; the others use the hand that their brain applied.
  readonly ofChats: (
    organizationId: Auth.OrganizationID,
    sessionIds: ReadonlyArray<Session.ID>,
    applied: Applied,
  ) => Effect.Effect<ReadonlyMap<Session.ID, ChatHand>>
  // oxlint-disable-next-line ren/no-comments -- Undoes one bind. The chat keeps a hand that it got since then.
  readonly unbind: (subject: Subject, handId: SessionHand.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- In the transaction that applies a brain's hand: binds each of its top chats to the hand's template version, or unbinds them for the brain's own machine or none. A chat whose version changes gets a machine of the new version at its next access.
  readonly apply: (
    transaction: Database.Transaction,
    brainId: Brain.ID,
    hand: Space.AppliedHand,
  ) => Effect.Effect<void, EffectDrizzleQueryError>
  // oxlint-disable-next-line ren/no-comments -- The folder where a remote hand of the provider keeps its chats' folders.
  readonly workspaceOf: (provider: MachineProvider.ID) => Option.Option<string>
  // oxlint-disable-next-line ren/no-comments -- `unreachable` when the brain could not reach the session's hand at its last URL; Ren checks that machine first. `features` is what the code that asks now understands, not what an earlier code of the brain said.
  readonly access: (
    subject: Caller,
    applied: Applied,
    options?: { readonly unreachable?: boolean; readonly features?: ReadonlyArray<string> },
  ) => Effect.Effect<Hand.Access, NotFound | Unavailable | Offline | Starting | GenerationRetiredError>
  // oxlint-disable-next-line ren/no-comments -- Renew only held reservations. An expired one is taken again only at the chat's next access, when the machine has room.
  readonly renew: (sessionIds: ReadonlyArray<Session.ID>) => Effect.Effect<void, MachineRows.Contended>
  // oxlint-disable-next-line ren/no-comments -- The name and the state of a chat's hand, from Ren's rows only: it starts and wakes nothing.
  readonly describe: (
    sessionId: Session.ID,
    machineTemplateId: MachineTemplate.ID,
  ) => Effect.Effect<Pick<SessionHand.Info, "name" | "state">>
  readonly ownStatus: (brainId: Brain.ID) => Effect.Effect<SessionHand.Status>
  readonly retry: (sessionId: Session.ID) => Effect.Effect<void>
  readonly keepAwake: (sessionIds: ReadonlyArray<Session.ID>, lastProgressAt: Date) => Effect.Effect<void>
  readonly refreshNetworks: (spaceId: Space.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- The hosts the machines of a remote hand's template answer on. A brain with a host list must reach them.
  readonly handHosts: (machineTemplateId: MachineTemplate.ID) => Effect.Effect<ReadonlyArray<string>>
  // oxlint-disable-next-line ren/no-comments -- Daily: destroys each hand machine that no chat has a reservation on and that runs no work, with its files. Then destroys the hand machines that no row knows at their generation: a row that is gone or replaced, or a create that half worked.
  readonly cleanup: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- A shutdown of the space: destroys each of its hand machines with their files. Its chats keep their bindings and get new machines at their next access. Returns what it could not destroy.
  readonly shutdown: (spaceId: Space.ID) => Effect.Effect<ReadonlyArray<string>>
  readonly executorVariables: (
    machineId: Machine.ID,
    generation: number,
  ) => Effect.Effect<Readonly<Record<string, string>>>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Hands") {}

export class NotFound extends Schema.TaggedError<NotFound>()("Hands.NotFound", {
  message: Schema.String,
  reason: Schema.Literals(["noHand", "typeRemoved", "deviceRemoved", "spaceRemoved"]),
  deviceName: Schema.optionalKey(Schema.String),
}) {}

export class Offline extends Schema.TaggedError<Offline>()("Hands.Offline", {
  message: Schema.String,
  deviceName: Schema.String,
  since: Schema.DateTimeUtc,
}) {}

export class Changed extends Schema.TaggedError<Changed>()("Hands.Changed", { message: Schema.String }) {}

export class Unavailable extends Schema.TaggedError<Unavailable>()("Hands.Unavailable", {
  message: Schema.String,
  reason: Schema.Literals(["failed", "capacity"]),
  retryAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}

export class Starting extends Schema.TaggedError<Starting>()("Hands.Starting", {
  message: Schema.String,
  since: Schema.DateTimeUtc,
}) {}

// oxlint-disable-next-line ren/no-comments -- An access waits this long for a hand's machine, under the 10 s for which Ren's server keeps a quiet connection (server main.ts, idleTimeout). A hand that takes longer answers Starting, and the brain asks again.
export const startingAfter = Duration.seconds(5)

const sweepEvery = Duration.seconds(30)

const refusedWithin = Duration.seconds(3)

// oxlint-disable-next-line ren/no-comments -- How long a chat keeps its reservation on a hand machine after its last turn or file request.
export const reservation = Duration.days(14)

type Observed = Pick<
  typeof Database.Schema.machine.$inferSelect,
  "phase" | "phase_since" | "last_active_at" | "keep_alive_until" | "failures" | "retry_at"
>

const isAwakeAt = (row: Observed, at: Date) => (row.keep_alive_until?.getTime() ?? 0) > at.getTime()

const failedStatus = (row: Observed): SessionHand.Status => ({
  status: "failed",
  reason: row.failures > 1 ? `it failed ${row.failures} times in a row` : "it failed",
  retryAt: row.retry_at && DateTime.makeUnsafe(row.retry_at),
})

const statusOf = (row: Observed | undefined, at: Date): SessionHand.Status => {
  if (!row || row.phase === "stopped") return { status: "asleep" }
  if (row.phase === "ready") return { status: isAwakeAt(row, at) ? "ready" : "asleep" }
  if (row.phase === "failed") return failedStatus(row)
  const since = DateTime.makeUnsafe(row.phase_since)
  if (row.phase === "offline") return { status: "offline", since, isWaiting: false }
  if (row.phase === "capacity" && row.retry_at)
    return { status: "capacity", retryAt: DateTime.makeUnsafe(row.retry_at) }
  return MachineLifecycle.isUnstarted(row) ? { status: "asleep" } : { status: "starting", since }
}

// oxlint-disable-next-line ren/no-comments -- The payload is stored, and a server of another version can run it, so its field keeps its name.
const HandRun = DurableRunner.make("HandRun", {
  payload: { environmentId: Hand.ID, epoch: Schema.Int },
  idempotencyKey: (payload) => `hand:${payload.environmentId}:${payload.epoch}`,
})

const templates = Database.Schema.machine_template
const devices = Database.Schema.device
const allowed = Database.Schema.device_space
const table = Database.Schema.machine

const sessions = Database.Schema.session_hand
const chats = Database.Schema.agent_session

const isHand = eq(table.kind, "hand")

// oxlint-disable-next-line ren/no-comments -- The provider of the machine row of a person's own computer.
const deviceProvider = "device"

const current = sql`${sessions.state} = 'current'`
const currentHand = { target: sessions.session_id, where: current }

// oxlint-disable-next-line ren/no-comments -- The run's payload keeps the old form of the id, because a server from before the machine table can run it too.
const runOf = (machineId: Machine.ID, epoch: number) => ({ environmentId: HandToken.oldId(machineId), epoch })

const isAvailable = (organizationId: Auth.OrganizationID) =>
  and(eq(templates.organization_id, organizationId), isNull(templates.archived_at))

// oxlint-disable-next-line ren/no-comments -- Where Ren reaches a remote hand's machine; its generation tells the brain when the files are new.
interface Target {
  readonly machineId: Machine.ID
  readonly hasOldId: boolean
  readonly url: string
  readonly generation: number
  readonly egress: boolean
}

const handDirectory = (hand: Hand, sessionId: Session.ID) => `${hand.workspace}/${sessionId}`

const abilitiesOf = (canMount: boolean): Machine.Abilities => [
  Machine.Ability.shell,
  Machine.Ability.files,
  Machine.Ability.setup,
  ...(canMount ? [Machine.Ability.drivesMount] : []),
]

const handWithoutRow = (
  applied: Applied,
  chat: { readonly sessionId: Session.ID; readonly createdAt: Date },
): ChatHand => {
  const none = {
    canGetKeys: true,
    machineId: null,
    generation: null,
    folder: null,
    changedAt: chat.createdAt,
    capability: Option.none(),
  }
  if (applied._tag === "None") return { ...none, placement: "none", name: "No device", status: "ready" }
  if (applied._tag === "Remote") return { ...none, placement: "remote", name: "Removed device", status: "removed" }
  return Option.match(applied.hand, {
    onNone: (): ChatHand => ({ ...none, placement: "colocated", name: "Space device", status: "starting" }),
    onSome: (hand) => ({
      placement: "colocated",
      name: "Space device",
      canGetKeys: true,
      machineId: Machine.ofBrain(hand.brainId),
      generation: hand.generation,
      folder: handDirectory(hand, chat.sessionId),
      status: "ready",
      changedAt: hand.readySince,
      capability: Option.some({ canMount: hand.canMount, egress: hand.egress }),
    }),
  })
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.all({
      lifetime: Setting.renamed(
        { name: "HAND_TOKEN_LIFETIME", old: "ENVIRONMENT_TOKEN_LIFETIME" },
        Config.Duration,
      ).pipe(Config.withDefault(Duration.minutes(15))),
    })
    const longest = Duration.seconds(HandToken.lifetimeSeconds.hand)
    if (Duration.isGreaterThan(config.lifetime, longest))
      yield* Effect.logWarning(
        `HAND_TOKEN_LIFETIME is ${Duration.format(config.lifetime)}; Ren signs hand tokens for ${Duration.format(longest)}, because a hand refuses a retired brain only for that long`,
      )
    const lifetime = Duration.min(config.lifetime, longest)
    const database = yield* Database.Service
    const scope = yield* Effect.scope
    const isSessionOf = (subject: Subject) =>
      and(
        eq(sessions.session_id, subject.sessionId),
        current,
        exists(
          database.db
            .select({ id: chats.id })
            .from(chats)
            .where(and(eq(chats.id, sessions.session_id), eq(chats.organization_id, subject.organizationId))),
        ),
      )
    const registry = yield* Machines.Registry
    // oxlint-disable-next-line ren/no-comments -- A remote hand goes through the egress as a brain does, with its own proxy login, so its processes get placeholders that work.
    const machineEgress = yield* MachineEgress.Service
    const isBehindEgress = (provider: MachineProvider.Provider) => machineEgress.enabled && provider.egress.length > 0
    const machineVariables = yield* Deployment.machineVariables
    const handOf = (provider: string | null) => Machines.hand(registry, provider)
    // oxlint-disable-next-line ren/no-comments -- A chat's folder on a remote hand is fixed when the chat starts, from the provider's root.
    const directoryOf = (provider: Machines.HandProvider, sessionId: Session.ID) => `${provider.hand.root}/${sessionId}`
    const signer = yield* Signer.Service
    const signingKeys = signer.publicKeys("hand").pipe(
      Effect.map((publicKeys) => ({ publicKeys })),
      Effect.orDie,
    )
    const retired = new GenerationRetiredError({ message: "The calling brain generation has retired." })
    // oxlint-disable-next-line ren/no-comments -- Assignment and wake can outlast the calling brain, and the chat can get another hand meanwhile. Lock the brain's generation before reading the database clock and hold it through signing.
    const signToken = <E = never>(
      caller: Caller,
      machine: Machine.ID,
      target: Pick<Target, "hasOldId" | "generation">,
      check: (transaction: Database.Transaction) => Effect.Effect<void, E> = () => Effect.void,
    ) =>
      database.transaction((transaction) =>
        Effect.gen(function* () {
          const brain = Database.Schema.brain
          const currentBrain = yield* transaction
            .select({
              // oxlint-disable-next-line ren/no-comments -- The hands of a brain refuse its tokens up to the second in which its last generation retired.
              refusedUntil: sql<number | null>`ceil(extract(epoch from ${table.retired_at}))`.mapWith(Number),
            })
            .from(brain)
            .innerJoin(table, eq(table.id, brain.machine_id))
            .where(
              and(
                eq(brain.id, caller.brainId),
                eq(brain.organization_id, caller.organizationId),
                eq(brain.space_id, caller.spaceId),
                eq(table.generation, caller.generation),
              ),
            )
            .for("share")
          const calling = currentBrain.at(0)
          if (!calling) return yield* retired
          const chat = (yield* transaction
            .select({ now: sql<number>`extract(epoch from clock_timestamp()) * 1000`.mapWith(Number) })
            .from(chats)
            .where(and(eq(chats.id, caller.sessionId), eq(chats.brain_id, caller.brainId)))
            .for("key share")).at(0)
          if (!chat) return yield* new NotFound({ reason: "noHand", message: "The chat is no longer on this brain." })
          if (machine !== Machine.ofBrain(caller.brainId)) {
            const isAssigned = (yield* transaction
              .select({ id: table.id })
              .from(sessions)
              .innerJoin(table, eq(table.id, sessions.machine_id))
              .where(
                and(
                  eq(sessions.session_id, caller.sessionId),
                  current,
                  eq(table.id, machine),
                  eq(table.generation, target.generation),
                ),
              )).length
            if (!isAssigned)
              return yield* new Starting({
                message: "The device of this chat changed.",
                since: DateTime.makeUnsafe(chat.now),
              })
          }
          yield* check(transaction)
          const iat = Math.max(Math.floor(chat.now / 1000), (calling.refusedUntil ?? 0) + 1)
          const exp = Math.floor((chat.now + Duration.toMillis(lifetime)) / 1000)
          const claims = {
            machine,
            generation: target.generation,
            brain: caller.brainId,
            brainGeneration: caller.generation,
            iat,
            exp,
          }
          const token = yield* signer
            .sign("hand", target.hasOldId ? HandToken.oldPayload(claims) : HandToken.payload(claims))
            .pipe(Effect.orDie)
          return { token: Redacted.make(token), expiresAt: DateTime.makeUnsafe(exp * 1000) }
        }),
      )

    const checkAvailable = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      placement: Subject & Placement,
      machineTemplateId: MachineTemplate.ID,
    ) {
      const rows = yield* transaction
        .select({ provider: templates.provider })
        .from(templates)
        .where(and(eq(templates.id, machineTemplateId), isAvailable(placement.organizationId)))
        // oxlint-disable-next-line ren/no-comments -- Cleanup takes the template first and can be waiting to clear this chat's machine.
        .for("share", { noWait: true })
      const provider = handOf(rows.at(0)?.provider ?? null)
      if (Option.isNone(provider))
        return yield* new NotFound({
          reason: "typeRemoved",
          message: `Environment template ${machineTemplateId} is not available to this session’s space`,
        })
      return provider.value
    })

    const assign = Effect.fn("Hands.assign")(function* (subject: Caller) {
      yield* Effect.annotateCurrentSpan({
        "ren.session.id": subject.sessionId,
        "ren.organization.id": subject.organizationId,
      })
      const at = new Date(yield* Clock.currentTimeMillis)
      return yield* MachineRows.transaction(database, (transaction) =>
        Effect.gen(function* () {
          yield* MachineRows.lockHands(transaction, [subject.sessionId], { noWait: false })
          const sessionRows = yield* transaction
            .select({
              spaceId: chats.space_id,
              machineTemplateId: sessions.template_id,
              machineId: sessions.machine_id,
              reservedUntil: sessions.reserved_until,
            })
            .from(sessions)
            .innerJoin(chats, eq(chats.id, sessions.session_id))
            .where(
              and(
                eq(sessions.session_id, subject.sessionId),
                eq(chats.brain_id, subject.brainId),
                current,
                eq(chats.organization_id, subject.organizationId),
              ),
            )
            .for("update", { of: sessions })
          const session = sessionRows.at(0)
          if (!session?.machineTemplateId)
            return yield* new NotFound({ reason: "noHand", message: `Session ${subject.sessionId} has no environment` })
          // oxlint-disable-next-line ren/no-comments -- The template lock orders every assign and cleanup of its machines, on every Ren: two chats never take the last reservation at once.
          const templateRows = yield* transaction
            .select()
            .from(templates)
            .where(and(eq(templates.id, session.machineTemplateId), isAvailable(subject.organizationId)))
            .for("update", { of: templates })
          const template = templateRows.at(0)
          if (!template)
            return yield* new NotFound({
              reason: "typeRemoved",
              message: `The environment template of session ${subject.sessionId} is archived`,
            })
          const provider = handOf(template.provider)
          if (Option.isNone(provider))
            return yield* new NotFound({
              reason: "typeRemoved",
              message: `Session ${subject.sessionId} has no environment template this Ren can run`,
            })
          // oxlint-disable-next-line ren/no-comments -- The machines of the chat's template in its space, oldest first, with the reservations that other chats hold on each now.
          const held = alias(sessions, "held")
          const machines = yield* transaction
            .select({ id: table.id, held: count(held.session_id) })
            .from(table)
            .leftJoin(
              held,
              and(eq(held.machine_id, table.id), gt(held.reserved_until, at), ne(held.session_id, subject.sessionId)),
            )
            .where(and(isHand, eq(table.template_id, template.id), eq(table.space_id, session.spaceId)))
            .groupBy(table.id, table.created_at)
            .orderBy(asc(table.created_at))
          const hasRoom = (machine: { readonly held: number }) => machine.held < template.sessions_per_machine
          const assigned = machines.find((machine) => machine.id === session.machineId)
          // oxlint-disable-next-line ren/no-comments -- A chat keeps its machine while it holds its reservation there, also when the template now allows fewer chats per machine; with an expired reservation, only while the machine has room.
          const isKept = assigned && ((session.reservedUntil && session.reservedUntil > at) || hasRoom(assigned))
          const machineId = isKept
            ? assigned.id
            : (machines.find(hasRoom)?.id ??
              (yield* Effect.gen(function* () {
                const id = Machine.ID.create()
                yield* transaction.insert(table).values({
                  id,
                  kind: "hand",
                  provider: template.provider,
                  organization_id: template.organization_id,
                  space_id: session.spaceId,
                  template_id: template.id,
                  target: {
                    machineTemplateId: template.id,
                    image: template.image,
                    config: template.image_config ?? template.config,
                    system: template.image_system,
                  },
                })
                return id
              })))
          yield* transaction
            .update(sessions)
            .set({
              machine_id: machineId,
              target: sql`(select ${table.target} from ${table} where ${table.id} = ${machineId})`,
              reserved_until: MachineLifecycle.later(at, reservation),
            })
            .where(and(eq(sessions.session_id, subject.sessionId), current))
          return { machineId, provider: provider.value }
        }),
      )
    }, Observability.Trace.handAssign)

    const http = yield* HttpClient.HttpClient
    const code = yield* Bundles.Service
    const network = yield* MachineNetwork.Service
    const renUrl = yield* Deployment.renUrl

    type Row = Omit<typeof table.$inferSelect, "space_id" | "template_id"> & {
      readonly space_id: Space.ID
      readonly template_id: MachineTemplate.ID
    }

    const currentBundles = (format: "current" | "legacy") =>
      Effect.map(
        code[format],
        Option.map((bundles) => bundles.filter((bundle) => Bundle.needs.hand.includes(bundle.kind))),
      )
    const bundlesOf = (row: Row, format: "current" | "legacy") =>
      Effect.flatMap(providerOf(row), (provider) => (provider.hasOwnCode ? Effect.succeedNone : currentBundles(format)))
    const versionsOf = (bundles: ReadonlyArray<Bundle.Info>) => {
      const versions = Bundle.versionsOf(bundles)
      return {
        ...(versions.starter && { starter: versions.starter }),
        dependencies: versions.dependencies,
        executor: versions.executor,
      }
    }

    const rowOf = Effect.fnUntraced(function* (found: typeof table.$inferSelect) {
      if (!found.space_id) return yield* Effect.die(new Error(`Hand ${found.id} has no space`))
      if (!found.template_id) return yield* Effect.die(new Error(`Hand ${found.id} has no template`))
      return {
        ...found,
        space_id: found.space_id,
        template_id: found.template_id,
        image_template: MachineRows.madeFrom(found),
      } satisfies Row
    })

    const find = (machineId: Machine.ID) =>
      database.db
        .select()
        .from(table)
        .where(and(eq(table.id, machineId), isHand))
        .pipe(
          Effect.orDie,
          Effect.flatMap((rows) => {
            const found = rows.at(0)
            return found ? Effect.asSome(rowOf(found)) : Effect.succeedNone
          }),
        )

    const read = (machineId: Machine.ID) =>
      Effect.flatMap(
        find(machineId),
        Option.match({
          onNone: () => Effect.die(new Error(`Hand ${machineId} does not exist`)),
          onSome: Effect.succeed,
        }),
      )

    // oxlint-disable-next-line ren/no-comments -- A server from before hands followed their template finds a machine by `target`, on the machine and on its chats: after a revert it would give a chat with another value an empty machine. So `target` changes with every image that the machine counts as.
    const targetFor = Effect.fnUntraced(function* (
      row: Pick<Row, "provider">,
      values: Partial<MachineLifecycle.Row<Machine.ID>>,
    ) {
      const template = values.image_template
      if (!template) return Option.none<Machine.Version>()
      const provider = yield* registry.get(values.provider ?? row.provider ?? "").pipe(Effect.orDie)
      const image = values.image ?? null
      return Option.some(
        image === provider.systemImage ? { ...template, image: null, system: null } : { ...template, image },
      )
    })

    // oxlint-disable-next-line ren/no-comments -- After the machine's own write, never in one transaction with it: a shutdown locks the chats before the machine.
    const moveChats = (machineId: Machine.ID, target: Machine.Version) =>
      database.db
        .update(sessions)
        .set({ target })
        .where(and(eq(sessions.machine_id, machineId), current))
        .pipe(Effect.orDie)

    // oxlint-disable-next-line ren/no-comments -- The provider and the labels of a hand come from its template and space, so only its own columns change.
    const update = Effect.fnUntraced(function* (
      owned: MachineLifecycle.Owned<Machine.ID>,
      values: Partial<MachineLifecycle.Row<Machine.ID>>,
      only?: Pick<MachineLifecycle.Row<Machine.ID>, "phase" | "generation">,
    ) {
      const row = values.image_template ? yield* find(owned.id) : Option.none<Row>()
      const target = Option.isSome(row) ? yield* targetFor(row.value, values) : Option.none<Machine.Version>()
      const isWritten = yield* MachineRows.update(
        database.db,
        owned.id,
        {
          ...Struct.omit(values, ["id", "organization_id", "space_id", "provider"]),
          ...(Option.isSome(target) && { target: target.value }),
        },
        and(
          MachineRows.isOf("hand", owned),
          only && and(eq(table.phase, only.phase), eq(table.generation, only.generation)),
        ),
      ).pipe(Effect.orDie)
      if (isWritten && Option.isSome(target)) yield* moveChats(owned.id, target.value)
    })

    const providerOf = (row: Row) => registry.get(row.provider ?? "").pipe(Effect.orDie)

    const workloadOf = (row: Row) => ({
      kind: "hand" as const,
      id: MachineRows.workloadId(row),
      generation: row.generation,
    })

    // oxlint-disable-next-line ren/no-comments -- A hand's machine follows its template: at its wake it runs the steps of what the template added, or a new one replaces it. A template whose first image is not built yet gives the provider's own.
    const desiredSetupOf = Effect.fnUntraced(function* (row: Row) {
      const template = (yield* database.db
        .select()
        .from(templates)
        .where(eq(templates.id, row.template_id))
        .pipe(Effect.orDie)).at(0)
      if (!template) return yield* Effect.die(new Error(`Hand ${row.id} has no template`))
      const provider = yield* providerOf(row)
      const config = template.image_config ?? template.config
      const isUnbuilt = !template.image && Boolean(provider.images)
      const system = template.image ? template.image_system : (provider.systemImage ?? null)
      return {
        config,
        image: isUnbuilt
          ? Option.none()
          : Option.some({ name: template.image, template: { machineTemplateId: template.id, config, system } }),
        hosts: yield* network.hostsOf(workloadOf(row), template.networking),
      } satisfies MachineLifecycle.DesiredSetup
    })

    const engine = yield* WorkflowEngine.WorkflowEngine

    const helloOf = Effect.fn("Hands.helloOf")(function* (target: Target, within: Duration.Duration) {
      const unreachable = new MachineLifecycle.Unreachable({
        message: `The executor did not authenticate this generation within ${Duration.format(within)}`,
      })
      // oxlint-disable-next-line ren/no-comments -- Each try signs again: a brain that was replaced meanwhile has a newer generation, and the hand refuses the older one.
      const hello = yield* Effect.gen(function* () {
        const brain = Database.Schema.brain
        const caller = (yield* database.db
          .select({
            sessionId: chats.id,
            organizationId: brain.organization_id,
            spaceId: brain.space_id,
            brainId: brain.id,
            generation: table.generation,
          })
          .from(sessions)
          .innerJoin(chats, eq(chats.id, sessions.session_id))
          .innerJoin(brain, eq(brain.id, chats.brain_id))
          .innerJoin(table, eq(table.id, brain.machine_id))
          .where(and(current, eq(sessions.machine_id, target.machineId)))
          .limit(1)
          .pipe(Effect.orDie)).at(0)
        if (!caller) return yield* new MachineProvider.Failed({ message: "The hand no longer has a session" })
        const signed = yield* signToken(caller, target.machineId, target)
        const client = yield* HandClient.make({
          url: new URL(target.url),
          token: Effect.succeed(Redacted.value(signed.token)),
        }).pipe(Effect.provideService(HttpClient.HttpClient, http))
        return yield* client["executor.hello"]()
      }).pipe(
        Effect.scoped,
        Effect.mapError((error) => (error._tag === "MachineProvider.Failed" ? error : unreachable)),
        Effect.retry({
          while: (error) => error._tag === "MachineLifecycle.Unreachable",
          schedule: Schedule.spaced(MachineLifecycle.timing.poll),
        }),
        Effect.timeoutOrElse({ duration: within, orElse: () => Effect.fail(unreachable) }),
      )
      const answered = hello.machineId ?? Machine.ofHand(hello.environmentId)
      if (answered !== target.machineId || hello.protocol !== HandApi.protocol)
        return yield* new MachineProvider.Failed({
          message: "The executor answered for a different machine or release",
        })
      return hello
    })

    const verifyExecutor = Effect.fn("Hands.verifyExecutor")(function* (
      target: Target,
      within: Duration.Duration,
      parts: Bundle.Versions | null,
    ) {
      if (!parts)
        return yield* MachineProvider.waitForExecutor(http, new URL(target.url), within).pipe(
          Effect.mapError((error) => new MachineLifecycle.Unreachable({ message: error.message })),
        )
      const version = (yield* helloOf(target, within)).version
      // oxlint-disable-next-line ren/no-comments -- The frozen executor reported its npm package version before the starter supplied the tree.
      if (!parts.starter && version === "0.0.0") return
      if (version !== Bundle.executorVersion(`${parts.executor}-${parts.dependencies}`, parts.starter ?? ""))
        return yield* new MachineProvider.Failed({
          message: "The executor answered for a different machine or release",
        })
    })

    const answers = (target: Target) =>
      MachineProvider.executorAnswers(http, new URL(target.url)).pipe(
        Effect.timeoutOption(MachineLifecycle.timing.probeTimeout),
        Effect.option,
        Effect.map((answered) => Option.isSome(answered) && Option.isSome(answered.value)),
      )

    const targetOf = (row: Row): Option.Option<Target> =>
      Option.map(Option.fromNullishOr(row.url), (url) => ({
        machineId: row.id,
        hasOldId: Boolean(row.old_id),
        url,
        generation: row.generation,
        egress: row.egress,
      }))

    const updateToken = (target: Target) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        signer.sign(
          "hand",
          HandToken.updatePayload({
            machine: target.machineId,
            generation: target.generation,
            exp: Math.floor(now / 1000) + HandToken.lifetimeSeconds.update,
          }),
        ),
      ).pipe(Effect.orDie)

    // oxlint-disable-next-line ren/no-comments -- A remote hand's machine: the state machine of a brain's, with the executor's answer as its ready check.
    const hands = MachineLifecycle.make<Machine.ID, Row, Target, MachineProvider.Failed>({
      kind: "hand",
      egress: machineEgress,
      workload: workloadOf,
      providerOf,
      bootWithin: MachineLifecycle.timing.boot,
      wakeWithin: MachineLifecycle.timing.wake,
      find,
      update,
      change: (owned, decide) =>
        MachineRows.change(database, (transaction) =>
          Effect.gen(function* () {
            const found = (yield* transaction
              .select()
              .from(table)
              .where(and(eq(table.id, owned.id), MachineRows.isOf("hand", owned)))
              .for("update")).at(0)
            if (!found) return Option.none()
            const row = yield* rowOf(found)
            const change = yield* decide(row)
            const target = yield* targetFor(row, change.values)
            if (Object.keys(change.values).length > 0)
              yield* MachineRows.update(transaction, owned.id, {
                ...Struct.omit(change.values, ["id"]),
                ...(Option.isSome(target) && { target: target.value }),
              })
            return Option.some({ row, target })
          }),
        ).pipe(
          Effect.tap((changed) =>
            Option.match(
              Option.flatMap(changed, (found) => found.target),
              { onNone: () => Effect.void, onSome: (target) => moveChats(owned.id, target) },
            ),
          ),
          Effect.map(Option.map((changed) => changed.row)),
        ),
      isNeeded: () => Effect.succeed(false),
      start: (row) =>
        DurableRunner.ensure(HandRun, runOf(row.id, row.run_epoch)).pipe(
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        ),
      hasEnded: (row) =>
        DurableRunner.hasEnded(HandRun, runOf(row.id, row.run_epoch)).pipe(
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        ),
      startup: Effect.fnUntraced(function* (row, format) {
        const keys = yield* signingKeys
        const bundles = yield* bundlesOf(row, format)
        const variables = {
          ...ExecutorVariables.make(row.id, keys.publicKeys, { generation: row.generation }),
          ...machineVariables({ "ren.organization.id": row.organization_id, "ren.space.id": row.space_id }),
          REN_HAND: "1",
          ...Option.match(renUrl, { onNone: () => ({}), onSome: (url) => ({ REN_URL: url }) }),
          ...(Option.isSome(bundles) && {
            REN_BUNDLES: Schema.encodeSync(Bundle.Downloads)(yield* code.downloads(bundles.value)),
          }),
        }
        return {
          variables,
          created: Effect.void,
          bundles: Option.getOrNull(Option.map(bundles, versionsOf)),
        }
      }),
      desiredSetup: (row) => desiredSetupOf(row),
      // oxlint-disable-next-line ren/no-comments -- A hand's machine always belongs to one template, so its live host list is that template's.
      appliedHosts: (row) => Effect.map(desiredSetupOf(row), (desired) => desired.hosts),
      target: targetOf,
      boot: (target, within, row) =>
        verifyExecutor(target, within, row.bundles).pipe(
          Effect.as(Option.none<string>()),
          Effect.catch((error) => Effect.succeedSome(error.message)),
        ),
      running: Effect.fnUntraced(function* (target) {
        const version = (yield* helloOf(target, MachineLifecycle.timing.wake)).version
        const reported = Bundles.reported("executor", version)
        if (reported) return Struct.pick(reported, ["executor", "dependencies", "starter"])
        if (version === "0.0.0") {
          const legacy = yield* currentBundles("legacy")
          if (Option.isSome(legacy)) return versionsOf(legacy.value)
        }
        return yield* new MachineProvider.Failed({
          message: "The executor could not confirm its running release. Retry the hand.",
        })
      }),
      wake: (target, within) =>
        read(target.machineId).pipe(
          Effect.flatMap((row) => verifyExecutor(target, within, row.bundles)),
          Effect.as(true),
          // oxlint-disable-next-line ren/no-comments -- A hand that answers with another release has its files, such as after an update that came up late. It resumes again, which reads the release that it runs.
          Effect.catchTag("MachineLifecycle.Unreachable", () => Effect.succeed(false)),
        ),
      answers,
      changeAtWake: Effect.fnUntraced(function* (row, format, options) {
        const bundles = yield* bundlesOf(row, format)
        const versions = Option.map(bundles, versionsOf)
        const isCurrent = Option.isNone(versions) || Bundles.matches("hand", row.bundles, versions.value)
        if (isCurrent && !options.hasSteps) return "current" as const
        const target = targetOf(row)
        const canUpdate =
          Option.isSome(target) &&
          (yield* helloOf(target.value, MachineLifecycle.timing.wake).pipe(
            Effect.map((hello) => (hello.abilities ?? []).includes(Machine.Ability.update)),
            // oxlint-disable-next-line ren/no-comments -- An old executor that refuses the question still answers, and cannot update. One that gives no answer can be paused, so its provider must say first that it runs.
            Effect.catchTag("MachineLifecycle.Unreachable", (error) =>
              Effect.flatMap(answers(target.value), (isThere) =>
                isThere ? Effect.succeed(false) : Effect.fail(error),
              ),
            ),
          ))
        if (canUpdate) return "update" as const
        const canBootstrap = Boolean((yield* providerOf(row)).bootstrapHand)
        if (!canBootstrap) return "replace" as const
        // oxlint-disable-next-line ren/no-comments -- During a deploy the server is newer than the published executor. The next release brings one that runs the steps, and the hand keeps its files until then.
        if (isCurrent) return "keep" as const
        if (
          row.bundles &&
          format === "current" &&
          (Option.exists(versions, (wanted) => Boolean(wanted.starter)) || row.bundles.starter)
        )
          return "bootstrap" as const
        return "replace" as const
      }),
      updateInPlace: Effect.fnUntraced(function* (row, target, steps, format) {
        const bundles = Option.getOrElse(yield* bundlesOf(row, format), () => [])
        const versions = versionsOf(bundles)
        const isLong = steps.length > 0 || row.bundles?.dependencies !== versions.dependencies
        const updated = yield* Effect.gen(function* () {
          const client = yield* HandClient.make({ url: new URL(target.url), token: updateToken(target) }).pipe(
            Effect.provideService(HttpClient.HttpClient, http),
          )
          yield* client["executor.update"]({
            parts: yield* code.downloads(bundles),
            steps,
            ...(row.image && { image: row.image }),
          }).pipe(
            Effect.retry({
              while: HandClient.isNoAnswer,
              schedule: Schedule.spaced(MachineLifecycle.timing.poll).pipe(
                Schedule.upTo({ duration: MachineLifecycle.timing.boot }),
              ),
            }),
          )
          if (!bundles.length) return
          // oxlint-disable-next-line ren/no-comments -- The old executor still answers for a moment, and answers again when the new one did not start.
          yield* verifyExecutor(target, MachineLifecycle.timing.boot, versions).pipe(
            Effect.retry({ schedule: Schedule.spaced(MachineLifecycle.timing.poll) }),
            Effect.timeoutOrElse({
              duration: MachineLifecycle.timing.boot,
              orElse: () => Effect.fail(new MachineProvider.Failed({ message: "The new executor did not start" })),
            }),
          )
          yield* update(row, { bundles: versions }, { phase: "updating", generation: row.generation })
        }).pipe(
          Effect.scoped,
          Effect.timeoutOrElse({
            duration: isLong ? MachineLifecycle.timing.download : MachineLifecycle.timing.boot,
            orElse: () => Effect.fail(new MachineProvider.Failed({ message: "The update did not end in time" })),
          }),
          Effect.result,
        )
        return Result.isFailure(updated) ? Option.some(updated.failure.message) : Option.none()
      }),
    })

    yield* DurableRunner.register(HandRun, (payload) => {
      const machineId = Machine.ofHand(payload.environmentId)
      // oxlint-disable-next-line ren/no-comments -- A host list that changes just before the machine is ready finds no ready machine, so the run looks once more after it.
      const run = Effect.andThen(hands.run(machineId, payload.epoch), hands.refreshNetwork(machineId))
      return DurableRunner.supervise(`hand:${payload.environmentId}`, run)
    })

    yield* Effect.gen(function* () {
      const at = new Date(yield* Clock.currentTimeMillis)
      const overdue = yield* database.db
        .select({ id: table.id })
        .from(table)
        .where(and(isHand, MachineRows.isOverdue(at)))
        .pipe(Effect.orDie)
      yield* Effect.forEach(overdue, (row) => hands.recover(row.id), {
        concurrency: 8,
        discard: true,
      })
    }).pipe(
      // oxlint-disable-next-line ren/no-comments -- One failed round, such as a lost database connection, must not end the next ones.
      Effect.catchCause((cause) => Effect.logError("The sweep of the hands failed", cause)),
      Effect.repeat(Schedule.spaced(sweepEvery)),
      Effect.delay(sweepEvery),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )

    // oxlint-disable-next-line ren/no-comments -- Deletes each hand machine where `where` holds, under its template's lock as an assign takes it, so a chat that takes a reservation meanwhile keeps its machine. Then destroys it with its files. Returns what it could not destroy; the daily cleanup tries again.
    const remove = Effect.fnUntraced(function* (where: SQL | undefined) {
      const found = yield* database.db
        .select({ id: table.id, templateId: templates.id, provider: table.provider, binding: table.binding })
        .from(table)
        .innerJoin(templates, eq(templates.id, table.template_id))
        .where(and(isHand, where))
        .pipe(Effect.orDie)
      // oxlint-disable-next-line ren/no-comments -- The row is all that Ren knows of such a machine, so it stays until the provider is back.
      const kept = found.filter((machine) => machine.binding && Option.isNone(handOf(machine.provider)))
      const removable = found.filter((machine) => !kept.includes(machine))
      const removed = yield* Effect.forEach(removable, (machine) =>
        MachineRows.transaction(database, (transaction) =>
          Effect.gen(function* () {
            yield* transaction
              .select({ id: templates.id })
              .from(templates)
              .where(eq(templates.id, machine.templateId))
              .for("update")
            return yield* transaction
              .delete(table)
              .where(and(eq(table.id, machine.id), isHand, where))
              .returning({
                id: table.id,
                old_id: table.old_id,
                provider: table.provider,
                binding: table.binding,
                generation: table.generation,
              })
          }),
        ),
      )
      const problems = yield* Effect.forEach(
        removed.flat(),
        Effect.fnUntraced(function* (machine) {
          yield* machineEgress.retire({
            kind: "hand",
            id: MachineRows.workloadId(machine),
            generation: machine.generation,
          })
          const provider = handOf(machine.provider)
          if (!machine.binding || Option.isNone(provider) || provider.value.life._tag !== "Managed") return []
          return yield* provider.value.life.destroy(machine.binding).pipe(
            Effect.as([]),
            Effect.catch((error) => Effect.succeed([`Hand machine ${machine.id} was not destroyed: ${error.message}`])),
          )
        }),
      )
      return [
        ...kept.map(
          (machine) =>
            `Hand machine ${machine.id} was kept, because this Ren does not register its provider ${machine.provider}`,
        ),
        ...problems.flat(),
      ]
    })

    // oxlint-disable-next-line ren/no-comments -- An access waits up to startingAfter for the machine's run that it started, then reads the machine again.
    const ready = Effect.fnUntraced(function* (machineId: Machine.ID) {
      const first = yield* hands.access(machineId)
      if (first._tag === "Starting") {
        const row = yield* read(machineId)
        yield* DurableRunner.join(HandRun, runOf(machineId, row.run_epoch)).pipe(
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
          Effect.timeoutOption(startingAfter),
        )
        // oxlint-disable-next-line ren/no-comments -- A shutdown or a cleanup deletes the machine without a wait for its start.
        yield* find(machineId).pipe(
          Effect.flatMap(Effect.fromOption),
          Effect.mapError(
            () =>
              new Unavailable({
                reason: "failed",
                message: "The device was removed while it started.",
                retryAt: null,
              }),
          ),
        )
      }
      const found = first._tag === "Starting" ? yield* hands.access(machineId) : first
      switch (found._tag) {
        case "Ready":
          return found.target
        case "Capacity":
          return yield* new Unavailable({
            reason: "capacity",
            message: "No device is available right now.",
            retryAt: DateTime.makeUnsafe(found.retryAt),
          })
        case "Stopped":
          return yield* new Unavailable({ reason: "failed", message: "The device is stopped.", retryAt: null })
        case "Offline":
          return yield* new Unavailable({ reason: "failed", message: "The device is offline.", retryAt: null })
        case "Failed": {
          const failures = (yield* read(machineId)).failures
          const summary =
            failures > 1 ? `The device failed to start after ${failures} attempts.` : "The device failed to start."
          return yield* new Unavailable({
            reason: "failed",
            // oxlint-disable-next-line ren/no-comments -- Without a time to try again, Ren waits for a person, who needs the reason.
            message: found.retryAt ? summary : `${summary} ${found.reason}`,
            retryAt: found.retryAt && DateTime.makeUnsafe(found.retryAt),
          })
        }
        case "Starting":
          return yield* new Starting({
            message: "The device is still starting.",
            since: DateTime.makeUnsafe(found.since),
          })
      }
    })

    // oxlint-disable-next-line ren/no-comments -- Only a confirmed refusal goes. A later one of the same brain stays.
    const dropRefusal = (machineId: Machine.ID, refusal: HandApi.RefuseInput) =>
      database.db
        .update(table)
        .set({
          refusals: sql`coalesce((select jsonb_agg(entry) from jsonb_array_elements(${table.refusals}) entry
            where entry ->> 'brain' <> ${refusal.brain} or (entry ->> 'before')::bigint > ${refusal.before}), '[]')`,
        })
        .where(and(eq(table.id, machineId), isHand))
        .pipe(Effect.orDie)

    // oxlint-disable-next-line ren/no-comments -- A retired brain can hold a token of this hand for some minutes more. The hand refuses it before Ren gives anyone a new token, so two generations never work there at once. An executor from before this call answers 401 to it and takes the token of a chat: it keeps the old brain until its token ends. One that takes no token at all, such as after a change of the keys, confirmed nothing.
    const refuseRetired = Effect.fnUntraced(function* (target: Target) {
      const open =
        (yield* database.db
          .select({ refusals: table.refusals })
          .from(table)
          .where(eq(table.id, target.machineId))
          .pipe(Effect.orDie)).at(0)?.refusals ?? []
      if (open.length === 0) return
      const token = Clock.currentTimeMillis.pipe(
        Effect.flatMap((millis) =>
          signer.sign("hand", {
            typ: "executor-refuse",
            machine: target.machineId,
            generation: target.generation,
            exp: Math.floor(millis / 1000) + HandToken.lifetimeSeconds.refuse,
          }),
        ),
        Effect.orDie,
      )
      yield* Effect.scoped(
        Effect.gen(function* () {
          const executor = yield* HandClient.make({ url: new URL(target.url), token })
          yield* Effect.forEach(
            open,
            (refusal) =>
              executor["executor.refuseBrain"]({ brain: refusal.brain, before: refusal.before }).pipe(
                Effect.catchTag("UnauthorizedError", () =>
                  helloOf(target, refusedWithin).pipe(
                    Effect.andThen(
                      Effect.logWarning(`Hand ${target.machineId} cannot refuse the retired brain ${refusal.brain}`),
                    ),
                  ),
                ),
                Effect.andThen(dropRefusal(target.machineId, refusal)),
              ),
            { discard: true },
          )
        }),
      ).pipe(
        Effect.provideService(HttpClient.HttpClient, http),
        // oxlint-disable-next-line ren/no-comments -- The brain waits 10 s for an access. The check runs on after it, so a frozen hand is replaced also when the caller gave up.
        Effect.timeout(refusedWithin),
        Effect.catchCause((cause) =>
          Effect.logWarning(`Hand ${target.machineId} did not confirm its refusals`, cause).pipe(
            Effect.andThen(hands.check(target.machineId).pipe(Effect.withErrorReporting, Effect.forkIn(scope))),
            Effect.andThen(
              Effect.flatMap(DateTime.now, (since) =>
                Effect.fail(new Starting({ message: "The device does not answer yet.", since })),
              ),
            ),
          ),
        ),
      )
    })

    const ownAccess = Effect.fnUntraced(function* (subject: Caller, hand: Hand) {
      if (hand.brainId !== subject.brainId || hand.generation !== subject.generation) return yield* retired
      return {
        directory: handDirectory(hand, subject.sessionId),
        url: new URL(hand.url),
        ...(yield* signToken(subject, Machine.ofBrain(hand.brainId), hand)),
        generation: hand.generation,
        egress: hand.egress,
        sharedDirectory: `${hand.workspace}/.ren`,
        machineId: Machine.ofBrain(hand.brainId),
        canGetKeys: true,
        abilities: abilitiesOf(hand.canMount),
      } satisfies Hand.Access
    })

    // oxlint-disable-next-line ren/no-comments -- Each chat whose hand is a device, also after the device was removed: its row stays, so that Ren can name it.
    const devicesOf = (sessionIds: ReadonlyArray<Session.ID>) =>
      database.db
        .select({
          sessionId: sessions.session_id,
          deviceId: devices.id,
          name: devices.name,
          root: devices.root,
          abilities: devices.abilities,
          folder: sessions.folder,
          machineId: table.id,
          url: table.url,
          phase: table.phase,
          changedAt: table.phase_since,
          offlineSince: table.offline_since,
          generation: table.generation,
          isRemoved: isNotNull(devices.removed_at).mapWith(Boolean),
          isAllowed: isNotNull(allowed.space_id).mapWith(Boolean),
        })
        .from(sessions)
        .innerJoin(chats, eq(chats.id, sessions.session_id))
        .innerJoin(table, and(eq(table.id, sessions.machine_id), eq(table.provider, deviceProvider)))
        .innerJoin(devices, eq(devices.machine_id, table.id))
        .leftJoin(
          allowed,
          and(
            eq(allowed.device_id, devices.id),
            eq(allowed.space_id, chats.space_id),
            eq(devices.organization_id, chats.organization_id),
          ),
        )
        .where(and(current, inArray(sessions.session_id, [...sessionIds])))
        .pipe(Effect.orDie)

    type OnDevice = Effect.Success<ReturnType<typeof devicesOf>>[number]

    const folderOf = (device: OnDevice) => device.folder ?? (device.root ? `${device.root}/${device.sessionId}` : null)

    const handOnDevice = (device: OnDevice): ChatHand => {
      const reached = device.phase === "ready" ? "ready" : "offline"
      return {
        placement: deviceProvider,
        name: device.name,
        canGetKeys: false,
        machineId: device.machineId,
        generation: device.generation,
        folder: folderOf(device),
        status: !device.isRemoved && device.isAllowed ? reached : "removed",
        changedAt: device.changedAt,
        capability: Option.some({ canMount: false, egress: false }),
      }
    }

    const deviceAccess = Effect.fnUntraced(function* (
      subject: Caller,
      device: OnDevice,
      features: ReadonlyArray<string>,
    ) {
      if (device.isRemoved)
        return yield* new NotFound({
          reason: "deviceRemoved",
          deviceName: device.name,
          message: `${device.name} was removed from Ren.`,
        })
      const refused = new NotFound({
        reason: "spaceRemoved",
        deviceName: device.name,
        message: `This space can no longer use ${device.name}.`,
      })
      if (!device.isAllowed) return yield* refused
      const folder = folderOf(device)
      if (device.phase !== "ready" || !device.url || !folder)
        return yield* new Offline({
          deviceName: device.name,
          since: DateTime.fromDateUnsafe(device.offlineSince ?? device.changedAt),
          message: `${device.name} is offline${device.offlineSince ? ` since ${device.offlineSince.toISOString()}` : ""}.`,
        })
      if (!features.includes(Feature.delivered))
        return yield* new Starting({
          message: `Ren must update this chat before it can use ${device.name}.`,
          since: yield* DateTime.now,
        })
      // oxlint-disable-next-line ren/no-comments -- The lock orders the token with a removal of the device or of the space: Ren then refuses every token it signed before.
      const stillAllowed = (transaction: Database.Transaction) =>
        transaction
          .select({ id: allowed.device_id })
          .from(allowed)
          .innerJoin(devices, eq(devices.id, allowed.device_id))
          .where(
            and(
              eq(allowed.device_id, device.deviceId),
              eq(allowed.space_id, subject.spaceId),
              isNull(devices.removed_at),
            ),
          )
          .for("share")
          .pipe(Effect.flatMap((rows) => (rows.length > 0 ? Effect.void : Effect.fail(refused))))
      return {
        directory: folder,
        url: new URL(device.url),
        ...(yield* signToken(
          subject,
          device.machineId,
          { hasOldId: false, generation: device.generation },
          stillAllowed,
        )),
        generation: device.generation,
        egress: false,
        sharedDirectory: Hand.sharedDirectoryOf({ directory: folder }),
        machineId: device.machineId,
        canGetKeys: false,
        abilities: device.abilities,
      } satisfies Hand.Access
    })

    const cloudAccess = Effect.fnUntraced(function* (
      subject: Caller,
      applied: Applied,
      options: { readonly unreachable?: boolean },
    ) {
      const templateRows = yield* database.db
        .select({ id: templates.id })
        .from(sessions)
        .innerJoin(templates, eq(templates.id, sessions.template_id))
        .where(and(current, eq(sessions.session_id, subject.sessionId)))
        .pipe(Effect.orDie)
      if (templateRows.length === 0 && applied._tag === "None")
        return yield* new NotFound({ reason: "noHand", message: `Session ${subject.sessionId} has no hand` })
      if (templateRows.length === 0 && applied._tag === "Own") {
        if (Option.isNone(applied.hand))
          return yield* new NotFound({
            reason: "noHand",
            message: `The brain of session ${subject.sessionId} has no machine`,
          })
        return yield* ownAccess(subject, applied.hand.value)
      }
      const assigned = yield* assign(subject)
      // oxlint-disable-next-line ren/no-comments -- The brain could not reach this hand; a gone or frozen machine is replaced, a running one kept.
      if (options.unreachable) yield* hands.check(assigned.machineId)
      const target = yield* ready(assigned.machineId)
      yield* refuseRetired(target)
      return {
        directory: directoryOf(assigned.provider, subject.sessionId),
        url: new URL(target.url),
        ...(yield* signToken(subject, assigned.machineId, target)),
        generation: target.generation,
        egress: target.egress,
        // oxlint-disable-next-line ren/no-comments -- The folder beside the session folders, which every session on the machine shares.
        sharedDirectory: `${assigned.provider.hand.root}/.ren`,
        machineId: assigned.machineId,
        canGetKeys: true,
        abilities: abilitiesOf(assigned.provider.canMount),
      } satisfies Hand.Access
    })

    const access = Effect.fn("Hands.access")(function* (
      subject: Caller,
      applied: Applied,
      options: { readonly unreachable?: boolean; readonly features?: ReadonlyArray<string> } = {},
    ) {
      const device = (yield* devicesOf([subject.sessionId])).at(0)
      if (device) return yield* deviceAccess(subject, device, options.features ?? [])
      return yield* cloudAccess(subject, applied, options)
    })

    const bind = Effect.fn("Hands.bind")(function* (placement: Subject & Placement, version: Machine.OldVersion) {
      const target = Machine.versionOf(version)
      const machineTemplateId = target.machineTemplateId
      return yield* MachineRows.writeHands(database, (transaction) =>
        Effect.gen(function* () {
          const chat = yield* transaction
            .select({ id: chats.id })
            .from(chats)
            .where(
              and(
                eq(chats.id, placement.sessionId),
                eq(chats.space_id, placement.spaceId),
                eq(chats.organization_id, placement.organizationId),
              ),
            )
            .for("no key update")
          if (!chat.length) return yield* new Changed({ message: "The chat no longer belongs to this space." })
          const provider = yield* checkAvailable(transaction, placement, machineTemplateId)
          const inserted = yield* transaction
            .insert(sessions)
            .values({
              id: SessionHand.ID.create(),
              session_id: placement.sessionId,
              template_id: machineTemplateId,
              target,
            })
            .onConflictDoNothing(currentHand)
            .returning({ id: sessions.id })
            .pipe(Effect.orDie)
          const directory = directoryOf(provider, placement.sessionId)
          const added = inserted.at(0)
          if (added) return { directory, handId: added.id, isNew: true }
          const existing = yield* transaction
            .select({ id: sessions.id, machineTemplateId: sessions.template_id, spaceId: chats.space_id })
            .from(sessions)
            .innerJoin(chats, eq(chats.id, sessions.session_id))
            .where(and(eq(sessions.session_id, placement.sessionId), current))
            .pipe(Effect.orDie)
          const found = existing.at(0)
          if (found?.machineTemplateId === machineTemplateId && found.spaceId === placement.spaceId)
            return { directory, handId: found.id, isNew: false }
          return yield* new Changed({
            message: `Session ${placement.sessionId} cannot change its environment template or space: not supported yet`,
          })
        }),
      )
    })

    return Service.of({
      bind,
      ofChats: Effect.fn("Hands.ofChats")(function* (
        organizationId: Auth.OrganizationID,
        sessionIds: ReadonlyArray<Session.ID>,
        applied: Applied,
      ) {
        const at = new Date(yield* Clock.currentTimeMillis)
        const rows =
          sessionIds.length === 0
            ? []
            : yield* database.db
                .select({
                  sessionId: chats.id,
                  createdAt: chats.created_at,
                  chosenAt: sessions.created_at,
                  name: templates.name,
                  provider: templates.provider,
                  machine: {
                    id: table.id,
                    generation: table.generation,
                    phase: table.phase,
                    phase_since: table.phase_since,
                    last_active_at: table.last_active_at,
                    keep_alive_until: table.keep_alive_until,
                    failures: table.failures,
                    retry_at: table.retry_at,
                  },
                })
                .from(chats)
                .leftJoin(sessions, and(eq(sessions.session_id, chats.id), current))
                .leftJoin(templates, and(eq(templates.id, sessions.template_id), isAvailable(organizationId)))
                .leftJoin(table, eq(table.id, sessions.machine_id))
                .where(and(inArray(chats.id, [...sessionIds]), eq(chats.organization_id, organizationId)))
                .pipe(Effect.orDie)
        const onDevices = new Map(
          (sessionIds.length === 0 ? [] : yield* devicesOf(sessionIds)).map((device) => [device.sessionId, device]),
        )
        return new Map(
          rows.map((row): readonly [Session.ID, ChatHand] => {
            const device = onDevices.get(row.sessionId)
            if (device) return [row.sessionId, handOnDevice(device)]
            if (!row.chosenAt) return [row.sessionId, handWithoutRow(applied, row)]
            const provider = handOf(row.provider)
            return [
              row.sessionId,
              {
                placement: "remote",
                name: row.name ?? "Removed device",
                canGetKeys: true,
                machineId: row.machine?.id ?? null,
                generation: row.machine?.generation ?? null,
                folder: Option.getOrNull(Option.map(provider, (found) => directoryOf(found, row.sessionId))),
                status: Option.isNone(provider) ? "removed" : statusOf(row.machine ?? undefined, at).status,
                changedAt: new Date(Math.max(row.chosenAt.getTime(), row.machine?.phase_since.getTime() ?? 0)),
                capability: Option.map(provider, (found) => ({
                  canMount: found.canMount,
                  egress: isBehindEgress(found),
                })),
              },
            ]
          }),
        )
      }),
      apply: Effect.fn("Hands.apply")(function* (
        transaction: Database.Transaction,
        brainId: Brain.ID,
        hand: Space.AppliedHand,
      ) {
        // oxlint-disable-next-line ren/no-comments -- Keep retention from freeing a chat ID for another space until its hand changes commit.
        const ids = (yield* transaction
          .select({ id: chats.id })
          .from(chats)
          .where(and(eq(chats.brain_id, brainId), isNull(chats.parent_id)))
          .for("key share")).map((chat) => chat.id)
        if (ids.length === 0) return
        yield* MachineRows.lockHands(transaction, ids, { noWait: true })
        // oxlint-disable-next-line ren/no-comments -- A chat on a person's own device keeps it: the hand of the space is for the other chats.
        const onDevice = new Set(
          (yield* transaction
            .select({ sessionId: sessions.session_id })
            .from(sessions)
            .innerJoin(table, and(eq(table.id, sessions.machine_id), eq(table.provider, deviceProvider)))
            .where(and(current, inArray(sessions.session_id, ids)))).map((row) => row.sessionId),
        )
        const others = ids.filter((id) => !onDevice.has(id))
        if (others.length === 0) return
        const applied = and(current, inArray(sessions.session_id, others))
        if (hand.placement !== "remote") {
          yield* transaction.delete(sessions).where(applied)
          return
        }
        const target = Machine.versionOf(hand.version)
        yield* transaction
          .delete(sessions)
          .where(and(applied, notInArray(sessions.template_id, [target.machineTemplateId])))
        yield* transaction
          .update(sessions)
          .set({ target })
          .where(and(applied, isNull(sessions.machine_id)))
        yield* transaction
          .insert(sessions)
          .values(
            others.map((id) => ({
              id: SessionHand.ID.create(),
              session_id: id,
              template_id: target.machineTemplateId,
              target,
            })),
          )
          .onConflictDoNothing(currentHand)
      }),
      workspaceOf: (provider: MachineProvider.ID) => Option.map(handOf(provider), (found) => found.hand.root),
      handHosts: Effect.fn("Hands.handHosts")(function* (machineTemplateId: MachineTemplate.ID) {
        const found = (yield* database.db
          .select({ provider: templates.provider })
          .from(templates)
          .where(eq(templates.id, machineTemplateId))
          .pipe(Effect.orDie)).at(0)
        if (!found) return []
        return Option.match(handOf(found.provider), {
          onNone: () => [],
          onSome: (provider) => provider.hand.hosts,
        })
      }),
      unbind: Effect.fn("Hands.unbind")(function* (subject: Subject, handId: SessionHand.ID) {
        yield* database
          .transaction((transaction) =>
            MachineRows.lockHands(transaction, [subject.sessionId], { noWait: false }).pipe(
              Effect.andThen(transaction.delete(sessions).where(and(eq(sessions.id, handId), isSessionOf(subject)))),
            ),
          )
          .pipe(Effect.orDie)
      }),
      access,
      describe: Effect.fn("Hands.describe")(function* (sessionId: Session.ID, machineTemplateId: MachineTemplate.ID) {
        const at = new Date(yield* Clock.currentTimeMillis)
        const template = (yield* database.db
          .select({ name: templates.name, provider: templates.provider, archivedAt: templates.archived_at })
          .from(templates)
          .where(eq(templates.id, machineTemplateId))
          .pipe(Effect.orDie)).at(0)
        const name = template?.name ?? "Device"
        if (!template || template.archivedAt || Option.isNone(handOf(template.provider)))
          return { name, state: { status: "removed", reason: "type" } }
        const held = (yield* database.db
          .select({ machine: table })
          .from(sessions)
          .innerJoin(table, eq(table.id, sessions.machine_id))
          .where(and(current, eq(sessions.session_id, sessionId), eq(sessions.template_id, machineTemplateId)))
          .pipe(Effect.orDie)).at(0)
        return { name, state: statusOf(held?.machine, at) }
      }),
      ownStatus: Effect.fn("Hands.ownStatus")(function* (brainId: Brain.ID) {
        const at = new Date(yield* Clock.currentTimeMillis)
        const rows = yield* database.db
          .select()
          .from(table)
          .where(eq(table.id, Machine.ofBrain(brainId)))
          .pipe(Effect.orDie)
        return statusOf(rows.at(0), at)
      }),
      retry: Effect.fn("Hands.retry")(function* (sessionId: Session.ID) {
        const machineId = (yield* database.db
          .select({ id: sessions.machine_id })
          .from(sessions)
          .where(and(current, eq(sessions.session_id, sessionId)))
          .pipe(Effect.orDie)).at(0)?.id
        if (machineId) yield* hands.retry(machineId)
      }),
      renew: Effect.fn("Hands.renew")(function* (sessionIds: ReadonlyArray<Session.ID>) {
        if (sessionIds.length === 0) return
        const at = new Date(yield* Clock.currentTimeMillis)
        yield* MachineRows.writeHands(database, (transaction) =>
          Effect.gen(function* () {
            yield* MachineRows.lockHands(transaction, sessionIds, { noWait: sessionIds.length > 1 })
            yield* transaction
              .update(sessions)
              .set({ reserved_until: MachineLifecycle.later(at, reservation) })
              .where(and(current, inArray(sessions.session_id, [...sessionIds]), gt(sessions.reserved_until, at)))
          }),
        )
      }),
      // oxlint-disable-next-line ren/no-comments -- A chat's background process runs on its remote hand, so the hand stays awake for it as the brain does, up to 2 h after the chat's last progress. A hand that is asleep stays asleep.
      keepAwake: Effect.fn("Hands.keepAwake")(function* (sessionIds: ReadonlyArray<Session.ID>, lastProgressAt: Date) {
        if (sessionIds.length === 0) return
        const at = new Date(yield* Clock.currentTimeMillis)
        const awake = yield* database.db
          .selectDistinct({ id: table.id })
          .from(sessions)
          .innerJoin(table, eq(table.id, sessions.machine_id))
          .where(
            and(
              inArray(sessions.session_id, [...sessionIds]),
              current,
              eq(table.phase, "ready"),
              gt(table.keep_alive_until, at),
            ),
          )
          .pipe(Effect.orDie)
        yield* Effect.forEach(
          awake,
          Effect.fnUntraced(function* (found) {
            const row = yield* read(found.id)
            yield* hands.keepAwake({ ...row, last_progress_at: lastProgressAt }, { isBusy: false, hasBackground: true })
          }),
          { discard: true },
        )
      }),
      shutdown: Effect.fn("Hands.shutdown")(function* (spaceId: Space.ID) {
        return yield* remove(eq(table.space_id, spaceId))
      }),
      cleanup: Effect.gen(function* () {
        const at = new Date(yield* Clock.currentTimeMillis)
        const isUnused = and(
          notExists(
            database.db
              .select({ id: sessions.session_id })
              .from(sessions)
              .where(and(eq(sessions.machine_id, table.id), gt(sessions.reserved_until, at))),
          ),
          or(isNull(table.keep_alive_until), lte(table.keep_alive_until, at)),
        )
        yield* remove(isUnused).pipe(
          Effect.flatMap((problems) =>
            Effect.forEach(problems, (problem) => Effect.logWarning(problem), { discard: true }),
          ),
        )
        yield* MachineProvider.destroyStray(registry.providers, "hand", (ids) =>
          database.db
            .select({ id: table.id, old_id: table.old_id, generation: table.generation, provider: table.provider })
            .from(table)
            .where(
              and(
                isHand,
                or(
                  sql`${table.id} = any(${sql.param([...ids])}::text[])`,
                  sql`${table.old_id} = any(${sql.param([...ids])}::text[])`,
                ),
              ),
            )
            .pipe(
              Effect.orDie,
              Effect.map((rows) => new Map(rows.map((row) => [MachineRows.workloadId(row), row]))),
            ),
        )
      }).pipe(Effect.withSpan("Hands.cleanup")),
      refreshNetworks: Effect.fn("Hands.refreshNetworks")(function* (spaceId: Space.ID) {
        const awake = yield* database.db
          .select({ id: table.id })
          .from(table)
          .where(and(isHand, eq(table.space_id, spaceId), eq(table.phase, "ready")))
          .pipe(Effect.orDie)
        yield* Effect.forEach(awake, (row) => hands.refreshNetwork(row.id), { discard: true })
      }),
      executorVariables: Effect.fn("Hands.executorVariables")(function* (machineId: Machine.ID, generation: number) {
        const keys = yield* signingKeys
        return ExecutorVariables.make(machineId, keys.publicKeys, { generation })
      }),
    })
  }),
)
