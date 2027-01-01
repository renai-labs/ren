export * as SpaceQueries from "./queries.js"

import { Database } from "@ren/db/database"
import { Auth } from "@ren/schema/auth"
import { MachineProvider } from "@ren/schema/machine-provider"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Session } from "@ren/schema/session"
import type { SessionHand } from "@ren/schema/session-hand"
import { Space } from "@ren/schema/space"
import type { SpaceChanges } from "@ren/schema/space-changes"
import { and, eq, exists, inArray, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { Effect, Option, Struct } from "effect"
import type { Access } from "../access.js"
import { Actor } from "../actor.js"
import { OpenCodeStore } from "../session/opencode-store.js"
import { SessionPolicy } from "../session/policy.js"
import { StandardHand } from "../standard-hand.js"
import { SpacePolicy } from "./policy.js"

export const membership = alias(Database.Schema.space_member, "membership")

export const membershipOf = (actor: Actor.Info) =>
  and(
    eq(membership.space_id, Database.Schema.space.id),
    eq(membership.user_id, actor.userId),
    isNull(membership.archived_at),
    Actor.fenced(actor, membership.space_id),
  )

// oxlint-disable-next-line ren/no-comments -- The SQL of the space and session facts.
export const where: ReadonlyMap<string, SQL> = new Map([
  [SpacePolicy.facts.member, isNotNull(membership.id)],
  [SpacePolicy.facts.shared, eq(Database.Schema.space.kind, "shared")],
  [SpacePolicy.facts.private, eq(Database.Schema.space.kind, "private")],
  [SessionPolicy.facts.spaceMember, isNotNull(membership.id)],
])

// oxlint-disable-next-line ren/no-comments -- A device goes with its owner: a person who left the organization shares nothing with its spaces.
export const isOwnerMember = sql<boolean>`exists (
  select 1 from ${Database.Schema.member}
  where ${Database.Schema.member.organizationId} = ${Database.Schema.device.organization_id}
    and ${Database.Schema.member.userId} = ${Database.Schema.device.owner_user_id}
)`

export const isDefaultDeviceGone = sql<boolean>`(${Database.Schema.space.hand_placement} = 'device' and not exists (
  select 1 from ${Database.Schema.device}
  join ${Database.Schema.device_space} on ${Database.Schema.device_space.device_id} = ${Database.Schema.device.id}
  where ${Database.Schema.device.id} = ${Database.Schema.space.hand_device_id}
    and ${Database.Schema.device_space.space_id} = ${Database.Schema.space.id}
    and ${Database.Schema.device.removed_at} is null
    and ${isOwnerMember}
))`

type HandRow = Pick<
  typeof Database.Schema.space.$inferSelect,
  "hand_placement" | "hand_template_id" | "hand_device_id"
> & { readonly isDefaultDeviceGone: boolean }

// oxlint-disable-next-line ren/no-comments -- The hand of a new chat for which nobody picks one. A default that is gone reads as the default of the brain's provider, or as the brain's own machine when this Ren does not know the provider.
export const defaultHand = (row: HandRow, brain: Option.Option<MachineProvider.BrainKind>): SessionHand.Choice => {
  if (StandardHand.placementFor(brain, row.hand_placement) === "standard") return { placement: "standard" }
  if (row.hand_placement === "remote" && row.hand_template_id)
    return { placement: "remote", machineTemplateId: row.hand_template_id }
  if (row.hand_placement === "device" && row.hand_device_id && !row.isDefaultDeviceGone)
    return { placement: "device", deviceId: row.hand_device_id }
  if (row.hand_placement === "remote" || row.hand_placement === "device")
    return MachineProvider.defaultHand(Option.getOrElse(brain, () => "HasOwnHand" as const))
  return { placement: row.hand_placement }
}

export const oldHand = (hand: SessionHand.Choice): Space.Hand => {
  if (hand.placement === "remote") return { ...hand, environmentTemplateId: hand.machineTemplateId }
  return { placement: hand.placement === "none" ? "none" : "colocated" }
}

export const handColumns = (hand: SessionHand.Choice) => ({
  hand_placement: hand.placement,
  hand_template_id: hand.placement === "remote" ? hand.machineTemplateId : null,
  hand_device_id: hand.placement === "device" ? hand.deviceId : null,
})

// oxlint-disable-next-line ren/no-comments -- Where a chat runs its commands. One that an older Ren started has no hand of its own yet: it uses the one that its brain applied.
export const placementOf = sql`coalesce(${Database.Schema.session_hand.placement}, ${Database.Schema.brain.hand}->>'placement', ${Database.Schema.space.hand_placement})`

export const handOfChat = and(
  eq(Database.Schema.session_hand.session_id, Database.Schema.agent_session.id),
  eq(Database.Schema.session_hand.state, "current"),
)

export const isChatOf = (spaceIds: ReadonlyArray<Space.ID>) =>
  and(inArray(Database.Schema.agent_session.space_id, [...spaceIds]), isNull(Database.Schema.agent_session.parent_id))

// oxlint-disable-next-line ren/no-comments -- The chats of each space, archived ones too, that have files on the machine of their brain, which goes with it: the ones that work there, the ones that moved away and were told that their files are still there, and the ones whose work is still on an earlier machine of the brain, which goes too. MachineRemoval.owedBy has the same rule for one machine.
export const chatsWithOwnFiles = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  spaceIds: ReadonlyArray<Space.ID>,
) {
  const chats = Database.Schema.agent_session
  const machine = Database.Schema.machine
  const left = alias(Database.Schema.session_hand, "left_hand")
  const hasMachine = or(isNotNull(machine.binding), isNotNull(machine.previous), sql`${machine.kept} <> '[]'`)
  const hasWorkOnEarlier = sql`exists (
    select 1 from jsonb_array_elements(${machine.kept} || jsonb_build_array(${machine.previous})) earlier
    where jsonb_exists(earlier->'held', ${chats.id}) or jsonb_exists(earlier->'moving', ${chats.id})
      or exists (
        select 1 from jsonb_array_elements(coalesce(earlier->'arrived', '[]')) arrival
        where arrival->>'sessionId' = ${chats.id} and (arrival->>'generation')::int <> ${machine.generation}
      ))`
  const rows =
    spaceIds.length === 0
      ? []
      : yield* transaction
          .select({ spaceId: chats.space_id, id: chats.id, isArchived: sql<boolean>`${chats.archived_at} is not null` })
          .from(chats)
          .innerJoin(Database.Schema.brain, eq(Database.Schema.brain.id, chats.brain_id))
          .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, chats.space_id))
          .innerJoin(machine, eq(machine.id, Database.Schema.brain.machine_id))
          .leftJoin(Database.Schema.session_hand, handOfChat)
          .where(
            and(
              isChatOf(spaceIds),
              or(
                hasWorkOnEarlier,
                and(hasMachine, sql`${placementOf} = 'colocated'`),
                and(
                  hasMachine,
                  exists(
                    transaction
                      .select({ id: left.id })
                      .from(left)
                      .where(
                        and(
                          eq(left.session_id, chats.id),
                          eq(left.state, "leaving"),
                          eq(left.placement, "colocated"),
                          sql`${left.reserved_until} > now()`,
                        ),
                      ),
                  ),
                ),
              ),
            ),
          )
          .orderBy(chats.id)
  return Map.groupBy(rows, (row) => row.spaceId)
})

