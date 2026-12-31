export * as DevicePairing from "./pairing.js"

import { Database } from "@ren/db/database"
import { Device } from "@ren/schema/device"
import { Machine } from "@ren/schema/machine"
import { and, eq, gt, isNull, lt, notExists, or, type SQL } from "drizzle-orm"
import { Clock, Config, Context, DateTime, Duration, Effect, Layer, Option, Redacted, Schema } from "effect"
import { RateLimiter } from "effect/persistence"
import { Access } from "../access.js"
import type { Actor } from "../actor.js"
import { Deployment } from "../deployment.js"
import { OAuthToken } from "../oauth-token.js"
import { Primitive } from "../primitive.js"
import { SpaceQueries } from "../space/queries.js"
import { DevicePolicy } from "./policy.js"
import { DeviceQueries } from "./queries.js"
import { DeviceRemoval } from "./removal.js"

export class Limited extends Schema.TaggedError<Limited>()("DevicePairing.Limited", {
  message: Schema.String,
  retryAfterMs: Schema.Int,
}) {}

export interface Interface {
  readonly start: (
    input: Device.StartPairingInput,
    address: Option.Option<string>,
  ) => Effect.Effect<Device.Pairing, Primitive.NotFound | Limited>
  readonly claim: (
    id: Device.PairingID,
    secret: Redacted.Redacted,
  ) => Effect.Effect<Device.Claimed, Primitive.NotFound | Limited>
  readonly find: (actor: Actor.Info, code: string) => Effect.Effect<Device.PairingRequest, Primitive.NotFound | Limited>
  readonly approve: (
    actor: Actor.Info,
    id: Device.PairingID,
    input: Omit<Device.ApproveInput, "isOwnComputer">,
  ) => Effect.Effect<Device.Info, Primitive.NotFound | Primitive.Forbidden | Primitive.Conflict>
  readonly deny: (id: Device.PairingID) => Effect.Effect<void, Primitive.NotFound>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/DevicePairing") {}

const lifetime = Duration.minutes(10)

// oxlint-disable-next-line ren/no-comments -- From the approval to the first connection. A terminal that has its token tries for as long as it is open, for example while Ren has no network.
const connectsWithin = Duration.days(1)

const window = Duration.minutes(1)

const triesPerWindow = 10

const pairing = Database.Schema.device_pairing
const device = Database.Schema.device
const spaces = Database.Schema.space

const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ"

const digits = "23456789"

const pick = (from: string) =>
  [...crypto.getRandomValues(new Uint32Array(4))].map((value) => from.charAt(value % from.length)).join("")

const random = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")

const invalid = new Primitive.NotFound({
  message: "This code is wrong or has expired. Run ren device connect again for a new one.",
})

const later = (now: number, duration: Duration.Duration) => new Date(now + Duration.toMillis(duration))

const toRequest = (row: typeof pairing.$inferSelect): Device.PairingRequest => ({
  id: row.id,
  code: row.code,
  name: row.name,
  os: row.os,
  arch: row.arch,
  address: row.address,
  expiresAt: DateTime.fromDateUnsafe(row.expires_at),
})

// oxlint-disable-next-line ren/no-comments -- A device that no terminal can finish any more: its terminal stopped before it had the token, or it never connected. A chat cannot have used it.
export const removeUnfinished = (database: Database.Interface, now: Date) => {
  const open = (client: Pick<Database.Transaction, "select">): SQL =>
    notExists(
      client
        .select({ id: pairing.id })
        .from(pairing)
        .where(and(eq(pairing.device_id, device.id), gt(pairing.expires_at, now))),
    )
  return database.transaction((transaction) =>
    DeviceRemoval.remove(
      transaction,
      and(
        isNull(device.executor_version),
        or(
          and(isNull(device.token_hash), open(transaction)),
          lt(
            device.created_at,
            DateTime.toDateUtc(DateTime.subtractDuration(DateTime.fromDateUnsafe(now), connectsWithin)),
          ),
        ),
      ),
    ),
  )
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    const relay = yield* Deployment.deviceRelay
    const app = (yield* Config.String("APP_URL").pipe(Effect.orDie)).replace(/\/$/u, "")
    const limiter = yield* RateLimiter.RateLimiter

    const countTry = (key: string) =>
      limiter.consume({ key, window, limit: triesPerWindow }).pipe(
        Effect.catch((error) =>
          error.reason._tag === "RateLimitExceeded"
            ? Effect.fail(
                new Limited({
                  message: "Too many tries. Wait a minute, then try again.",
                  retryAfterMs: Math.ceil(Duration.toMillis(error.reason.retryAfter)),
                }),
              )
            : Effect.die(error),
        ),
      )

    return Service.of({
      start: Effect.fn("DevicePairing.start")(function* (input, address) {
        if (Option.isNone(relay))
          return yield* new Primitive.NotFound({ message: "This Ren does not connect devices." })
        const now = yield* Clock.currentTimeMillis
        const expiresAt = later(now, lifetime)
        // oxlint-disable-next-line ren/no-comments -- Without an address there is no one to count for: one limit for all of them would let a stranger stop everybody.
        if (Option.isSome(address)) yield* countTry(`start:${address.value}`)
        const secret = random()
        // oxlint-disable-next-line ren/no-comments -- Two computers never wait with one code: a code that another one waits with is drawn again.
        const inserted = yield* Effect.suspend(() =>
          database.db
            .insert(pairing)
            .values({
              id: Device.PairingID.create(),
              name: input.name,
              os: input.os,
              arch: input.arch,
              code: `${pick(letters)}-${pick(digits)}`,
              secret_hash: OAuthToken.sha256(secret, "hex"),
              address: Option.getOrNull(address),
              expires_at: expiresAt,
            })
            .onConflictDoNothing()
            .returning(),
        ).pipe(Effect.orDie, Effect.repeat({ until: (rows) => rows.length > 0 }))
        const row = inserted.at(0)
        if (!row) return yield* Effect.die(new Error("The pairing was not saved"))
        return {
          id: row.id,
          code: row.code,
          secret,
          // oxlint-disable-next-line ren/no-comments -- A browser never sends the part after the # to a server, so no log has the code.
          approveUrl: `${app}/device#${row.code}`,
          expiresAt: DateTime.fromDateUnsafe(row.expires_at),
        }
      }),
      claim: Effect.fn("DevicePairing.claim")(function* (id, secret) {
        const now = yield* Clock.currentTimeMillis
        const claimed = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const row = (yield* transaction.select().from(pairing).where(eq(pairing.id, id)).for("update")).at(0)
            if (!row) return yield* invalid
            if (row.secret_hash !== OAuthToken.sha256(Redacted.value(secret), "hex")) return Option.none()
            if (row.status === "denied") return Option.some<Device.Claimed>({ status: "denied" })
            if (row.expires_at.getTime() <= now) return Option.some<Device.Claimed>({ status: "expired" })
            if (!row.device_id) return Option.some<Device.Claimed>({ status: "waiting" })
            const token = `rdt_${random()}`
            const updated = yield* transaction
              .update(device)
              .set({ token_hash: OAuthToken.sha256(token, "hex") })
              // oxlint-disable-next-line ren/no-comments -- The executor's version is there from its first connection. The secret gives no token after that.
              .where(and(eq(device.id, row.device_id), isNull(device.removed_at), isNull(device.executor_version)))
              .returning()
            const connected = updated.at(0)
            if (!connected) return Option.some<Device.Claimed>({ status: "expired" })
            const approver = (yield* transaction
              .select({
                name: Database.Schema.user.name,
                email: Database.Schema.user.email,
                organization: Database.Schema.organization.name,
              })
              .from(Database.Schema.user)
              .innerJoin(Database.Schema.organization, eq(Database.Schema.organization.id, connected.organization_id))
              .where(eq(Database.Schema.user.id, connected.owner_user_id))).at(0)
            if (!approver) return yield* Effect.die(new Error(`Device ${connected.id} has no owner`))
            return Option.some<Device.Claimed>({
              status: "approved",
              deviceId: connected.id,
              deviceToken: Redacted.make(token),
              deviceName: connected.name,
              organizationName: approver.organization,
              approvedBy: `${approver.name} (${approver.email})`,
            })
          }),
        )
        if (Option.isSome(claimed)) return claimed.value
        yield* countTry(`claim:${id}`)
        return yield* invalid
      }),
      find: Effect.fn("DevicePairing.find")(function* (actor, code) {
        const now = yield* Clock.currentTimeMillis
        yield* countTry(`find:${actor.userId}`)
        const row = (yield* database.db
          .select()
          .from(pairing)
          .where(and(eq(pairing.code, code), eq(pairing.status, "waiting"), gt(pairing.expires_at, new Date(now))))
          .pipe(Effect.orDie)).at(0)
        if (!row) return yield* invalid
        return toRequest(row)
      }),
      approve: Effect.fn("DevicePairing.approve")(function* (actor, id, input) {
        if (!access.isAllowed({ actor, action: DevicePolicy.actions.connect, resource: DevicePolicy.resource(actor) }))
          return yield* new Primitive.Forbidden({ message: "Only a person can connect a device." })
        if (input.organizationId !== actor.organizationId)
          return yield* new Primitive.Conflict({
            message: "You are in another organization now. Reload the page, then check it again.",
          })
        const now = yield* Clock.currentTimeMillis
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            if (!(yield* SpaceQueries.organizationMember(transaction, actor.organizationId, actor.userId)))
              return yield* new Primitive.Forbidden({ message: "You are not a member of this organization." })
            const row = (yield* transaction.select().from(pairing).where(eq(pairing.id, id)).for("update")).at(0)
            if (!row) return yield* invalid
            if (row.status !== "waiting")
              return yield* new Primitive.Conflict({ message: "This code was already used." })
            if (row.expires_at.getTime() <= now) return yield* invalid
            const machineId = Machine.ID.create()
            yield* transaction.insert(Database.Schema.machine).values({
              id: machineId,
              kind: "hand",
              provider: "device",
              organization_id: actor.organizationId,
              phase: "offline",
              offline_since: new Date(now),
            })
            const deviceId = Device.ID.create()
            yield* transaction.insert(device).values({
              id: deviceId,
              organization_id: actor.organizationId,
              owner_user_id: actor.userId,
              machine_id: machineId,
              name: row.name,
              os: row.os,
              arch: row.arch,
              keeps_checkpoints: input.keepsCheckpoints,
              lets_agents_move: input.letsAgentsMove,
            })
            const personal = yield* transaction
              .select({ id: spaces.id })
              .from(spaces)
              .where(
                and(
                  eq(spaces.organization_id, actor.organizationId),
                  eq(spaces.kind, "private"),
                  eq(spaces.owner_user_id, actor.userId),
                  isNull(spaces.archived_at),
                ),
              )
              .for("share")
            if (personal.length > 0)
              yield* transaction
                .insert(Database.Schema.device_space)
                .values(personal.map((space) => ({ device_id: deviceId, space_id: space.id })))
            yield* transaction
              .update(pairing)
              .set({
                status: "approved",
                device_id: deviceId,
                // oxlint-disable-next-line ren/no-comments -- An approval in the last second still reaches the terminal.
                expires_at: new Date(Math.max(row.expires_at.getTime(), later(now, window).getTime())),
              })
              .where(eq(pairing.id, id))
            const made = (yield* DeviceQueries.select(transaction, actor).where(eq(device.id, deviceId))).at(0)
            if (!made) return yield* Effect.die(new Error(`Device ${deviceId} was not saved`))
            return DeviceQueries.toInfo(made)
          }),
        )
      }),
      deny: Effect.fn("DevicePairing.deny")(function* (id) {
        const denied = yield* database.db
          .update(pairing)
          .set({ status: "denied" })
          .where(and(eq(pairing.id, id), eq(pairing.status, "waiting")))
          .returning({ id: pairing.id })
          .pipe(Effect.orDie)
        if (denied.length === 0) return yield* invalid
      }),
    })
  }),
).pipe(Layer.provide(RateLimiter.layer), Layer.provide(RateLimiter.layerStoreMemory))
