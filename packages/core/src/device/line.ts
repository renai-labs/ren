export * as DeviceLine from "./line.js"

import { Database } from "@ren/db/database"
import { DeviceToken } from "@ren/hand-api/device-token"
import type { DeviceApi } from "@ren/hand-api/device-api"
import type { HandApi } from "@ren/hand-api/hand-api"
import type { Device } from "@ren/schema/device"
import { Identifier } from "@ren/schema/identifier"
import { Machine } from "@ren/schema/machine"
import { Signature } from "@ren/schema/signature"
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import {
  Clock,
  Config,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  PubSub,
  Redacted,
  Schedule,
  Schema,
  Stream,
  Struct,
} from "effect"
import { DeviceRelay } from "../device-relay.js"
import { Signer } from "../signer.js"
import { DeviceRemoval } from "./removal.js"

export class Removed extends Schema.TaggedError<Removed>()("DeviceLine.Removed", { message: Schema.String }) {}

export class NoRelay extends Schema.TaggedError<NoRelay>()("DeviceLine.NoRelay", { message: Schema.String }) {}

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
  ) => Effect.Effect<DeviceApi.Connection, NoRelay | Removed | TooOld>
  // oxlint-disable-next-line ren/no-comments -- Only the report of the newest connection changes something. Ren makes the ids, and a later one is greater.
  readonly report: (
    token: string,
    report: { readonly isOnline: boolean; readonly at: DateTime.Utc },
  ) => Effect.Effect<void, ReportRefused>
  // oxlint-disable-next-line ren/no-comments -- For the start of this server: a line in the memory of a server is gone then. A relay outside of Ren keeps its lines, also one that Ren does not use any more: the device moves when no command runs there.
  readonly forgetLines: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Each device whose line opened, as this server hears it.
  readonly online: Stream.Stream<Device.ID>
  // oxlint-disable-next-line ren/no-comments -- Tells the relay what a removal changed. A relay that does not answer is told again later.
  readonly catchUp: (id: Device.ID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/DeviceLine") {}

export const catchUpEvery = Duration.seconds(10)

const toleranceSeconds = 60

const device = Database.Schema.device
const machine = Database.Schema.machine
const shared = Database.Schema.device_space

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
  if (!last || next > last) return next
  // oxlint-disable-next-line ren/no-comments -- A server whose clock went back makes a smaller id. After the last one that Ren heard of it is greater, and each request still gets an id of its own: the relay takes an id only once. The second line keeps the ids short while the clock is behind.
  const short = `${last.slice(0, next.length)}${next}`
  return short > last ? short : `${last}${next}`
}

// oxlint-disable-next-line ren/no-comments -- The relay closes the older line when a newer one opens, so a report ends every line before its own. A line that closed never opens again, also when Ren hears that it closed before it hears that it opened.
const accepts = (
  row: Pick<typeof device.$inferSelect, "connection_id" | "online_since" | "removed_at">,
  said: { readonly connection: string; readonly isOnline: boolean },
) => {
  const last = row.connection_id ?? ""
  if (!said.isOnline) return said.connection >= last
  return !row.removed_at && (said.connection > last || (said.connection === last && Boolean(row.online_since)))
}

