export * as SessionHands from "./session-hands.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { MachineProvider } from "@ren/schema/machine-provider"
import type { Session } from "@ren/schema/session"
import { SessionHand } from "@ren/schema/session-hand"
import type { Space } from "@ren/schema/space"
import { and, asc, eq, isNotNull, isNull, or } from "drizzle-orm"
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import { Context, DateTime, Effect, Equal, Layer, Option } from "effect"
import type { Actor } from "./actor.js"
import { HandChoices } from "./hand-choices.js"
import { Machines } from "./machines.js"
import { Primitive } from "./primitive.js"
import { SpaceQueries } from "./space/queries.js"
import { StandardHand } from "./standard-hand.js"

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- In the transaction that makes the chat: gives it the default of its space. A server from before each chat had its own hand gives every chat of a brain that default at the brain's wake, so another hand would lose its files while one still runs. So Ren refuses it.
  readonly start: (
    transaction: Database.Transaction,
    chat: {
      readonly sessionId: Session.ID
      readonly organizationId: Auth.OrganizationID
      readonly spaceId: Space.ID
    },
    picked: SessionHand.Choice | undefined,
  ) => Effect.Effect<void, Primitive.Invalid | EffectDrizzleQueryError>
  readonly offers: (actor: Actor.Info, spaceId: Space.ID) => Effect.Effect<ReadonlyArray<SessionHand.Offer>>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SessionHands") {}

const names = { colocated: "Space device", standard: "Ren cloud device", none: "No device" } as const

const templates = Database.Schema.machine_template
const devices = Database.Schema.device
const allowed = Database.Schema.device_space
const machines = Database.Schema.machine
const users = Database.Schema.user

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const registry = yield* Machines.Registry

    return Service.of({
      start: Effect.fn("SessionHands.start")(function* (transaction, chat, picked) {
        const hand = yield* HandChoices.defaultOf(registry, transaction, chat.spaceId)
        if (picked && !Equal.equals(picked, hand))
          return yield* new Primitive.Invalid({
            message: "A chat runs on the default device of its space. Another device for one chat does not work yet.",
            field: "hand",
          })
        yield* HandChoices.give(transaction, [chat.sessionId], hand)
      }),
      offers: Effect.fn("SessionHands.offers")(function* (actor, spaceId) {
        const found = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const space = yield* HandChoices.spaceOf(transaction, spaceId)
            const built = yield* transaction
              .select({
                id: templates.id,
                name: templates.name,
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
                ownerId: devices.owner_user_id,
                ownerName: users.name,
                phase: machines.phase,
                offlineSince: machines.offline_since,
              })
              .from(devices)
              .innerJoin(allowed, and(eq(allowed.device_id, devices.id), eq(allowed.space_id, spaceId)))
              .innerJoin(machines, eq(machines.id, devices.machine_id))
              .innerJoin(users, eq(users.id, devices.owner_user_id))
              .where(and(isNull(devices.removed_at), SpaceQueries.isOwnerMember))
              .orderBy(asc(devices.name), asc(devices.id))
            return { space, built, shared }
          }),
        )
        const kind = StandardHand.brainKindOf(registry, found.space.provider)
        const placements = MachineProvider.handChoices(Option.getOrElse(kind, () => "HasOwnHand" as const))
        const standing = { ownerName: null, isOnline: true, offlineSince: null }
        const offers: ReadonlyArray<Omit<SessionHand.Offer, "isDefault">> = [
          ...(placements.includes("colocated")
            ? [
                {
                  ...standing,
                  hand: { placement: "colocated" as const },
                  group: "cloud" as const,
                  name: names.colocated,
                  sessionsPerMachine: null,
                },
              ]
            : []),
          ...found.built.map((template) => ({
            ...standing,
            hand: { placement: "remote" as const, machineTemplateId: template.id },
            group: "cloud" as const,
            name: template.name,
            sessionsPerMachine: template.sessionsPerMachine,
          })),
          ...found.shared.map((device) => {
            const isOwn = device.ownerId === actor.userId
            return {
              hand: { placement: "device" as const, deviceId: device.id },
              group: isOwn ? ("own" as const) : ("shared" as const),
              name: device.name,
              ownerName: isOwn ? null : device.ownerName,
              isOnline: device.phase !== "offline",
              offlineSince:
                device.phase === "offline" && device.offlineSince ? DateTime.makeUnsafe(device.offlineSince) : null,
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
    })
  }),
)
