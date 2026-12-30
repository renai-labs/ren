export * as DeviceLine from "./line.js"

import { Database } from "@ren/db/database"
import { DeviceToken } from "@ren/hand-api/device-token"
import type { DeviceApi } from "@ren/hand-api/device-api"
import type { HandApi } from "@ren/hand-api/hand-api"
import type { Device } from "@ren/schema/device"
import { Identifier } from "@ren/schema/identifier"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { and, eq, exists, isNotNull, isNull, notExists, sql } from "drizzle-orm"
import { Clock, Config, Context, DateTime, Duration, Effect, Layer, Option, Redacted, Schedule, Schema } from "effect"
import { DeviceRelay } from "../device-relay.js"
import { Signer } from "../signer.js"

export class Removed extends Schema.TaggedError<Removed>()("DeviceLine.Removed", { message: Schema.String }) {}

export class TooOld extends Schema.TaggedError<TooOld>()("DeviceLine.TooOld", {
  message: Schema.String,
  minimum: Schema.String,
}) {}

export class ReportRefused extends Schema.TaggedError<ReportRefused>()("DeviceLine.ReportRefused", {
  message: Schema.String,
}) {}

export interface Interface {
  readonly connect: (
    id: Device.ID,
    input: DeviceApi.ConnectInput,
  ) => Effect.Effect<DeviceApi.Connection, Removed | TooOld>
  // oxlint-disable-next-line ren/no-comments -- Only the report of the newest connection changes something. Ren makes the ids, and a later one is greater.
  readonly report: (
    token: string,
    report: { readonly isOnline: boolean; readonly at: DateTime.Utc },
  ) => Effect.Effect<void, ReportRefused>
  // oxlint-disable-next-line ren/no-comments -- For a relay that keeps its lines in the memory of this server: after a start no device has one.
  readonly forgetLines: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Tells the relay what a removal changed. A relay that does not answer is told again later.
  readonly catchUp: (id: Device.ID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/DeviceLine") {}

export const catchUpEvery = Duration.seconds(10)

const toleranceSeconds = 60

const device = Database.Schema.device
const machine = Database.Schema.machine
const shared = Database.Schema.device_space
const hands = Database.Schema.session_hand
const chats = Database.Schema.agent_session
const brains = Database.Schema.brain

const parts = (version: string) => /^(\d+)\.(\d+)\.(\d+)$/u.exec(version)?.slice(1).map(Number)

// oxlint-disable-next-line ren/no-comments -- A version that is a hash has no order, so it is never too old.
const isBelow = (version: string, minimum: string) => {
  const [mine, least] = [parts(version), parts(minimum)]
  if (!mine || !least) return false
  const differs = mine.findIndex((part, index) => part !== least[index])
  return differs !== -1 && (mine[differs] ?? 0) < (least[differs] ?? 0)
}

const nextConnection = (last: string | null) => {
  const next = Identifier.suffix(Machine.ID.create())
  // oxlint-disable-next-line ren/no-comments -- A server whose clock went back would make a smaller id, and the relay would refuse the device until the clock caught up.
  return last && next <= last ? `${last}0` : next
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const relay = yield* DeviceRelay.Service
    const signer = yield* Signer.Service
    const minimum = yield* Config.String("MINIMUM_EXECUTOR").pipe(Config.withDefault("0.0.0"))

    // oxlint-disable-next-line ren/no-comments -- The brains with a chat on this device whose space cannot use it now. It is worked out again each time, so a space that got the device back is not refused.
    const refusals = Effect.fnUntraced(function* (
      client: Pick<Database.Transaction, "selectDistinct" | "select">,
      id: Device.ID,
    ) {
      const rows = yield* client
        .selectDistinct({
          brain: brains.id,
          before: sql<number>`ceil(extract(epoch from clock_timestamp()))`.mapWith(Number),
        })
        .from(device)
        .innerJoin(hands, eq(hands.machine_id, device.machine_id))
        .innerJoin(chats, eq(chats.id, hands.session_id))
        .innerJoin(brains, eq(brains.id, chats.brain_id))
        .where(
          and(
            eq(device.id, id),
            notExists(
              client
                .select({ id: shared.space_id })
                .from(shared)
                .where(and(eq(shared.device_id, device.id), eq(shared.space_id, brains.space_id))),
            ),
          ),
        )
      return rows satisfies ReadonlyArray<HandApi.RefuseInput>
    })

    const catchUp = Effect.fn("DeviceLine.catchUp")(function* (id: Device.ID) {
      if (Option.isNone(relay)) return
      const row = (yield* database.db
        .select({ removedAt: device.removed_at, behindSince: device.relay_behind_since })
        .from(device)
        .where(eq(device.id, id))
        .pipe(Effect.orDie)).at(0)
      if (!row?.behindSince) return
      const told = row.removedAt
        ? relay.value.disconnect(id)
        : Effect.flatMap(refusals(database.db, id).pipe(Effect.orDie), (refused) =>
            Effect.forEach(refused, (refusal) => relay.value.refuse(id, refusal), { concurrency: 4, discard: true }),
          )
      yield* told.pipe(
        Effect.andThen(
          database.db
            .update(device)
            .set({ relay_behind_since: null })
            // oxlint-disable-next-line ren/no-comments -- A removal that came meanwhile set a later time, and the relay does not know it yet.
            .where(and(eq(device.id, id), eq(device.relay_behind_since, row.behindSince)))
            .pipe(Effect.orDie),
        ),
        Effect.catchTag("DeviceRelay.Unavailable", (error) => Effect.logWarning(error.message)),
        Effect.annotateLogs({ device: id }),
      )
    })

    return Service.of({
      catchUp,
      connect: Effect.fn("DeviceLine.connect")(function* (id: Device.ID, input: DeviceApi.ConnectInput) {
        if (Option.isNone(relay)) return yield* Effect.die(new Error("This Ren has no relay for devices"))
        if (isBelow(input.executorVersion, minimum))
          return yield* new TooOld({
            message: "This version is too old to connect. Update it, then connect again.",
            minimum,
          })
        const address = relay.value.address(id)
        const prepared = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const row = (yield* transaction
              .update(device)
              .set({
                os: input.os,
                arch: input.arch,
                root: input.root,
                abilities: input.abilities,
                browsers: input.browsers,
                executor_version: input.executorVersion,
              })
              .where(and(eq(device.id, id), isNull(device.removed_at)))
              .returning({ machineId: device.machine_id, connection: device.connection_id })).at(0)
            if (!row) return yield* new Removed({ message: "This device was removed from Ren." })
            const updated = yield* transaction
              .update(machine)
              .set({ url: address.callUrl })
              .where(eq(machine.id, row.machineId))
              .returning({ generation: machine.generation })
            const spaces = yield* transaction
              .select({ id: shared.space_id })
              .from(shared)
              .where(eq(shared.device_id, id))
              .orderBy(shared.space_id)
            return {
              ...row,
              generation: updated.at(0)?.generation ?? 1,
              spaceIds: spaces.map((space) => space.id),
              refusals: yield* refusals(transaction, id),
            }
          }),
        )
        const connection = nextConnection(prepared.connection)
        const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000)
        const sign = (claims: Parameters<typeof signer.sign>[1]) =>
          signer.sign("hand", { ...claims, device: id, connection }).pipe(Effect.orDie, Effect.map(Redacted.make))
        return {
          machineId: prepared.machineId,
          generation: prepared.generation,
          connectUrl: address.connectUrl,
          connectToken: yield* sign({
            typ: DeviceToken.ConnectClaims.fields.typ.literal,
            machine: prepared.machineId,
            generation: prepared.generation,
            exp: nowSeconds + DeviceToken.lifetimeSeconds.connect,
          }),
          reportToken: yield* sign({
            typ: DeviceToken.ReportClaims.fields.typ.literal,
            exp: nowSeconds + DeviceToken.lifetimeSeconds.report,
          }),
          publicKeys: yield* signer.publicKeys("hand").pipe(Effect.orDie),
          refusals: prepared.refusals,
          spaceIds: prepared.spaceIds,
        }
      }),
      report: Effect.fn("DeviceLine.report")(function* (token, report) {
        const keys = yield* signer.publicKeys("hand").pipe(Effect.orDie)
        const claims = yield* Signature.verify(keys, DeviceToken.ReportClaims, token, { toleranceSeconds })
        if (Option.isNone(claims)) return yield* new ReportRefused({ message: "The report token is not valid." })
        const { connection, device: id } = claims.value
        const at = DateTime.toDateUtc(report.at)
        yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const row = (yield* transaction.select().from(device).where(eq(device.id, id)).for("update")).at(0)
            const last = row?.connection_id ?? ""
            const isAccepted = report.isOnline ? !row?.removed_at && connection >= last : connection === last
            if (!row || !isAccepted)
              return yield* new ReportRefused({ message: "Another connection of this device is newer." })
            yield* transaction
              .update(device)
              .set({ connection_id: connection, online_since: report.isOnline ? (row.online_since ?? at) : null })
              .where(eq(device.id, id))
            const phase = report.isOnline ? "ready" : "offline"
            yield* transaction
              .update(machine)
              .set({ phase, phase_since: at, offline_since: report.isOnline ? null : at })
              .where(and(eq(machine.id, row.machine_id), sql`${machine.phase} <> ${phase}`))
          }),
        )
      }),
      forgetLines: database
        .transaction((transaction) =>
          Effect.gen(function* () {
            yield* transaction
              .update(machine)
              .set({ phase: "offline", phase_since: sql`now()`, offline_since: sql`now()` })
              .where(
                and(
                  eq(machine.phase, "ready"),
                  exists(transaction.select({ id: device.id }).from(device).where(eq(device.machine_id, machine.id))),
                ),
              )
            yield* transaction.update(device).set({ online_since: null }).where(isNotNull(device.online_since))
          }),
        )
        .pipe(Effect.withSpan("DeviceLine.forgetLines")),
    })
  }),
)

export const layerCatchUp = Layer.effectDiscard(
  Effect.gen(function* () {
    const database = yield* Database.Service
    const line = yield* Service
    yield* database.db
      .select({ id: device.id })
      .from(device)
      .where(isNotNull(device.relay_behind_since))
      .pipe(
        Effect.orDie,
        Effect.flatMap(Effect.forEach((row) => line.catchUp(row.id), { concurrency: 4, discard: true })),
        Effect.catchCause((cause) => Effect.logError("The relay was not told about removals", cause)),
        Effect.repeat(Schedule.spaced(catchUpEvery)),
        Effect.forkScoped,
      )
  }),
)
