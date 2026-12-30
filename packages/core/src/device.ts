export * as Device from "./device.js"

import { Database } from "@ren/db/database"
import { Device } from "@ren/schema/device"
import type { Space } from "@ren/schema/space"
import { and, asc, count, eq, inArray, isNull, notInArray, sql } from "drizzle-orm"
import { Config, Context, Effect, Layer, Option } from "effect"
import { Access } from "./access.js"
import type { Actor } from "./actor.js"
import { Deployment } from "./deployment.js"
import { DeviceLine } from "./device/line.js"
import { DevicePolicy } from "./device/policy.js"
import { DeviceQueries } from "./device/queries.js"
import { DeviceRemoval } from "./device/removal.js"
import { OAuthToken } from "./oauth-token.js"
import { Primitive } from "./primitive.js"

export interface Interface extends Primitive.Interface<typeof Device.definition> {
  // oxlint-disable-next-line ren/no-comments -- Only the page shows what the owner accepts, so only a person there adds a space or turns a switch on. An agent on the device can use the token of its owner.
  readonly update: (
    actor: Actor.Info,
    id: Device.ID,
    input: Device.UpdateInput,
    options?: { readonly isInBrowser: boolean },
  ) => Effect.Effect<Device.Info, Primitive.NotFound | Primitive.Forbidden | Primitive.Conflict | Primitive.Invalid>
  readonly authenticate: (token: string) => Effect.Effect<Option.Option<Device.ID>>
  // oxlint-disable-next-line ren/no-comments -- The person at the computer says no to the connection: the same as a removal by the owner.
  readonly leave: (id: Device.ID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Device") {}

const device = Database.Schema.device
const shared = Database.Schema.device_space
const spaces = Database.Schema.space
const members = Database.Schema.space_member
const actions = DevicePolicy.actions

const notFound = new Primitive.NotFound({ message: "Device not found." })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    const relay = yield* Deployment.deviceRelay
    const line = yield* DeviceLine.Service
    const app = (yield* Config.String("APP_URL").pipe(Effect.orDie)).replace(/\/$/u, "")

    const visibleTo = (actor: Actor.Info) =>
      DeviceQueries.inOrganization(
        actor,
        and(isNull(device.removed_at), Access.where(access.plan(actor, actions.list), DeviceQueries.facts(actor))),
      )

    const lock = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      actor: Actor.Info,
      id: Device.ID,
      action: string,
    ) {
      const row = (yield* DeviceQueries.select(transaction, actor)
        .where(DeviceQueries.inOrganization(actor, eq(device.id, id)))
        .for("update", { of: device })).at(0)
      if (!row) return yield* notFound
      const resource = DevicePolicy.resource(actor, {
        isOwner: row.isOwner,
        isSpaceMember: row.spaceIds.length > 0,
      })
      if (access.isAllowed({ actor, action, resource })) return row
      if (!access.isAllowed({ actor, action: actions.get, resource })) return yield* notFound
      return yield* new Primitive.Forbidden({ message: "Only the owner can change this device." })
    })

    const find = Effect.fnUntraced(function* (actor: Actor.Info, id: Device.ID) {
      const row = (yield* DeviceQueries.select(database.db, actor).where(eq(device.id, id)).pipe(Effect.orDie)).at(0)
      if (!row) return yield* notFound
      return DeviceQueries.toInfo(row)
    })

    // oxlint-disable-next-line ren/no-comments -- A change without the page can only take rights away from others.
    const refuseMore = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      current: typeof device.$inferSelect,
      input: Device.UpdateInput,
    ) {
      const page = `Open ${app}/settings/machines/${current.id}`
      if ((input.keepsCheckpoints && !current.keeps_checkpoints) || (input.letsAgentsMove && !current.lets_agents_move))
        return yield* new Primitive.Forbidden({
          message: `Only a person in the browser can turn this on for a device. ${page}`,
        })
      if (!input.spaceIds) return
      const allowed = new Set(
        (yield* transaction.select({ id: shared.space_id }).from(shared).where(eq(shared.device_id, current.id))).map(
          (row) => row.id,
        ),
      )
      if (input.spaceIds.some((spaceId) => !allowed.has(spaceId)))
        return yield* new Primitive.Forbidden({
          message: `Only a person in the browser can let a space use a device. ${page}`,
        })
    })

    // oxlint-disable-next-line ren/no-comments -- The memberships stay locked until the list is saved, so an owner who leaves a space at the same time does not keep sharing with it.
    const share = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      actor: Actor.Info,
      id: Device.ID,
      spaceIds: ReadonlyArray<Space.ID>,
    ) {
      const wanted = [...new Set(spaceIds)]
      const joined =
        wanted.length === 0
          ? []
          : yield* transaction
              .select({ id: spaces.id })
              .from(spaces)
              .innerJoin(members, eq(members.space_id, spaces.id))
              .where(
                and(
                  inArray(spaces.id, wanted),
                  eq(spaces.organization_id, actor.organizationId),
                  isNull(spaces.archived_at),
                  eq(members.user_id, actor.userId),
                  isNull(members.archived_at),
                ),
              )
              .for("share")
      if (joined.length !== wanted.length)
        return yield* new Primitive.Invalid({ message: "Choose spaces that you are in.", field: "spaceIds" })
      yield* DeviceRemoval.unshare(transaction, and(eq(shared.device_id, id), notInArray(shared.space_id, wanted)))
      if (wanted.length > 0)
        yield* transaction
          .insert(shared)
          .values(wanted.map((spaceId) => ({ device_id: id, space_id: spaceId })))
          .onConflictDoNothing()
    })

    return Service.of({
      list: Effect.fn("Device.list")(function* (actor: Actor.Info, input: Device.ListInput) {
        const where = and(visibleTo(actor), input.owned ? eq(device.owner_user_id, actor.userId) : undefined)
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const rows = yield* DeviceQueries.select(transaction, actor)
              .where(where)
              .orderBy(asc(device.created_at), asc(device.id))
              .limit(input.pageSize)
              .offset((input.page - 1) * input.pageSize)
            const totals = yield* transaction.select({ total: count() }).from(device).where(where)
            return {
              items: rows.map(DeviceQueries.toInfo),
              page: input.page,
              pageSize: input.pageSize,
              total: totals.at(0)?.total ?? 0,
              canConnect: Option.isSome(relay),
            }
          }),
        )
      }),
      get: Effect.fn("Device.get")(function* (actor: Actor.Info, id: string) {
        const row = (yield* DeviceQueries.select(database.db, actor)
          .where(and(visibleTo(actor), sql`${device.id} = ${id}`))
          .pipe(Effect.orDie)).at(0)
        if (!row) return yield* notFound
        return DeviceQueries.toInfo(row)
      }),
      update: Effect.fn("Device.update")(function* (
        actor: Actor.Info,
        id: Device.ID,
        input: Device.UpdateInput,
        options?: { readonly isInBrowser: boolean },
      ) {
        yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const current = (yield* lock(transaction, actor, id, actions.update)).device
            if (current.removed_at) return yield* notFound
            if (!options?.isInBrowser) yield* refuseMore(transaction, current, input)
            if (input.spaceIds) yield* share(transaction, actor, id, input.spaceIds)
            yield* transaction
              .update(device)
              .set({
                name: input.name ?? current.name,
                keeps_checkpoints: input.keepsCheckpoints ?? current.keeps_checkpoints,
                lets_agents_move: input.letsAgentsMove ?? current.lets_agents_move,
              })
              .where(eq(device.id, id))
          }),
        )
        yield* line.catchUp(id)
        return yield* find(actor, id)
      }),
      archive: Effect.fn("Device.archive")(function* (actor: Actor.Info, id: Device.ID) {
        yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* lock(transaction, actor, id, actions.archive)
            yield* DeviceRemoval.remove(transaction, eq(device.id, id))
          }),
        )
        yield* line.catchUp(id)
        return yield* find(actor, id)
      }),
      authenticate: Effect.fn("Device.authenticate")(function* (token: string) {
        const rows = yield* database.db
          .select({ id: device.id })
          .from(device)
          // oxlint-disable-next-line ren/no-comments -- A server from before devices removes a person from the organization without their devices.
          .innerJoin(
            Database.Schema.member,
            and(
              eq(Database.Schema.member.userId, device.owner_user_id),
              eq(Database.Schema.member.organizationId, device.organization_id),
            ),
          )
          .where(and(eq(device.token_hash, OAuthToken.sha256(token, "hex")), isNull(device.removed_at)))
          .pipe(Effect.orDie)
        return Option.map(Option.fromNullishOr(rows.at(0)), (row) => row.id)
      }),
      leave: Effect.fn("Device.leave")(function* (id: Device.ID) {
        yield* database.transaction((transaction) => DeviceRemoval.remove(transaction, eq(device.id, id)))
        yield* line.catchUp(id)
      }),
    })
  }),
)
