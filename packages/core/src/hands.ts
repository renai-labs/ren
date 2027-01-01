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
import type { MachineProvider as MachineProviderSchema } from "@ren/schema/machine-provider"
import type { Device } from "@ren/schema/device"
import { Hand } from "@ren/schema/hand"
import type { Session } from "@ren/schema/session"
import type { SessionFiles } from "@ren/schema/session-files"
import type { SessionHand } from "@ren/schema/session-hand"
import { Bundle } from "@ren/schema/bundle"
import { Machine } from "@ren/schema/machine"
import { MachineTemplate } from "@ren/schema/machine-template"
import type { Space } from "@ren/schema/space"
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notExists,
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
  Equal,
  Layer,
  Option,
  Redacted,
  Result,
  Schedule,
  Schema,
  type Scope,
  Struct,
} from "effect"
import { HttpClient } from "effect/http"
import { WorkflowEngine } from "effect/workflow"
import { Bundles } from "./bundles.js"
import { Deployment } from "./deployment.js"
import { DurableRunner } from "./durable-runner.js"
import { HandChoices } from "./hand-choices.js"
import { MachineNetwork } from "./machine-network.js"
import { MachineRemoval } from "./machine-removal.js"
import { MachineRows } from "./machine-rows.js"
import { MachineLifecycle } from "./machine-lifecycle.js"
import { MachineEgress } from "./machine-egress.js"
import { MachineProvider } from "./machine-provider.js"
import { MoveProgress } from "./move-progress.js"
import { PendingWork } from "./pending-work.js"
import { Setting } from "./setting.js"
import { Signer } from "./signer.js"
import { SpaceQueries } from "./space/queries.js"
import { StandardHand } from "./standard-hand.js"

interface Subject {
  readonly sessionId: Session.ID
  readonly organizationId: Auth.OrganizationID
}

type Caller = Subject & CallingBrain["Service"]

export interface Hand {
  readonly brainId: Brain.ID
  readonly generation: number
  readonly hasOldId: boolean
  readonly url: string
  // oxlint-disable-next-line ren/no-comments -- Where Ren reaches it. `url` is for the brain on the same machine: from Ren, 127.0.0.1 is Ren itself.
  readonly renUrl: string
  readonly readySince: Date
  readonly workspace: Hand.Directory
  readonly egress: boolean
  readonly canMount: boolean
}

export interface Capability {
  readonly canMount: boolean
  readonly egress: boolean
}

// oxlint-disable-next-line ren/no-comments -- Where a chat runs its tools. No folder: it has no tools, or its hand is gone.
export interface ChatHand {
  readonly placement: MachineProviderSchema.Placement
  readonly name: string
  readonly canGetKeys: boolean
  readonly machineId: Machine.ID | null
  readonly generation: number | null
  readonly folder: Hand.Directory | null
  readonly status: string
  readonly changedAt: Date
  readonly capability: Option.Option<Capability>
}

// oxlint-disable-next-line ren/no-comments -- A hand that Ren itself calls while a chat moves: the one that the chat leaves, or the one that it goes to.
export interface Reached {
  readonly client: HandClient.Client
  readonly folder: Hand.Directory
  // oxlint-disable-next-line ren/no-comments -- Whether a placeholder of a key becomes the key on its way out of this machine.
  readonly egress: boolean
  // oxlint-disable-next-line ren/no-comments -- False on a person's own computer: no key of Ren goes there.
  readonly canGetKeys: boolean
  // oxlint-disable-next-line ren/no-comments -- The chat ran something there, so its folder must be there. Only known for a person's own computer.
  readonly mustExist: boolean
  // oxlint-disable-next-line ren/no-comments -- Which build of which machine answers. The files of a chat are gone with a generation.
  readonly machineId: Machine.ID
  readonly generation: number
}

// oxlint-disable-next-line ren/no-comments -- A machine that a row of Ren does not describe any more, such as the one before a replace.
export interface EarlierMachine extends Pick<Target, "machineId" | "hasOldId" | "url" | "generation"> {
  readonly root: string
  // oxlint-disable-next-line ren/no-comments -- The second up to which the machine refuses the tokens of its brains. Ren signs its own calls after it.
  readonly refusedUntil: number
}

// oxlint-disable-next-line ren/no-comments -- A machine of a template, the brain's own machine, a person's own computer, or an earlier machine.
export type Place =
  | { readonly machineId: Machine.ID }
  | { readonly own: Hand }
  | { readonly deviceId: Device.ID }
  | { readonly at: EarlierMachine }

