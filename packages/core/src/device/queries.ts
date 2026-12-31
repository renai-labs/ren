export * as DeviceQueries from "./queries.js"

import { Database } from "@ren/db/database"
import type { Device } from "@ren/schema/device"
import type { Space } from "@ren/schema/space"
import { and, eq, type SQL, sql } from "drizzle-orm"
import { DateTime, type Effect } from "effect"
import { Actor } from "../actor.js"
import { DevicePolicy } from "./policy.js"

const device = Database.Schema.device
const machine = Database.Schema.machine
const owner = Database.Schema.user
const shared = Database.Schema.device_space
const spaces = Database.Schema.space
const members = Database.Schema.space_member
const hands = Database.Schema.session_hand

// oxlint-disable-next-line ren/no-comments -- The spaces that can use the device and that the caller is in.
const sharedWith = (actor: Actor.Info) => sql`select ${shared.space_id} from ${shared}
  join ${spaces} on ${spaces.id} = ${shared.space_id} and ${spaces.archived_at} is null
  join ${members} on ${members.space_id} = ${shared.space_id} and ${members.user_id} = ${actor.userId}
    and ${members.archived_at} is null and ${Actor.fenced(actor, members.space_id) ?? sql`true`}
  where ${shared.device_id} = ${device.id}`

// oxlint-disable-next-line ren/no-comments -- An agent acts for a person only in its spaces, so it does not see the other devices of that person.
const isOwner = (actor: Actor.Info) => (actor.agent ? sql<boolean>`false` : eq(device.owner_user_id, actor.userId))

export const facts = (actor: Actor.Info): ReadonlyMap<string, SQL> =>
  new Map([
    [DevicePolicy.facts.owner, isOwner(actor)],
    [DevicePolicy.facts.spaceMember, sql`exists (${sharedWith(actor)})`],
  ])

export const select = (client: Pick<Database.Transaction, "select">, actor: Actor.Info) =>
  client
    .select({
      device,
      ownerName: owner.name,
      phase: machine.phase,
      offlineSince: machine.offline_since,
      isOwner: sql<boolean>`${isOwner(actor)}`,
      spaceIds: sql<ReadonlyArray<Space.ID>>`array(${sharedWith(actor)} order by ${shared.space_id})`,
      chats:
        sql<number>`(select count(*) from ${hands} where ${hands.machine_id} = ${device.machine_id} and ${hands.state} = 'current')`.mapWith(
          Number,
        ),
    })
    .from(device)
    .innerJoin(machine, eq(machine.id, device.machine_id))
    .innerJoin(owner, eq(owner.id, device.owner_user_id))
    .$dynamic()

type Row = Effect.Success<ReturnType<typeof select>>[number]

export const toInfo = (row: Row): Device.Info => {
  const isOnline = !row.device.removed_at && row.phase === "ready"
  return {
    id: row.device.id,
    organizationId: row.device.organization_id,
    ownerUserId: row.device.owner_user_id,
    ownerName: row.ownerName,
    name: row.device.name,
    os: row.device.os,
    arch: row.device.arch,
    abilities: row.device.abilities,
    executorVersion: row.device.executor_version,
    browsers: row.device.browsers,
    isOnline,
    // oxlint-disable-next-line ren/no-comments -- A device without a connection was never online.
    offlineSince:
      isOnline || !row.device.connection_id ? null : row.offlineSince && DateTime.fromDateUnsafe(row.offlineSince),
    chats: row.chats,
    spaceIds: row.spaceIds,
    keepsCheckpoints: row.device.keeps_checkpoints,
    letsAgentsMove: row.device.lets_agents_move,
    isRelayBehind: Boolean(row.device.relay_behind_since),
    createdAt: DateTime.fromDateUnsafe(row.device.created_at),
    archivedAt: row.device.removed_at && DateTime.fromDateUnsafe(row.device.removed_at),
  }
}

export const inOrganization = (actor: Actor.Info, where: SQL | undefined) =>
  and(eq(device.organization_id, actor.organizationId), where)
