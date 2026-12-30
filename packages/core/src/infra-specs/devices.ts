export * as InfraDevices from "./devices.js"

import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import type { Infra } from "@ren/schema/infra"
import type { SessionHand } from "@ren/schema/session-hand"
import type { Space } from "@ren/schema/space"
import { and, asc, eq, isNull } from "drizzle-orm"
import { Effect, Predicate } from "effect"
import { SpaceQueries } from "../space/queries.js"

type DeviceID = Extract<SessionHand.Choice, { readonly placement: "device" }>["deviceId"]

interface LiveDevice {
  readonly id: DeviceID
  readonly name: string
  readonly owner: string
  readonly spaceIds: ReadonlySet<Space.ID>
}

export type Live = ReadonlyArray<LiveDevice>

export const load = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  organizationId: Auth.OrganizationID,
) {
  const devices = Database.Schema.device
  const allowed = Database.Schema.device_space
  const users = Database.Schema.user
  const rows = yield* transaction
    .select({ id: devices.id, name: devices.name, owner: users.email, spaceId: allowed.space_id })
    .from(devices)
    .innerJoin(users, eq(users.id, devices.owner_user_id))
    .leftJoin(allowed, eq(allowed.device_id, devices.id))
    .where(and(eq(devices.organization_id, organizationId), isNull(devices.removed_at), SpaceQueries.isOwnerMember))
    .orderBy(asc(devices.created_at), asc(devices.id))
  return [...Map.groupBy(rows, (row) => row.id).values()].flatMap((of) =>
    of.slice(0, 1).map((device) => ({
      id: device.id,
      name: device.name,
      owner: Auth.normalizeEmail(device.owner),
      spaceIds: new Set(of.flatMap((row) => row.spaceId ?? [])),
    })),
  ) satisfies Live
})

export const canonical = (bound: Infra.BoundHand): Infra.BoundHand => ({
  device: bound.device,
  owner: Auth.normalizeEmail(bound.owner),
})

export const boundTo = (live: Live, id: DeviceID): Infra.BoundHand | undefined => {
  const device = live.find((each) => each.id === id)
  return device && { device: device.name, owner: device.owner }
}

const usable = (live: Live, bound: Infra.BoundHand, spaceId: Space.ID | undefined) => {
  const wanted = canonical(bound)
  return live.filter(
    (device) =>
      device.name === wanted.device &&
      device.owner === wanted.owner &&
      Predicate.isNotUndefined(spaceId) &&
      device.spaceIds.has(spaceId),
  )
}

export const find = (live: Live, bound: Infra.BoundHand, spaceId: Space.ID | undefined) =>
  usable(live, bound, spaceId).at(0)?.id

// oxlint-disable-next-line ren/no-comments -- A device that is offline is no problem: the space's new chats wait for it. A device that is not there and one that is not shared get the same words, so nobody learns the names of a person's devices.
export const problem = (
  live: Live,
  bound: Infra.BoundHand,
  space: { readonly slug: string; readonly id: Space.ID | undefined },
) => {
  const found = usable(live, bound, space.id)
  if (found.length === 0)
    return `The space “${space.slug}” can use no device “${bound.device}” of ${bound.owner}. They connect it with “ren device connect”, and allow the space in Settings → Machines.`
  return found.length > 1
    ? `${bound.owner} has ${found.length} devices named “${bound.device}”. Rename one of them.`
    : undefined
}