export interface Interface {
  readonly find: (
    sessionIds: ReadonlyArray<Session.ID>,
    own: Option.Option<Hand>,
  ) => Effect.Effect<ReadonlyMap<Session.ID, ChatHand>>
  // oxlint-disable-next-line ren/no-comments -- In the transaction of a brain's start or wake: a chat that has no machine yet takes its template's newest version. A chat that has one keeps it, because the machine itself moves to the newest version with its files.
  readonly updateVersions: (
    transaction: Database.Transaction,
    brainId: Brain.ID,
  ) => Effect.Effect<void, EffectDrizzleQueryError>
  // oxlint-disable-next-line ren/no-comments -- `unreachable` when the brain could not reach the session's hand at its last URL; Ren checks that machine first. `features` is what the code that asks now understands, not what an earlier code of the brain said.
  readonly access: (
    subject: Caller,
    own: Effect.Effect<Hand, NotFound | Starting>,
    options?: { readonly unreachable?: boolean; readonly features?: ReadonlyArray<string> },
  ) => Effect.Effect<Hand.Access, NotFound | Unavailable | Offline | Starting | Moving | GenerationRetiredError>
  // oxlint-disable-next-line ren/no-comments -- Takes a place for a chat that moves to a machine of this template, or with null to Ren's standard machine. The place stays while the move goes on. None: the move ended.
  readonly reserve: (
    moveId: SessionFiles.MoveID,
    templateId: MachineTemplate.ID | null,
  ) => Effect.Effect<Option.Option<Machine.ID>, NotFound>
  // oxlint-disable-next-line ren/no-comments -- Starts or wakes the machine and gives a client to it. `Starting` until it answers.
  readonly reach: (
    chat: { readonly sessionId: Session.ID; readonly brainId: Brain.ID },
    place: Place,
  ) => Effect.Effect<Reached, NotFound | Unavailable | Offline | Starting, Scope.Scope>
  // oxlint-disable-next-line ren/no-comments -- Ends every command and call of the brain on that machine, and refuses each token that it got until now.
  readonly stopCaller: (place: EarlierMachine, brainId: Brain.ID) => Effect.Effect<void, Unreachable>
  // oxlint-disable-next-line ren/no-comments -- Renew only held reservations. An expired one is taken again only at the chat's next access, when the machine has room.
  readonly renew: (sessionIds: ReadonlyArray<Session.ID>) => Effect.Effect<void, MachineRows.Contended>
  // oxlint-disable-next-line ren/no-comments -- The name and the state of a chat's hand, from Ren's rows only: it starts and wakes nothing.
  readonly describe: (sessionId: Session.ID, ownMachine: Option.Option<Machine.ID>) => Effect.Effect<SessionHand.Info>
  readonly retry: (sessionId: Session.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Moves the work of a chat again that an earlier machine still keeps. False: there is none, or the chat works now and would lose what it writes.
  readonly retryWork: (sessionId: Session.ID) => Effect.Effect<boolean>
  readonly keepAwake: (sessionIds: ReadonlyArray<Session.ID>, lastProgressAt: Date) => Effect.Effect<void>
  readonly refreshNetworks: (spaceId: Space.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- The hosts that the machines of these chats' templates, and of the space's default, answer on. A brain with a host list must reach them.
  readonly handHosts: (brainId: Brain.ID, spaceId: Space.ID) => Effect.Effect<ReadonlyArray<string>>
  // oxlint-disable-next-line ren/no-comments -- Daily: destroys each hand machine that no chat has a reservation on and that runs no work, with its files. Then destroys the hand machines that no row knows at their generation: a row that is gone or replaced, or a create that half worked.
  readonly cleanup: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- A shutdown of the space: destroys each of its hand machines with their files. Its chats keep their hands and get new machines at their next access. Returns what it could not destroy.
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

export class Unavailable extends Schema.TaggedError<Unavailable>()("Hands.Unavailable", {
  message: Schema.String,
  reason: Schema.Literals(["failed", "capacity"]),
  retryAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}

export class Starting extends Schema.TaggedError<Starting>()("Hands.Starting", {
  message: Schema.String,
  since: Schema.DateTimeUtc,
}) {}

export class Unreachable extends Schema.TaggedError<Unreachable>()("Hands.Unreachable", { message: Schema.String }) {}

export class Moving extends Schema.TaggedError<Moving>()("Hands.Moving", { message: Schema.String }) {}

// oxlint-disable-next-line ren/no-comments -- From the stop of a chat until its switch, no brain reaches a hand of the chat, so nothing writes to files that are being copied.
const stoppedSteps = ["stop", "pack", "unpack", "switch"] as const

// oxlint-disable-next-line ren/no-comments -- An access waits this long for a hand's machine, under the 10 s for which Ren's server keeps a quiet connection (server main.ts, idleTimeout). A hand that takes longer answers Starting, and the brain asks again.
export const startingAfter = Duration.seconds(5)

const sweepEvery = Duration.seconds(30)

const refusedWithin = Duration.seconds(3)

// oxlint-disable-next-line ren/no-comments -- How long a chat keeps its reservation on a hand machine after its last turn or file request.
export const reservation = Duration.days(14)

// oxlint-disable-next-line ren/no-comments -- How long a chat waits for its device to come back and then goes on by itself.
export const waitsFor = Duration.hours(24)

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
const spaces = Database.Schema.space
const moves = Database.Schema.session_move

const isHand = eq(table.kind, "hand")

// oxlint-disable-next-line ren/no-comments -- Only a person's own device is a hand of no space. Ren never deletes one.
const isInSpace = isNotNull(table.space_id)

const current = sql`${sessions.state} = 'current'`

// oxlint-disable-next-line ren/no-comments -- A move that did not fail holds a place on the machine that it goes to.
const isMoving = isNull(moves.failed_at)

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
  Machine.Ability.sessionFiles,
  ...(canMount ? [Machine.Ability.drivesMount] : []),
]

const ownHandOf = (
  own: Option.Option<Hand>,
  chat: { readonly sessionId: Session.ID; readonly chosenAt: Date },
): ChatHand => ({
  placement: "colocated",
  name: "Space device",
  canGetKeys: true,
  ...Option.match(own, {
    onNone: () => ({
      machineId: null,
      generation: null,
      folder: null,
      status: "starting",
      changedAt: chat.chosenAt,
      capability: Option.none(),
    }),
    onSome: (hand) => ({
      machineId: Machine.ofBrain(hand.brainId),
      generation: hand.generation,
      folder: handDirectory(hand, chat.sessionId),
      status: "ready",
      changedAt: hand.readySince,
      capability: Option.some({ canMount: hand.canMount, egress: hand.egress }),
    }),
  }),
})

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
          const moving = yield* transaction
            .select({ id: moves.id })
            .from(moves)
            .where(and(eq(moves.session_id, caller.sessionId), isMoving, inArray(moves.step, stoppedSteps)))
          if (moving.length > 0) return yield* new Moving({ message: "This chat is moving to another device." })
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

    const standard = registry.standardHand

    // oxlint-disable-next-line ren/no-comments -- What runs a chat's hand in the cloud. A chat on Ren's standard machine keeps the provider of that machine when the deployment names another one first.
    const cloudProviderOf = (row: {
      readonly placement: MachineProviderSchema.Placement
      readonly template: string | null
      readonly machine: Pick<typeof table.$inferSelect, "provider"> | null
    }) =>
      row.placement === "standard"
        ? Option.orElse(handOf(row.machine?.provider ?? null), () => standard)
        : handOf(row.template)

    // oxlint-disable-next-line ren/no-comments -- This Ren cannot make its standard machine, and the chat never had one: the chat has no hand, and nothing was removed.
    const isUnmade = (row: {
      readonly placement: MachineProviderSchema.Placement
      readonly machine: Pick<typeof table.$inferSelect, "provider"> | null
    }) => row.placement === "standard" && !row.machine && Option.isNone(standard)

    const cannotMake = (sessionId: Session.ID, row: Parameters<typeof isUnmade>[0]) =>
      new NotFound({
        reason: isUnmade(row) ? "noHand" : "typeRemoved",
        message:
          row.placement === "standard"
            ? StandardHand.missing
            : `Session ${sessionId} has no environment template this Ren can run`,
      })

    // oxlint-disable-next-line ren/no-comments -- A standard machine has no template row to lock. Every assign and cleanup of the standard machines of a space takes this lock first.
    const lockStandard = (transaction: Database.Transaction, spaceId: Space.ID) =>
      transaction.execute(sql`select pg_advisory_xact_lock(hashtext('hands.standard'), hashtext(${spaceId}))`)

    interface PlacedChat {
      readonly sessionId: Session.ID
      readonly organizationId: Auth.OrganizationID
      readonly spaceId: Space.ID
      readonly machineId: Machine.ID | null
      readonly isHeld: boolean
    }

    // oxlint-disable-next-line ren/no-comments -- Where a chat can get a machine: the machines that fit, how many chats share one, and the row of a new one.
    const standardSlot = Effect.fnUntraced(function* (transaction: Database.Transaction, chat: PlacedChat) {
      if (Option.isNone(standard)) return yield* new NotFound({ reason: "typeRemoved", message: StandardHand.missing })
      const provider = standard.value.id
      yield* lockStandard(transaction, chat.spaceId)
      const known = Machines.hands(registry).map((each) => each.id)
      return {
        machines: and(
          isNull(table.template_id),
          or(
            eq(table.provider, provider),
            chat.machineId ? and(eq(table.id, chat.machineId), inArray(table.provider, known)) : undefined,
          ),
        ),
        sessionsPerMachine: MachineTemplate.defaultSessionsPerMachine,
        values: { provider, template_id: null, target: null },
      }
    })

    const templateSlot = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      chat: PlacedChat,
      templateId: MachineTemplate.ID,
    ) {
      const template = (yield* transaction
        .select()
        .from(templates)
        .where(and(eq(templates.id, templateId), isAvailable(chat.organizationId)))
        .for("update", { of: templates })).at(0)
      if (!template)
        return yield* new NotFound({
          reason: "typeRemoved",
          message: `The environment template of session ${chat.sessionId} is archived`,
        })
      return {
        machines: eq(table.template_id, template.id),
        sessionsPerMachine: template.sessions_per_machine,
        values: {
          provider: template.provider,
          template_id: template.id,
          target: {
            machineTemplateId: template.id,
            image: template.image,
            config: template.image_config ?? template.config,
            system: template.image_system,
          },
        },
      }
    })