const save = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  row: { readonly id: Device.ID; readonly machineId: Machine.ID },
  facts: DeviceToken.Facts,
) {
  yield* transaction
    .update(device)
    .set({
      os: facts.os,
      arch: facts.arch,
      root: facts.root,
      abilities: facts.abilities,
      browsers: facts.browsers,
      executor_version: facts.executorVersion,
    })
    .where(eq(device.id, row.id))
  yield* transaction.update(machine).set({ url: facts.url }).where(eq(machine.id, row.machineId))
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const relay = yield* DeviceRelay.Service
    const signer = yield* Signer.Service
    const online = yield* PubSub.unbounded<Device.ID>()
    const minimum = yield* Config.String("MINIMUM_EXECUTOR").pipe(Config.withDefault("0.0.0"))

    const refusals = Effect.fnUntraced(function* (client: Pick<Database.Transaction, "select">, id: Device.ID) {
      const row = (yield* client
        .select({
          refusals: machine.refusals,
          now: sql<number>`extract(epoch from clock_timestamp())`.mapWith(Number),
        })
        .from(device)
        .innerJoin(machine, eq(machine.id, device.machine_id))
        .where(eq(device.id, id))).at(0)
      return (row?.refusals ?? []).flatMap((entry): ReadonlyArray<HandApi.RefuseInput> =>
        entry.before > (row?.now ?? 0) - DeviceRemoval.refusedForSeconds
          ? [{ brain: entry.brain, before: entry.before }]
          : [],
      )
    })

    const catchUp = Effect.fn("DeviceLine.catchUp")(function* (id: Device.ID) {
      if (Option.isNone(relay)) return
      const row = (yield* database.db
        .select({ removedAt: device.removed_at, behindSince: device.relay_behind_since, url: machine.url })
        .from(device)
        .innerJoin(machine, eq(machine.id, device.machine_id))
        .where(eq(device.id, id))
        .pipe(Effect.orDie)).at(0)
      if (!row?.behindSince) return
      const current = relay.value.address(id).callUrl
      const used = row.url ?? current
      const told = row.removedAt
        ? relay.value.disconnect(id, used)
        : Effect.flatMap(refusals(database.db, id).pipe(Effect.orDie), (refused) =>
            relay.value.refuse(id, used, refused),
          )
      const behindForMs = (yield* Clock.currentTimeMillis) - row.behindSince.getTime()
      // oxlint-disable-next-line ren/no-comments -- A relay from before a change of the setting can be gone. After this time no token from before the removal works.
      const isOver = used !== current && behindForMs > DeviceRemoval.refusedForSeconds * 1000
      yield* (isOver ? Effect.ignore(told) : told).pipe(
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
      online: Stream.fromPubSub(online),
      connect: Effect.fn("DeviceLine.connect")(function* (id: Device.ID, input: DeviceApi.ConnectInput) {
        if (Option.isNone(relay)) return yield* new NoRelay({ message: "This Ren connects no devices." })
        if (isBelow(input.executorVersion, minimum))
          return yield* new TooOld({
            message: "This version is too old to connect. Update it, then connect again.",
            minimum,
          })
        const address = relay.value.address(id)
        const facts = Struct.assign(input, { url: address.callUrl })
        const prepared = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const row = (yield* transaction
              .select({
                id: device.id,
                machineId: device.machine_id,
                connection: device.connection_id,
                onlineSince: device.online_since,
              })
              .from(device)
              .where(and(eq(device.id, id), isNull(device.removed_at)))
              .for("update")).at(0)
            if (!row) return yield* new Removed({ message: "This device was removed from Ren." })
            // oxlint-disable-next-line ren/no-comments -- While another line is open, commands go there, so what this request says waits for its own line. Without an open line it can be saved now, also for a server from before this change that hears the report.
            if (!row.onlineSince) yield* save(transaction, row, facts)
            const machines = yield* transaction
              .select({ generation: machine.generation })
              .from(machine)
              .where(eq(machine.id, row.machineId))
            const spaces = yield* transaction
              .select({ id: shared.space_id })
              .from(shared)
              .where(eq(shared.device_id, id))
              .orderBy(shared.space_id)
            return {
              ...row,
              generation: machines.at(0)?.generation ?? 1,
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
            facts,
            exp: nowSeconds + DeviceToken.lifetimeSeconds.report,
          }),
          publicKeys: yield* signer.publicKeys("hand").pipe(Effect.orDie),
          refusals: prepared.refusals,
          spaceIds: prepared.spaceIds,
        }
      }),
      report: Effect.fn("DeviceLine.report")(function* (token, report) {
        const keys = yield* signer.publicKeys("hand").pipe(Effect.orDie)
        // oxlint-disable-next-line ren/no-comments -- A line can stay open for longer than its token lives, and Ren must still hear that it closed. Only the newest connection can say so.
        const claims = yield* Signature.verify(keys, DeviceToken.ReportClaims, token, {
          toleranceSeconds: report.isOnline ? toleranceSeconds : Number.MAX_SAFE_INTEGER,
        })
        if (Option.isNone(claims)) return yield* new ReportRefused({ message: "The report token is not valid." })
        const { connection, device: id, facts } = claims.value
        const at = DateTime.toDateUtc(report.at)
        yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const row = (yield* transaction.select().from(device).where(eq(device.id, id)).for("update")).at(0)
            if (!row || !accepts(row, { connection, isOnline: report.isOnline }))
              return yield* new ReportRefused({ message: "This connection ended, or a newer one is open." })
            // oxlint-disable-next-line ren/no-comments -- A relay can say more than once that one line is open. Another line starts the time again, also when Ren never heard that the last one closed.
            const openSince = connection === row.connection_id ? row.online_since : null
            yield* transaction
              .update(device)
              .set({ connection_id: connection, online_since: report.isOnline ? (openSince ?? at) : null })
              .where(eq(device.id, id))
            if (report.isOnline && facts) yield* save(transaction, { id, machineId: row.machine_id }, facts)
            const phase = report.isOnline ? "ready" : "offline"
            yield* transaction
              .update(machine)
              .set({ phase, phase_since: at, offline_since: report.isOnline ? null : at })
              .where(and(eq(machine.id, row.machine_id), sql`${machine.phase} <> ${phase}`))
          }),
        )
        if (report.isOnline) yield* PubSub.publish(online, id)
      }),
      forgetLines: database
        .transaction((transaction) =>
          Effect.gen(function* () {
            const online = yield* transaction
              .select({ id: device.id, machineId: device.machine_id, url: machine.url })
              .from(device)
              .innerJoin(machine, eq(machine.id, device.machine_id))
              .where(or(eq(machine.phase, "ready"), isNotNull(device.online_since)))
              .orderBy(device.id)
              // oxlint-disable-next-line ren/no-comments -- Another copy of this server can connect a device now.
              .for("update", { of: device })
            const gone = online.filter(
              (row) =>
                !row.url ||
                (DeviceRelay.isInServer(row.id, row.url) &&
                  !Option.exists(relay, (each) => each.keepsLines && each.address(row.id).callUrl === row.url)),
            )
            if (gone.length === 0) return
            yield* transaction
              .update(machine)
              .set({ phase: "offline", phase_since: sql`now()`, offline_since: sql`now()` })
              .where(
                and(
                  eq(machine.phase, "ready"),
                  inArray(
                    machine.id,
                    gone.map((row) => row.machineId),
                  ),
                ),
              )
            yield* transaction
              .update(device)
              .set({ online_since: null })
              .where(
                inArray(
                  device.id,
                  gone.map((row) => row.id),
                ),
              )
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