export const noChats: SpaceChanges.BrainChangePreview = {
  working: 0,
  keepHand: 0,
  onOwnHand: 0,
  withoutHand: 0,
  archivedOnOwnHand: 0,
  withFiles: [],
  archivedWithFiles: 0,
}

type WithFiles = { readonly id: Session.ID; readonly isArchived: boolean }

// oxlint-disable-next-line ren/no-comments -- The chats whose files a change of the brain would delete without a yes from the person who asked for it.
export const chatsThatLoseFiles = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  spaceId: Space.ID,
  input: SpaceChanges.ChangeBrainInput,
) {
  const agreed = new Set(input.leaveFilesOf)
  const found = (yield* chatsWithOwnFiles(transaction, [spaceId])).get(spaceId) ?? []
  return found.filter((chat) => !agreed.has(chat.id))
})

const plural = (count: number) => `${count} ${count === 1 ? "chat" : "chats"}`

export const fileLoss = (chats: ReadonlyArray<WithFiles>) => {
  const archived = chats.filter((chat) => chat.isArchived).length
  const counted = `${plural(chats.length)}${archived > 0 ? ` (${archived} archived)` : ""}`
  return `The change would delete the files that ${counted} ${chats.length === 1 ? "has" : "have"} on the brain’s machine. Look at the change again and agree to it first.`
}