    // oxlint-disable-next-line ren/no-comments -- The lock of the slot orders every assign and cleanup of its machines, on every Ren: two chats never take the last place at once. A chat keeps its machine while it holds its place there, also when the template now allows fewer chats per machine; with an expired one, only while the machine has room. No template: Ren's standard machine.
    const placeOn = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      chat: PlacedChat,
      templateId: MachineTemplate.ID | null,
      at: Date,
    ) {
      const slot = yield* templateId ? templateSlot(transaction, chat, templateId) : standardSlot(transaction, chat)
      // oxlint-disable-next-line ren/no-comments -- The machines that fit the chat in its space, oldest first, with the places that other chats hold on each now, or that a move keeps for them.
      const held = alias(sessions, "held")
      const arriving = alias(moves, "arriving")
      const machines = yield* transaction
        .select({
          id: table.id,
          provider: table.provider,
          held: sql<number>`(${transaction
            .select({ count: count() })
            .from(held)
            .where(
              and(eq(held.machine_id, table.id), gt(held.reserved_until, at), ne(held.session_id, chat.sessionId)),
            )}) + (${transaction
            .select({ count: count() })
            .from(arriving)
            .where(
              and(
                eq(arriving.to_machine_id, table.id),
                isNull(arriving.failed_at),
                ne(arriving.session_id, chat.sessionId),
              ),
            )})`.mapWith(Number),
        })
        .from(table)
        .where(and(isHand, slot.machines, eq(table.space_id, chat.spaceId)))
        .orderBy(asc(table.created_at))
      const hasRoom = (machine: { readonly held: number }) => machine.held < slot.sessionsPerMachine
      const assigned = machines.find((machine) => machine.id === chat.machineId)
      const kept = assigned && (chat.isHeld || hasRoom(assigned)) ? assigned : machines.find(hasRoom)
      if (kept) return { machineId: kept.id, provider: kept.provider }
      const machineId = Machine.ID.create()
      yield* transaction.insert(table).values({
        id: machineId,
        kind: "hand",
        organization_id: chat.organizationId,
        space_id: chat.spaceId,
        ...slot.values,
      })
      return { machineId, provider: slot.values.provider }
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
              placement: sessions.placement,
              machineTemplateId: sessions.template_id,
              machineId: sessions.machine_id,
              reservedUntil: sessions.reserved_until,
              isWorkPending: sessions.is_work_pending,
              template: templates.provider,
              machine: { provider: table.provider },
            })
            .from(sessions)
            .innerJoin(chats, eq(chats.id, sessions.session_id))
            .leftJoin(templates, eq(templates.id, sessions.template_id))
            .leftJoin(table, eq(table.id, sessions.machine_id))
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
          if (!session || (!session.machineTemplateId && session.placement !== "standard"))
            return yield* new NotFound({ reason: "noHand", message: `Session ${subject.sessionId} has no environment` })
          const known = cloudProviderOf(session)
          if (Option.isNone(known)) return yield* cannotMake(subject.sessionId, session)
          // oxlint-disable-next-line ren/no-comments -- Its files are on the way to this machine, also when its template has a newer version now.
          const waitsOn = session.isWorkPending ? session.machineId : null
          const placed = waitsOn
            ? { machineId: waitsOn, provider: known.value.id }
            : yield* placeOn(
                transaction,
                {
                  ...subject,
                  spaceId: session.spaceId,
                  machineId: session.machineId,
                  isHeld: Boolean(session.reservedUntil && session.reservedUntil > at),
                },
                session.machineTemplateId,
                at,
              )
          const provider = handOf(placed.provider)
          if (Option.isNone(provider)) return yield* cannotMake(subject.sessionId, session)
          yield* transaction
            .update(sessions)
            .set({
              machine_id: placed.machineId,
              target: sql`(select ${table.target} from ${table} where ${table.id} = ${placed.machineId})`,
              reserved_until: MachineLifecycle.later(at, reservation),
            })
            .where(and(eq(sessions.session_id, subject.sessionId), current))
          return { machineId: placed.machineId, provider: provider.value }
        }),
      )
    }, Observability.Trace.handAssign)

    const http = yield* HttpClient.HttpClient
    const code = yield* Bundles.Service
    const network = yield* MachineNetwork.Service
    const renUrl = yield* Deployment.renUrl

    type Row = Omit<typeof table.$inferSelect, "space_id"> & { readonly space_id: Space.ID }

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
      return {
        ...found,
        space_id: found.space_id,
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

    // oxlint-disable-next-line ren/no-comments -- A hand's machine follows its template: at its wake it runs the steps of what the template added, or a new one replaces it. A template whose first image is not built yet gives the provider's own. A standard machine has no template, and keeps the image that it was made with.
    const desiredSetupOf = Effect.fnUntraced(function* (row: Row) {
      if (!row.template_id)
        return {
          config: {},
          image: Option.none(),
          ...(row.binding && row.image && { system: row.image }),
          hosts: Option.none(),
        } satisfies MachineLifecycle.DesiredSetup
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

    // oxlint-disable-next-line ren/no-comments -- Ren calls a hand in the name of a brain at its current generation, after the second in which its last one retired. Such a token lives a few minutes, and only Ren has it.
    const callToken = Effect.fnUntraced(function* (
      brainId: Brain.ID,
      machine: Machine.ID,
      target: Pick<Target, "hasOldId" | "generation"> & Partial<Pick<EarlierMachine, "refusedUntil">>,
    ) {
      const calling = (yield* database.db
        .select({
          generation: table.generation,
          refusedUntil: sql<number | null>`ceil(extract(epoch from ${table.retired_at}))`.mapWith(Number),
        })
        .from(table)
        .where(eq(table.id, Machine.ofBrain(brainId)))
        .pipe(Effect.orDie)).at(0)
      if (!calling) return yield* Effect.die(new Error(`Brain ${brainId} does not exist`))
      const now = Math.floor((yield* Clock.currentTimeMillis) / 1000)
      const claims = {
        machine,
        generation: target.generation,
        brain: brainId,
        brainGeneration: calling.generation,
        iat: Math.max(now, Math.max(calling.refusedUntil ?? 0, target.refusedUntil ?? 0) + 1),
        exp: now + Math.floor(Duration.toSeconds(lifetime)),
      }
      return yield* signer
        .sign("hand", target.hasOldId ? HandToken.oldPayload(claims) : HandToken.payload(claims))
        .pipe(Effect.orDie)
    })

    // oxlint-disable-next-line ren/no-comments -- A machine that a chat goes to has no chat of its own until the switch, so the chat that moves there counts too.
    const helloToken = Effect.fnUntraced(function* (target: Target) {
      const caller = (yield* database.db
        .select({ brainId: chats.brain_id })
        .from(chats)
        .leftJoin(sessions, and(eq(sessions.session_id, chats.id), current))
        .leftJoin(moves, and(eq(moves.session_id, chats.id), isMoving))
        .where(or(eq(sessions.machine_id, target.machineId), eq(moves.to_machine_id, target.machineId)))
        .limit(1)
        .pipe(Effect.orDie)).at(0)
      if (!caller) return yield* new MachineProvider.Failed({ message: "The hand no longer has a session" })
      return yield* callToken(caller.brainId, target.machineId, target)
    })

    const helloOf = Effect.fn("Hands.helloOf")(function* (target: Target, within: Duration.Duration) {
      const unreachable = new MachineLifecycle.Unreachable({
        message: `The executor did not authenticate this generation within ${Duration.format(within)}`,
      })
      // oxlint-disable-next-line ren/no-comments -- Each try signs again: a brain that was replaced meanwhile has a newer generation, and the hand refuses the older one.
      const hello = yield* Effect.gen(function* () {
        const token = yield* helloToken(target)
        const client = yield* HandClient.make({
          url: new URL(target.url),
          token: Effect.succeed(token),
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
            yield* PendingWork.follow(transaction, { machineId: row.id }, row, change.values)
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
      hasWork: (machineId) => PendingWork.hasChats(database, { machineId }),
      moveWork: (row, previous) =>
        DurableRunner.ensure(PendingWork.MoveRun, PendingWork.payloadOf(row, previous)).pipe(
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        ),
      remove: (life, machine) => MachineRemoval.destroy(database, life, machine),
      providerNamed: (id) => registry.get(id).pipe(Effect.orDie),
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

    // oxlint-disable-next-line ren/no-comments -- Deletes each hand machine where `where` holds, under the lock that an assign takes, so a chat that takes a reservation meanwhile keeps its machine. Then destroys it with its files. Returns what it could not destroy; the daily cleanup tries again.
    const remove = Effect.fnUntraced(function* (
      where: SQL | undefined,
      options: { readonly isShutdown?: boolean } = {},
    ) {
      const found = yield* database.db
        .select({
          id: table.id,
          templateId: table.template_id,
          spaceId: table.space_id,
          provider: table.provider,
          binding: table.binding,
        })
        .from(table)
        .where(and(isHand, isInSpace, where))
        .pipe(Effect.orDie)
      // oxlint-disable-next-line ren/no-comments -- The row is all that Ren knows of such a machine, so it stays until the provider is back.
      const kept = found.filter((machine) => machine.binding && Option.isNone(handOf(machine.provider)))
      const removable = found.filter((machine) => !kept.includes(machine))
      const removed = yield* Effect.forEach(removable, (machine) =>
        MachineRows.transaction(database, (transaction) =>
          Effect.gen(function* () {
            if (machine.templateId)
              yield* transaction
                .select({ id: templates.id })
                .from(templates)
                .where(eq(templates.id, machine.templateId))
                .for("update")
            else if (machine.spaceId) yield* lockStandard(transaction, machine.spaceId)
            return yield* MachineRemoval.forget(transaction, machine.id, options)
          }),
        ),
      )
      const problems = yield* Effect.forEach(
        removed.flatMap((machine) => (machine ? [machine] : [])),
        Effect.fnUntraced(function* (machine) {
          const id = MachineRows.workloadId(machine)
          yield* machineEgress.retire({ kind: "hand", id, generation: machine.generation })
          const instances = [
            ...(machine.binding
              ? [{ provider: machine.provider, binding: machine.binding, generation: machine.generation }]
              : []),
            ...(machine.previous ? [machine.previous] : []),
            ...machine.kept,
          ]
          return (yield* Effect.forEach(instances, (instance) => {
            const provider = handOf(instance.provider)
            if (Option.isNone(provider) || provider.value.life._tag !== "Managed") return Effect.succeed([])
            const { binding, generation } = instance
            return MachineRemoval.destroy(
              database,
              provider.value.life,
              { kind: "hand", id, generation, binding },
              options,
            ).pipe(
              Effect.as([]),
              Effect.catch((error) =>
                Effect.succeed([`Hand machine ${machine.id} was not destroyed: ${error.message}`]),
              ),
            )
          })).flat()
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

    const refuseToken = (target: Pick<Target, "machineId" | "generation">) =>
      Clock.currentTimeMillis.pipe(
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

    // oxlint-disable-next-line ren/no-comments -- An executor from before this call cannot refuse: its brain has no token for that generation after 15 minutes.
    const stopCaller = Effect.fn("Hands.stopCaller")(function* (place: EarlierMachine, brainId: Brain.ID) {
      yield* HandClient.make({ url: new URL(place.url), token: refuseToken(place) }).pipe(
        Effect.flatMap((executor) => executor["executor.refuseBrain"]({ brain: brainId, before: place.refusedUntil })),
        Effect.catchTag("UnauthorizedError", () =>
          Effect.logWarning(`The old machine of ${place.machineId} cannot refuse the brain ${brainId}`),
        ),
        Effect.mapError((error) => new Unreachable({ message: error.message })),
        Effect.scoped,
        Effect.provideService(HttpClient.HttpClient, http),
      )
    })

    // oxlint-disable-next-line ren/no-comments -- A retired brain can hold a token of this hand for some minutes more. The hand refuses it before Ren gives anyone a new token, so two generations never work there at once. An executor from before this call answers 401 to it and takes the token of a chat: it keeps the old brain until its token ends. One that takes no token at all, such as after a change of the keys, confirmed nothing.
    const refuseRetired = Effect.fnUntraced(function* (target: Target) {
      const open =
        (yield* database.db
          .select({ refusals: table.refusals })
          .from(table)
          .where(eq(table.id, target.machineId))
          .pipe(Effect.orDie)).at(0)?.refusals ?? []
      if (open.length === 0) return
      yield* Effect.scoped(
        Effect.gen(function* () {
          const executor = yield* HandClient.make({ url: new URL(target.url), token: refuseToken(target) })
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
    const devicesOf = Effect.fnUntraced(function* (sessionIds: ReadonlyArray<Session.ID>) {
      const since = DateTime.toDateUtc(DateTime.subtractDuration(yield* DateTime.now, waitsFor))
      return yield* database.db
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
          waitingSince: sessions.waiting_since,
          keepsCopies: devices.keeps_checkpoints,
        })
        .from(sessions)
        .innerJoin(chats, eq(chats.id, sessions.session_id))
        .innerJoin(devices, eq(devices.id, sessions.device_id))
        .innerJoin(table, eq(table.id, devices.machine_id))
        .leftJoin(
          allowed,
          and(
            eq(allowed.device_id, devices.id),
            eq(allowed.space_id, chats.space_id),
            eq(devices.organization_id, chats.organization_id),
            SpaceQueries.isOwnerMember,
          ),
        )
        .where(and(current, eq(sessions.placement, "device"), inArray(sessions.session_id, [...sessionIds])))
        .pipe(
          Effect.orDie,
          Effect.map((rows) =>
            rows.map((row) => Object.assign(row, { isWaiting: Boolean(row.waitingSince && row.waitingSince > since) })),
          ),
        )
    })

    type OnDevice = Effect.Success<ReturnType<typeof devicesOf>>[number]

    const folderOf = (device: OnDevice) => device.folder ?? (device.root ? `${device.root}/${device.sessionId}` : null)

    const deviceStatus = (device: OnDevice): SessionHand.Status => {
      if (device.isRemoved) return { status: "removed", reason: "device" }
      if (!device.isAllowed) return { status: "removed", reason: "space" }
      if (device.phase === "ready") return { status: "ready" }
      return {
        status: "offline",
        since: DateTime.fromDateUnsafe(device.offlineSince ?? device.changedAt),
        isWaiting: device.isWaiting,
      }
    }

    const handOnDevice = (device: OnDevice): ChatHand => ({
      placement: "device",
      name: device.name,
      canGetKeys: false,
      machineId: device.machineId,
      generation: device.generation,
      folder: folderOf(device),
      status: deviceStatus(device).status,
      changedAt: device.changedAt,
      capability: Option.some({ canMount: false, egress: false }),
    })

    // oxlint-disable-next-line ren/no-comments -- The chat's files are still on the way to this machine. Asking for it puts the chat in front of the others.
    const waitForWork = Effect.fnUntraced(function* (sessionId: Session.ID) {
      const at = yield* DateTime.now
      const waiting = yield* database.db
        .update(sessions)
        .set({ reserved_until: MachineLifecycle.later(DateTime.toDateUtc(at), reservation) })
        .where(and(current, eq(sessions.session_id, sessionId), sessions.is_work_pending))
        .returning({ id: sessions.id })
        .pipe(Effect.orDie)
      if (waiting.length > 0)
        return yield* new Starting({ message: "Ren moves this chat’s files to its new device.", since: at })
    })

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
              SpaceQueries.isOwnerMember,
            ),
          )
          .for("share")
          .pipe(Effect.flatMap((rows) => (rows.length > 0 ? Effect.void : Effect.fail(refused))))
      const signed = yield* signToken(
        subject,
        device.machineId,
        { hasOldId: false, generation: device.generation },
        stillAllowed,
      )
      // oxlint-disable-next-line ren/no-comments -- From here on the chat has a folder there. Until then the row names none, so a chat that ran nothing on the computer has nothing to move.
      if (!device.folder)
        yield* database.db
          .update(sessions)
          .set({ folder })
          .where(
            and(
              eq(sessions.session_id, subject.sessionId),
              current,
              eq(sessions.device_id, device.deviceId),
              isNull(sessions.folder),
            ),
          )
          .pipe(Effect.orDie)
      return {
        directory: folder,
        url: new URL(device.url),
        ...signed,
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
      own: Effect.Effect<Hand, NotFound | Starting>,
      options: { readonly unreachable?: boolean },
    ) {
      const row = (yield* database.db
        .select({ placement: sessions.placement })
        .from(sessions)
        .where(and(current, eq(sessions.session_id, subject.sessionId)))
        .pipe(Effect.orDie)).at(0)
      if (row?.placement === "colocated") {
        const hand = yield* own
        yield* waitForWork(subject.sessionId)
        return yield* ownAccess(subject, hand)
      }
      if (row?.placement === "device")
        return yield* new NotFound({
          reason: "deviceRemoved",
          message: "This chat’s device was removed from Ren.",
        })
      if (row?.placement !== "remote" && row?.placement !== "standard")
        return yield* new NotFound({ reason: "noHand", message: `Session ${subject.sessionId} has no hand` })
      const assigned = yield* assign(subject)
      // oxlint-disable-next-line ren/no-comments -- The brain could not reach this hand; a gone or frozen machine is replaced, a running one kept.
      if (options.unreachable) yield* hands.check(assigned.machineId)
      const target = yield* ready(assigned.machineId)
      // oxlint-disable-next-line ren/no-comments -- After the machine is ready: a replace that begins before that marks the chat first.
      yield* waitForWork(subject.sessionId)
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
      own: Effect.Effect<Hand, NotFound | Starting>,
      options: { readonly unreachable?: boolean; readonly features?: ReadonlyArray<string> } = {},
    ) {
      const device = (yield* devicesOf([subject.sessionId])).at(0)
      if (device) return yield* deviceAccess(subject, device, options.features ?? [])
      return yield* cloudAccess(subject, own, options)
    })

    const reserve = Effect.fn("Hands.reserve")(function* (
      moveId: SessionFiles.MoveID,
      templateId: MachineTemplate.ID | null,
    ) {
      const at = new Date(yield* Clock.currentTimeMillis)
      return yield* MachineRows.transaction(database, (transaction) =>
        Effect.gen(function* () {
          const chat = (yield* transaction
            .select({ sessionId: chats.id, organizationId: chats.organization_id, spaceId: chats.space_id })
            .from(chats)
            .innerJoin(moves, eq(moves.session_id, chats.id))
            .where(eq(moves.id, moveId))
            .for("no key update", { of: chats })).at(0)
          const move = (yield* transaction
            .select({ machineId: moves.to_machine_id, provider: table.provider })
            .from(moves)
            .leftJoin(table, eq(table.id, moves.to_machine_id))
            .where(and(eq(moves.id, moveId), isMoving))
            .for("update", { of: moves })).at(0)
          if (!chat || !move) return Option.none()
          // oxlint-disable-next-line ren/no-comments -- The machine of this type that the chat left before, where files of it can still be.
          const earlier = (yield* transaction
            .select({ machineId: sessions.machine_id })
            .from(sessions)
            .where(
              and(
                eq(sessions.session_id, chat.sessionId),
                eq(sessions.state, "leaving"),
                templateId ? eq(sessions.template_id, templateId) : eq(sessions.placement, "standard"),
                gt(sessions.reserved_until, at),
              ),
            )
            .orderBy(desc(sessions.created_at))
            .limit(1)).at(0)?.machineId
          // oxlint-disable-next-line ren/no-comments -- Or the one that still keeps work of the chat on an earlier machine. Only there can a person ask for that work again.
          const keeps = earlier
            ? undefined
            : (yield* transaction
                .select({ id: table.id })
                .from(table)
                .where(
                  and(
                    isHand,
                    templateId ? eq(table.template_id, templateId) : isNull(table.template_id),
                    eq(table.space_id, chat.spaceId),
                    sql`exists (select 1 from jsonb_array_elements(${table.kept}) earlier where earlier.value -> 'held' ? ${chat.sessionId})`,
                  ),
                )
                .limit(1)).at(0)?.id
          const before = earlier ?? keeps
          const placed = move.machineId
            ? { machineId: move.machineId, provider: move.provider }
            : yield* placeOn(
                transaction,
                { ...chat, machineId: before ?? null, isHeld: Boolean(before) },
                templateId,
                at,
              )
          if (Option.isNone(handOf(placed.provider)))
            return yield* new NotFound({
              reason: "typeRemoved",
              message: "This Ren cannot run machines of this template.",
            })
          yield* transaction.update(moves).set({ to_machine_id: placed.machineId }).where(eq(moves.id, moveId))
          return Option.some(placed.machineId)
        }),
      )
    })

    // oxlint-disable-next-line ren/no-comments -- A person's computer for a chat that works there or goes there. The folder is the one that the chat has there now, or its usual one.
    const placeOnDevice = Effect.fnUntraced(function* (sessionId: Session.ID, deviceId: Device.ID) {
      const row = (yield* database.db
        .select({
          name: devices.name,
          root: devices.root,
          folder: sessions.folder,
          machineId: table.id,
          url: table.url,
          generation: table.generation,
          phase: table.phase,
          changedAt: table.phase_since,
          offlineSince: table.offline_since,
          isRemoved: isNotNull(devices.removed_at).mapWith(Boolean),
          isAllowed: isNotNull(allowed.space_id).mapWith(Boolean),
        })
        .from(devices)
        .innerJoin(table, eq(table.id, devices.machine_id))
        .innerJoin(chats, eq(chats.id, sessionId))
        .leftJoin(sessions, and(eq(sessions.session_id, chats.id), current, eq(sessions.device_id, devices.id)))
        .leftJoin(
          allowed,
          and(
            eq(allowed.device_id, devices.id),
            eq(allowed.space_id, chats.space_id),
            eq(devices.organization_id, chats.organization_id),
            SpaceQueries.isOwnerMember,
          ),
        )
        .where(eq(devices.id, deviceId))
        .pipe(Effect.orDie)).at(0)
      if (!row || row.isRemoved)
        return yield* new NotFound({
          reason: "deviceRemoved",
          message: `${row?.name ?? "This device"} was removed from Ren.`,
        })
      if (!row.isAllowed)
        return yield* new NotFound({
          reason: "spaceRemoved",
          deviceName: row.name,
          message: `This space can no longer use ${row.name}.`,
        })
      const folder = row.folder ?? (row.root ? `${row.root}/${sessionId}` : null)
      if (row.phase !== "ready" || !row.url || !folder)
        return yield* new Offline({
          deviceName: row.name,
          since: DateTime.fromDateUnsafe(row.offlineSince ?? row.changedAt),
          message: `${row.name} is offline.`,
        })
      return {
        machineId: row.machineId,
        target: { hasOldId: false, generation: row.generation, url: row.url, egress: false },
        folder,
        canGetKeys: false,
        mustExist: Boolean(row.folder),
      }
    })

    const placeOnTemplate = Effect.fnUntraced(function* (sessionId: Session.ID, machineId: Machine.ID) {
      const row = yield* find(machineId)
      const provider = handOf(Option.getOrNull(Option.map(row, (each) => each.provider)))
      if (Option.isNone(provider))
        return yield* new NotFound({ reason: "typeRemoved", message: `The machine ${machineId} is gone.` })
      const target = yield* ready(machineId)
      yield* refuseRetired(target)
      return { machineId, target, folder: directoryOf(provider.value, sessionId), canGetKeys: true, mustExist: false }
    })

    const locate = (sessionId: Session.ID, place: Place) => {
      if ("at" in place)
        return Effect.succeed({
          machineId: place.at.machineId,
          target: { ...place.at, egress: false },
          folder: `${place.at.root}/${sessionId}`,
          canGetKeys: true,
          mustExist: false,
        })
      if ("deviceId" in place) return placeOnDevice(sessionId, place.deviceId)
      if ("machineId" in place) return placeOnTemplate(sessionId, place.machineId)
      return Effect.succeed({
        machineId: Machine.ofBrain(place.own.brainId),
        target: { ...place.own, url: place.own.renUrl },
        folder: handDirectory(place.own, sessionId),
        canGetKeys: true,
        mustExist: false,
      })
    }

    const reach = Effect.fn("Hands.reach")(function* (
      chat: { readonly sessionId: Session.ID; readonly brainId: Brain.ID },
      place: Place,
    ) {
      const found = yield* locate(chat.sessionId, place)
      const client = yield* HandClient.make({
        url: new URL(found.target.url),
        token: callToken(chat.brainId, found.machineId, found.target),
      }).pipe(Effect.provideService(HttpClient.HttpClient, http))
      return {
        client,
        folder: found.folder,
        egress: found.target.egress,
        canGetKeys: found.canGetKeys,
        mustExist: found.mustExist,
        machineId: found.machineId,
        generation: found.target.generation,
      }
    })

    const cloudHandOf = (
      row: {
        readonly placement: "remote" | "standard"
        readonly sessionId: Session.ID
        readonly chosenAt: Date
        readonly name: string | null
        readonly template: string | null
        readonly machine: (Observed & Pick<typeof table.$inferSelect, "id" | "generation" | "provider">) | null
      },
      at: Date,
    ): ChatHand => {
      const provider = cloudProviderOf(row)
      return {
        placement: row.placement,
        name: row.placement === "standard" ? StandardHand.name : (row.name ?? "Removed device"),
        canGetKeys: true,
        machineId: row.machine?.id ?? null,
        generation: row.machine?.generation ?? null,
        folder: Option.getOrNull(Option.map(provider, (found) => directoryOf(found, row.sessionId))),
        status: Option.isNone(provider) ? "removed" : statusOf(row.machine ?? undefined, at).status,
        changedAt: new Date(Math.max(row.chosenAt.getTime(), row.machine?.phase_since.getTime() ?? 0)),
        capability: Option.map(provider, (found) => ({ canMount: found.canMount, egress: isBehindEgress(found) })),
      }
    }

    const cloudChoiceOf = (row: {
      readonly placement: MachineProviderSchema.Placement
      readonly templateId: MachineTemplate.ID | null
      readonly machine: Pick<typeof table.$inferSelect, "provider"> | null
    }): SessionHand.Choice | undefined => {
      if (row.placement === "standard") return isUnmade(row) ? undefined : { placement: "standard" }
      return row.placement === "remote" && row.templateId
        ? { placement: "remote", machineTemplateId: row.templateId }
        : undefined
    }

    const describeDevice = Effect.fnUntraced(function* (
      sessionId: Session.ID,
    ): Effect.fn.Return<Pick<SessionHand.Info, "hand" | "name" | "folder" | "state" | "checkpoint">> {
      const device = (yield* devicesOf([sessionId])).at(0)
      if (!device)
        return {
          hand: { placement: "none" },
          name: "Removed device",
          folder: null,
          state: { status: "removed", reason: "device" },
          checkpoint: null,
        }
      const copies = Database.Schema.session_checkpoint
      const copy = device.keepsCopies
        ? (yield* database.db
            .select({ at: copies.taken_at, failure: copies.failure })
            .from(copies)
            .innerJoin(sessions, and(eq(sessions.id, copies.hand_id), current))
            .where(eq(copies.session_id, sessionId))
            .pipe(Effect.orDie)).at(0)
        : undefined
      return {
        checkpoint: device.keepsCopies
          ? { at: copy?.at ? DateTime.fromDateUnsafe(copy.at) : null, failure: copy?.failure ?? null }
          : null,
        hand: { placement: "device", deviceId: device.deviceId },
        name: device.name,
        folder: folderOf(device),
        state: deviceStatus(device),
      }
    })

    return Service.of({
      find: Effect.fn("Hands.find")(function* (sessionIds: ReadonlyArray<Session.ID>, own: Option.Option<Hand>) {
        if (sessionIds.length === 0) return new Map<Session.ID, ChatHand>()
        const at = new Date(yield* Clock.currentTimeMillis)
        const rows = yield* database.db
          .select({
            sessionId: sessions.session_id,
            placement: sessions.placement,
            chosenAt: sessions.created_at,
            name: templates.name,
            template: templates.provider,
            machine: {
              id: table.id,
              generation: table.generation,
              provider: table.provider,
              phase: table.phase,
              phase_since: table.phase_since,
              last_active_at: table.last_active_at,
              keep_alive_until: table.keep_alive_until,
              failures: table.failures,
              retry_at: table.retry_at,
            },
          })
          .from(sessions)
          .innerJoin(chats, eq(chats.id, sessions.session_id))
          .leftJoin(
            templates,
            and(
              eq(templates.id, sessions.template_id),
              eq(templates.organization_id, chats.organization_id),
              isNull(templates.archived_at),
            ),
          )
          .leftJoin(table, eq(table.id, sessions.machine_id))
          .where(and(current, inArray(sessions.session_id, [...sessionIds])))
          .pipe(Effect.orDie)
        const onDevices = new Map((yield* devicesOf(sessionIds)).map((device) => [device.sessionId, device]))
        return new Map(
          rows.map((row): readonly [Session.ID, ChatHand] => {
            const nowhere = {
              placement: row.placement,
              canGetKeys: true,
              machineId: null,
              generation: null,
              folder: null,
              changedAt: row.chosenAt,
              capability: Option.none(),
            }
            if (row.placement === "colocated") return [row.sessionId, ownHandOf(own, row)]
            if (row.placement === "device") {
              const device = onDevices.get(row.sessionId)
              return [
                row.sessionId,
                device
                  ? handOnDevice(device)
                  : { ...nowhere, canGetKeys: false, name: "Removed device", status: "removed" },
              ]
            }
            if (row.placement === "none" || isUnmade(row))
              return [row.sessionId, { ...nowhere, name: "No device", status: "ready" }]
            return [row.sessionId, cloudHandOf({ ...row, placement: row.placement }, at)]
          }),
        )
      }),
      updateVersions: Effect.fn("Hands.updateVersions")(function* (
        transaction: Database.Transaction,
        brainId: Brain.ID,
      ) {
        // oxlint-disable-next-line ren/no-comments -- Keep retention from freeing a chat ID for another space until its hand changes commit.
        const found = yield* transaction
          .select({ id: chats.id, templateId: sessions.template_id, target: sessions.target })
          .from(chats)
          .innerJoin(
            sessions,
            and(
              eq(sessions.session_id, chats.id),
              current,
              eq(sessions.placement, "remote"),
              isNull(sessions.machine_id),
            ),
          )
          .where(eq(chats.brain_id, brainId))
          .for("key share", { of: chats })
        const byTemplate = Map.groupBy(found, (chat) => chat.templateId)
        yield* Effect.forEach(
          byTemplate,
          Effect.fnUntraced(function* ([templateId, rows]) {
            if (!templateId) return
            const version = yield* HandChoices.versionOf(transaction, templateId)
            const ids = rows.filter((row) => !Equal.equals(row.target, version)).map((row) => row.id)
            if (ids.length === 0) return
            yield* MachineRows.lockHands(transaction, ids, { noWait: true })
            yield* transaction
              .update(sessions)
              .set({ target: version })
              .where(
                and(
                  current,
                  inArray(sessions.session_id, ids),
                  eq(sessions.template_id, templateId),
                  isNull(sessions.machine_id),
                ),
              )
          }),
          { discard: true },
        )
      }),
      handHosts: Effect.fn("Hands.handHosts")(function* (brainId: Brain.ID, spaceId: Space.ID) {
        const used = yield* database.db
          .selectDistinct({ provider: templates.provider })
          .from(templates)
          .where(
            or(
              inArray(
                templates.id,
                database.db
                  .select({ id: sessions.template_id })
                  .from(sessions)
                  .innerJoin(chats, eq(chats.id, sessions.session_id))
                  .where(and(current, eq(chats.brain_id, brainId), eq(sessions.placement, "remote"))),
              ),
              inArray(
                templates.id,
                database.db.select({ id: spaces.hand_template_id }).from(spaces).where(eq(spaces.id, spaceId)),
              ),
            ),
          )
          .pipe(Effect.orDie)
        const onStandard = yield* database.db
          .selectDistinct({ provider: table.provider })
          .from(sessions)
          .innerJoin(chats, eq(chats.id, sessions.session_id))
          .leftJoin(table, eq(table.id, sessions.machine_id))
          .where(and(current, eq(chats.brain_id, brainId), eq(sessions.placement, "standard")))
          .pipe(Effect.orDie)
        const space = (yield* database.db
          .select({ provider: spaces.brain_provider, placement: spaces.hand_placement })
          .from(spaces)
          .where(eq(spaces.id, spaceId))
          .pipe(Effect.orDie)).at(0)
        const isDefaultStandard =
          space &&
          StandardHand.placementFor(StandardHand.brainKindOf(registry, space.provider), space.placement) === "standard"
        return [
          ...used.map((row) => handOf(row.provider)),
          ...onStandard.map((row) => cloudProviderOf({ placement: "standard", template: null, machine: row })),
          ...(isDefaultStandard ? [standard] : []),
        ].flatMap(Option.match({ onNone: () => [], onSome: (provider) => provider.hand.hosts }))
      }),
      access,
      reserve,
      reach,
      stopCaller,
      describe: Effect.fn("Hands.describe")(function* (
        sessionId: Session.ID,
        ownMachine: Option.Option<Machine.ID>,
      ): Effect.fn.Return<SessionHand.Info> {
        const at = new Date(yield* Clock.currentTimeMillis)
        const row = (yield* database.db
          .select({
            placement: sessions.placement,
            templateId: sessions.template_id,
            replacedName: sessions.replaced_name,
            name: templates.name,
            template: templates.provider,
            archivedAt: templates.archived_at,
            machine: table,
          })
          .from(sessions)
          .leftJoin(templates, eq(templates.id, sessions.template_id))
          .leftJoin(
            table,
            eq(
              table.id,
              Option.match(ownMachine, {
                onNone: () => sessions.machine_id,
                onSome: (id) =>
                  sql`case ${sessions.placement} when 'colocated' then ${id} else ${sessions.machine_id} end`,
              }),
            ),
          )
          .where(and(current, eq(sessions.session_id, sessionId)))
          .pipe(Effect.orDie)).at(0)
        const nowhere = { folder: null, ...(yield* MoveProgress.find(database, sessionId)), checkpoint: null }
        const none = { hand: { placement: "none" }, name: "No device", state: { status: "ready" } } as const
        if (!row) return { ...nowhere, ...none }
        const rest = { ...nowhere, ...(row.replacedName && { replacedName: row.replacedName }) }
        const state = statusOf(row.machine ?? undefined, at)
        if (row.placement === "device") return { ...rest, ...(yield* describeDevice(sessionId)) }
        const choice = cloudChoiceOf(row)
        if (choice) {
          const isRemoved = Boolean(row.archivedAt) || Option.isNone(cloudProviderOf(row))
          return {
            ...rest,
            hand: choice,
            name: choice.placement === "standard" ? StandardHand.name : (row.name ?? "Device"),
            state: isRemoved ? { status: "removed", reason: "type" } : state,
          }
        }
        if (row.placement === "colocated" && Option.isSome(ownMachine))
          return { ...rest, hand: { placement: "colocated" }, name: "Space device", state }
        return { ...rest, ...none }
      }),
      retryWork: Effect.fn("Hands.retryWork")(function* (sessionId: Session.ID) {
        const started = yield* database
          .transaction((transaction) => PendingWork.retry(transaction, sessionId))
          .pipe(Effect.orDie)
        if (Option.isNone(started)) return false
        yield* DurableRunner.ensure(PendingWork.MoveRun, started.value).pipe(
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        )
        return true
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
        return yield* remove(eq(table.space_id, spaceId), { isShutdown: true })
      }),
      cleanup: Effect.gen(function* () {
        const at = new Date(yield* Clock.currentTimeMillis)
        // oxlint-disable-next-line ren/no-comments -- Only the machines that are worth a look. MachineRemoval decides.
        const isQuiet = and(
          notExists(
            database.db
              .select({ id: sessions.session_id })
              .from(sessions)
              .where(and(eq(sessions.machine_id, table.id), gt(sessions.reserved_until, at))),
          ),
          or(isNull(table.keep_alive_until), lte(table.keep_alive_until, at)),
        )
        yield* remove(isQuiet).pipe(
          Effect.flatMap((problems) =>
            Effect.forEach(problems, (problem) => Effect.logWarning(problem), { discard: true }),
          ),
        )
        yield* MachineProvider.destroyStray(registry.providers, "hand", (life, machine) =>
          MachineRemoval.destroy(database, life, machine),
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
