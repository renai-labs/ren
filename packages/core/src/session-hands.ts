export * as SessionHands from "./session-hands.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { MachineProvider } from "@ren/schema/machine-provider"
import { MachineTemplate } from "@ren/schema/machine-template"
import type { Session } from "@ren/schema/session"
import { SessionHand } from "@ren/schema/session-hand"
import type { Space } from "@ren/schema/space"
import { and, asc, eq, isNotNull, isNull, or, sql } from "drizzle-orm"
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import { Context, DateTime, Effect, Equal, Layer, Option, Struct, type Schema } from "effect"
import type { Actor } from "./actor.js"
import { HandChoices } from "./hand-choices.js"
import { MachineRows } from "./machine-rows.js"
import { Machines } from "./machines.js"
import { Primitive } from "./primitive.js"
import { SpaceQueries } from "./space/queries.js"
import { StandardHand } from "./standard-hand.js"

type Refusal = Primitive.Invalid | Primitive.Forbidden | Primitive.Conflict

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- In the transaction that makes the chat: the hand that a person picked, or else the default of the space.
  readonly start: (
    transaction: Database.Transaction,
    chat: {
      readonly sessionId: Session.ID
      readonly organizationId: Auth.OrganizationID
      readonly spaceId: Space.ID
    },
    picked: SessionHand.Choice | undefined,
  ) => Effect.Effect<void, Refusal | EffectDrizzleQueryError>
  readonly offers: (actor: Actor.Info, spaceId: Space.ID) => Effect.Effect<ReadonlyArray<SessionHand.Offer>>
  // oxlint-disable-next-line ren/no-comments -- Changes the hand of a chat that cannot have work yet. `needsMove`: the chat can have a message, so its files must go along, and nothing changed yet. A brain that started the chat takes messages, and Ren hears of one only when the brain saves it.
  readonly set: (
    sessionId: Session.ID,
    hand: SessionHand.Choice,
  ) => Effect.Effect<"done" | "needsMove", Primitive.NotFound | Refusal>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SessionHands") {}

const names = { colocated: "Space device", standard: StandardHand.name, none: "No device" } as const

const templates = Database.Schema.machine_template
const devices = Database.Schema.device
const allowed = Database.Schema.device_space
const machines = Database.Schema.machine
const chats = Database.Schema.agent_session
const hands = Database.Schema.session_hand
const spaces = Database.Schema.space
const users = Database.Schema.user
const messages = Database.Schema.opencode_message
const inbox = Database.Schema.opencode_inbox

const current = eq(hands.state, "current")