export const notSaved = (count: number) =>
  `The brain of ${plural(count)} could not save the last messages. Ren deleted none of them, so the change ended. Change the brain again when Ren and the brain can reach each other.`

// oxlint-disable-next-line ren/no-comments -- The chats that go to another device now. A change of the brain replaces hands, and a move that loses the hand that it started from would end without a result.
export const movingChats = (transaction: Database.Transaction, spaceId: Space.ID) =>
  transaction
    .select({ id: Database.Schema.agent_session.id, title: OpenCodeStore.chat.title })
    .from(Database.Schema.session_move)
    .innerJoin(
      Database.Schema.agent_session,
      eq(Database.Schema.agent_session.id, Database.Schema.session_move.session_id),
    )
    .leftJoin(OpenCodeStore.chat, OpenCodeStore.join)
    .where(and(eq(Database.Schema.agent_session.space_id, spaceId), isNull(Database.Schema.session_move.failed_at)))
    .orderBy(Database.Schema.agent_session.id)

export const stillMoving = (
  chats: ReadonlyArray<{ readonly title: string | null }>,
  options: { readonly isNamed: boolean },
) => {
  const names = chats.map((chat) => `“${chat.title ?? "New chat"}”`).join(", ")
  const who = options.isNamed ? names : plural(chats.length)
  return `${who} ${chats.length === 1 ? "is" : "are"} moving to another device. Wait until the move has finished, or cancel it, and then change the brain.`
}

// oxlint-disable-next-line ren/no-comments -- What a change of the brain does to the chats of each space: the counts are of the ones that people can open, but `withFiles` has the archived ones too.
export const brainChangePreviews = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  spaceIds: ReadonlyArray<Space.ID>,
) {
  const chats = Database.Schema.agent_session
  const on = (...wanted: ReadonlyArray<MachineProvider.Placement>) =>
    sql<number>`count(*) filter (where ${chats.archived_at} is null and ${inArray(placementOf, wanted)})::int`
  const rows =
    spaceIds.length === 0
      ? []
      : yield* transaction
          .select({
            spaceId: chats.space_id,
            working: sql<number>`count(*) filter (where ${chats.archived_at} is null and ${OpenCodeStore.isBusy(chats.id)})::int`,
            keepHand: on("remote", "standard", "device"),
            onOwnHand: on("colocated"),
            withoutHand: on("none"),
            archivedOnOwnHand: sql<number>`count(*) filter (where ${chats.archived_at} is not null and ${placementOf} = 'colocated')::int`,
          })
          .from(chats)
          .innerJoin(Database.Schema.brain, eq(Database.Schema.brain.id, chats.brain_id))
          .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, chats.space_id))
          .leftJoin(Database.Schema.session_hand, handOfChat)
          .where(isChatOf(spaceIds))
          .groupBy(chats.space_id)
  const found = new Map(rows.map((row) => [row.spaceId, Struct.omit(row, ["spaceId"])]))
  const withFiles = yield* chatsWithOwnFiles(transaction, spaceIds)
  return new Map<Space.ID, SpaceChanges.BrainChangePreview>(
    spaceIds.map((id) => {
      const losing = withFiles.get(id) ?? []
      return [
        id,
        Struct.assign(found.get(id) ?? noChats, {
          withFiles: losing.map((chat) => chat.id),
          archivedWithFiles: losing.filter((chat) => chat.isArchived).length,
        }),
      ]
    }),
  )
})

export const choiceOf = Space.choiceOf

export interface BrainMachine {
  readonly provider: MachineProvider.ID | null
  readonly machineTemplateId: MachineTemplate.ID | null
}

export const brainMachine = (
  row: Pick<typeof Database.Schema.space.$inferSelect, "brain_provider" | "brain_template_id">,
  deploymentProvider: MachineProvider.ID | null,
): BrainMachine => ({
  provider: row.brain_provider ?? deploymentProvider,
  machineTemplateId: row.brain_template_id,
})

export const brainMachineOf = (input: Space.BrainMachineInput): BrainMachine => ({
  provider: input.provider,
  machineTemplateId: input.machineTemplateId ?? input.environmentTemplateId ?? null,
})

export const brainColumns = (brain: BrainMachine) => ({
  brain_provider: brain.provider,
  brain_template_id: brain.machineTemplateId,
})

export const slugs = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  organizationId: Auth.OrganizationID,
) {
  yield* transaction
    .select({ id: Database.Schema.organization.id })
    .from(Database.Schema.organization)
    .where(eq(Database.Schema.organization.id, organizationId))
    .for("no key update")
  const rows = yield* transaction
    .select({ slug: Database.Schema.space.slug })
    .from(Database.Schema.space)
    .where(and(eq(Database.Schema.space.organization_id, organizationId), isNull(Database.Schema.space.archived_at)))
  return new Set(rows.map((row) => row.slug))
})

export const organizationMember = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  organizationId: Auth.OrganizationID,
  userId: Auth.UserID,
) {
  const rows = yield* transaction
    .select({ role: Database.Schema.member.role })
    .from(Database.Schema.member)
    .where(and(eq(Database.Schema.member.organizationId, organizationId), eq(Database.Schema.member.userId, userId)))
    .for("share")
  return rows.at(0)
})

// oxlint-disable-next-line ren/no-comments -- A private space's archive takes its agents and apps.
export const archiveOwned = Effect.fnUntraced(function* (transaction: Database.Transaction, spaceId: Space.ID) {
  const agents = transaction
    .select({ id: Database.Schema.agent.id })
    .from(Database.Schema.agent)
    .where(and(eq(Database.Schema.agent.owner_space_id, spaceId), isNull(Database.Schema.agent.archived_at)))
  yield* transaction
    .delete(Database.Schema.agent_membership)
    .where(inArray(Database.Schema.agent_membership.agent_id, agents))
  yield* transaction
    .update(Database.Schema.agent)
    .set({ archived_at: sql`now()`, updated_at: sql`now()` })
    .where(and(eq(Database.Schema.agent.owner_space_id, spaceId), isNull(Database.Schema.agent.archived_at)))
  yield* transaction
    .update(Database.Schema.app)
    .set({ archived_at: sql`now()`, updated_at: sql`now()` })
    .where(and(eq(Database.Schema.app.owner_space_id, spaceId), isNull(Database.Schema.app.archived_at)))
})

// oxlint-disable-next-line ren/no-comments -- Whether a person may send a turn in a space.
export const actsIn = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  access: Access.Interface,
  organizationId: Auth.OrganizationID,
  spaceId: Space.ID,
  userId: Auth.UserID,
) {
  const rows = yield* transaction
    .select({ role: Database.Schema.member.role, membershipId: Database.Schema.space_member.id })
    .from(Database.Schema.member)
    .leftJoin(
      Database.Schema.space_member,
      and(
        eq(Database.Schema.space_member.space_id, spaceId),
        eq(Database.Schema.space_member.user_id, userId),
        isNull(Database.Schema.space_member.archived_at),
      ),
    )
    .where(and(eq(Database.Schema.member.organizationId, organizationId), eq(Database.Schema.member.userId, userId)))
  return rows.some((row) =>
    access.isAllowed({
      actor: { userId, organizationId, roles: Auth.roles(row.role) },
      action: SessionPolicy.actions.send,
      resource: SessionPolicy.resource(row.membershipId),
    }),
  )
})

// oxlint-disable-next-line ren/no-comments -- Cancels the pending requests that match `where`. Used when a request is moot: the person joined another way, the space was archived, or the person left the organization.
export const cancelJoinRequests = (transaction: Database.Transaction, where: SQL | undefined) =>
  transaction
    .update(Database.Schema.space_join_request)
    .set({ status: "cancelled", decided_at: sql`now()` })
    .where(and(eq(Database.Schema.space_join_request.status, "pending"), where))

// oxlint-disable-next-line ren/no-comments -- Puts a person who is already in the organization into the spaces, and closes their pending requests to join them. Returns the spaces they were not in.
export const admit = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  userId: Auth.UserID,
  spaceIds: ReadonlyArray<Space.ID>,
) {
  if (spaceIds.length === 0) return []
  const added = (yield* transaction
    .insert(Database.Schema.space_member)
    .values(spaceIds.map((spaceId) => ({ id: Space.MembershipID.create(), space_id: spaceId, user_id: userId })))
    .onConflictDoNothing()
    .returning({ spaceId: Database.Schema.space_member.space_id })).map((row) => row.spaceId)
  if (added.length === 0) return []
  yield* cancelJoinRequests(
    transaction,
    and(
      eq(Database.Schema.space_join_request.user_id, userId),
      inArray(Database.Schema.space_join_request.space_id, added),
    ),
  )
  return added
})