export const choiceOf = (row: {
  readonly placement: MachineProvider.Placement
  readonly templateId: MachineTemplate.ID | null
  readonly deviceId: typeof devices.$inferSelect.id | null
}): SessionHand.Choice | undefined => {
  if (row.placement === "remote")
    return row.templateId ? { placement: "remote", machineTemplateId: row.templateId } : undefined
  if (row.placement === "device") return row.deviceId ? { placement: "device", deviceId: row.deviceId } : undefined
  return { placement: row.placement }
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const registry = yield* Machines.Registry

    return Service.of({
      start: Effect.fn("SessionHands.start")(function* (transaction, chat, picked) {
        const hand = yield* HandChoices.defaultOf(registry, transaction, chat.spaceId)
        if (picked && !Equal.equals(picked, hand)) yield* HandChoices.checkPick(registry, transaction, chat, picked)
        yield* HandChoices.give(transaction, [chat.sessionId], picked ?? hand)
      }),
      offers: Effect.fn("SessionHands.offers")(function* (actor, spaceId) {
        const found = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const space = yield* HandChoices.spaceOf(transaction, spaceId)
            const built = yield* transaction
              .select({
                id: templates.id,
                name: templates.name,
                provider: templates.provider,
                config: templates.config,
                imageConfig: templates.image_config,
                sessionsPerMachine: templates.sessions_per_machine,
              })
              .from(templates)
              .where(
                and(
                  eq(templates.organization_id, actor.organizationId),
                  isNull(templates.archived_at),
                  or(isNotNull(templates.image), eq(templates.build_status, "ready")),
                ),
              )
              .orderBy(asc(templates.name), asc(templates.id))
            const shared = yield* transaction
              .select({
                id: devices.id,
                name: devices.name,
                os: devices.os,
                arch: devices.arch,
                ownerId: devices.owner_user_id,
                ownerName: users.name,
                phase: machines.phase,
                offlineSince: machines.offline_since,
                connection: devices.connection_id,
              })
              .from(devices)
              .innerJoin(allowed, and(eq(allowed.device_id, devices.id), eq(allowed.space_id, spaceId)))
              .innerJoin(machines, eq(machines.id, devices.machine_id))
              .innerJoin(users, eq(users.id, devices.owner_user_id))
              .where(and(isNull(devices.removed_at), SpaceQueries.isOwnerMember))
              .orderBy(asc(devices.name), asc(devices.id))
            const brain = (yield* transaction
              .select({ config: templates.config, imageConfig: templates.image_config })
              .from(spaces)
              .innerJoin(templates, eq(templates.id, spaces.brain_template_id))
              .where(eq(spaces.id, spaceId))).at(0)
            return {
              space,
              brain,
              built,
              shared,
              isOwnHandReady: yield* HandChoices.isOwnHandReady(transaction, spaceId),
            }
          }),
        )
        const kind = StandardHand.brainKindOf(registry, found.space.provider)
        const placements = MachineProvider.handChoices(Option.getOrElse(kind, () => "HasOwnHand" as const))
        const computerOf = (provider: string | null) =>
          (provider
            ? registry.providers.find((each) => each.id === provider)
            : Option.getOrUndefined(registry.defaultBrain)
          )?.computer
        const declaredBy = (template: { readonly config: Schema.Json; readonly imageConfig: Schema.Json | null }) =>
          MachineTemplate.platformsOf(template.imageConfig ?? template.config)
        const standing = { ownerName: null, isOnline: true, offlineSince: null }
        const built = found.built.filter((template) => Option.isSome(Machines.hand(registry, template.provider)))
        const offers: ReadonlyArray<Omit<SessionHand.Offer, "isDefault">> = [
          ...(placements.includes("colocated")
            ? [
                {
                  ...standing,
                  ...computerOf(found.space.provider),
                  ...(found.brain && declaredBy(found.brain)),
                  isOnline: found.isOwnHandReady,
                  hand: { placement: "colocated" as const },
                  group: "cloud" as const,
                  name: names.colocated,
                  sessionsPerMachine: null,
                },
              ]
            : []),
          ...(placements.includes("standard") && StandardHand.isAvailable(registry)
            ? [
                {
                  ...standing,
                  ...Option.getOrUndefined(registry.standardHand)?.computer,
                  hand: { placement: "standard" as const },
                  group: "cloud" as const,
                  name: names.standard,
                  sessionsPerMachine: null,
                },
              ]
            : []),
          ...built.map((template) =>
            Struct.assign(standing, {
              ...computerOf(template.provider),
              ...declaredBy(template),
              hand: { placement: "remote" as const, machineTemplateId: template.id },
              group: "cloud" as const,
              name: template.name,
              sessionsPerMachine: template.sessionsPerMachine,
            }),
          ),
          ...found.shared.map((device) => {
            const isOwn = device.ownerId === actor.userId
            return {
              hand: { placement: "device" as const, deviceId: device.id },
              group: isOwn ? ("own" as const) : ("shared" as const),
              name: device.name,
              os: device.os,
              arch: device.arch,
              ownerName: isOwn ? null : device.ownerName,
              isOnline: device.phase !== "offline",
              offlineSince:
                device.phase === "offline" && device.connection && device.offlineSince
                  ? DateTime.makeUnsafe(device.offlineSince)
                  : null,
              sessionsPerMachine: null,
            }
          }),
          ...(placements.includes("none")
            ? [
                {
                  ...standing,
                  hand: { placement: "none" as const },
                  group: "none" as const,
                  name: names.none,
                  sessionsPerMachine: null,
                },
              ]
            : []),
        ]
        const chosen = SpaceQueries.defaultHand(found.space, kind)
        return offers
          .map((offer) => Object.assign(offer, { isDefault: Equal.equals(offer.hand, chosen) }))
          .filter((offer) => offer.isDefault || Option.isSome(kind))
      }),
      set: Effect.fn("SessionHands.set")(function* (sessionId, hand) {
        return yield* MachineRows.writeHands(database, (transaction) =>
          Effect.gen(function* () {
            const session = (yield* transaction
              .select({
                organizationId: chats.organization_id,
                spaceId: chats.space_id,
                canHaveWork: sql<boolean>`(${chats.started_at} is not null
                  or ${chats.start_input} -> 'initialMessage' is not null
                  or exists (select 1 from ${messages} where ${messages.session_id} = ${chats.id})
                  or exists (select 1 from ${inbox} where ${inbox.session_id} = ${chats.id}))`,
              })
              .from(chats)
              .where(eq(chats.id, sessionId))
              .for("no key update")).at(0)
            if (!session) return yield* new Primitive.NotFound({ message: "Session not found." })
            const before = (yield* transaction
              .select({ placement: hands.placement, templateId: hands.template_id, deviceId: hands.device_id })
              .from(hands)
              .where(and(eq(hands.session_id, sessionId), current))).at(0)
            const isSame = before && Equal.equals(choiceOf(before), hand)
            if (!isSame) yield* HandChoices.checkPick(registry, transaction, session, hand)
            // oxlint-disable-next-line ren/no-comments -- Also for the hand that it has: that choice ends a move that goes on.
            if (session.canHaveWork) return "needsMove" as const
            if (isSame) return "done" as const
            yield* transaction.delete(hands).where(and(eq(hands.session_id, sessionId), current))
            yield* HandChoices.give(transaction, [sessionId], hand)
            return "done" as const
          }),
        ).pipe(
          Effect.catchTag("MachineRows.Contended", (error) =>
            Effect.fail(new Primitive.Conflict({ message: error.message })),
          ),
        )
      }),
    })
  }),
)
