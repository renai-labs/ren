import { Auth } from "@ren/schema/auth"
import { Primitive } from "@ren/schema/primitive"
import type { Brain } from "@ren/schema/brain"
import type { Device } from "@ren/schema/device"
import type { MachineProvider } from "@ren/schema/machine-provider"
import type { MachineTemplate } from "@ren/schema/machine-template"
import { Factory } from "@ren/schema/factory"
import type { Space } from "@ren/schema/space"
import type { SpaceChanges } from "@ren/schema/space-changes"
import type { SpaceInviteLink } from "@ren/schema/space-invite-link"
import type { SpaceJoinRequest } from "@ren/schema/space-join-request"
import { defineRelationsPart, isNull, sql } from "drizzle-orm"
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { organization, user } from "./auth.sql.js"

export const spaceMemberUserConstraint = "space_member_space_id_user_id_uidx"

export const spacePendingMemberEmailConstraint = "space_pending_member_space_id_email_uidx"

export const privateSpaceOwnerConstraint = "space_organization_id_owner_user_id_uidx"

export const spaceInviteLinkLiveConstraint = "space_invite_link_space_id_uidx"

export const spaceSlugConstraint = "space_organization_id_slug_uidx"

export const space = pgTable(
  "space",
  {
    id: text().$type<Space.ID>().primaryKey(),
    organization_id: text()
      .$type<Auth.OrganizationID>()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: text().$type<Space.Kind>().notNull().default("shared"),
    owner_user_id: text()
      .$type<Auth.UserID>()
      .references(() => user.id, { onDelete: "cascade" }),
    slug: text().notNull(),
    name: text().notNull(),
    description: text(),
    icon: text(),
    brain_scope: text().$type<Brain.Scope>().notNull().default("space"),
    // oxlint-disable-next-line ren/no-comments -- Null: the deployment's first brain provider.
    brain_provider: text().$type<MachineProvider.ID>(),
    brain_template_id: text().$type<MachineTemplate.ID>(),
    hand_placement: text().$type<MachineProvider.Placement>().notNull().default("colocated"),
    // oxlint-disable-next-line ren/no-comments -- No foreign key: environment.sql.ts already references space. Templates are archived, never deleted, and archiving one that a space uses is refused.
    hand_template_id: text().$type<MachineTemplate.ID>(),
    // oxlint-disable-next-line ren/no-comments -- No foreign key, for the same reason: device.sql.ts references machine, and that references space. A device that is gone, or that no longer allows the space, reads as no default.
    hand_device_id: text().$type<Device.ID>(),
    // oxlint-disable-next-line ren/no-comments -- The number of the brain's settings. Each change of them takes the next; a brain records the number it applied at its last start or wake.
    compute_revision: integer().notNull().default(0),
    // oxlint-disable-next-line ren/no-comments -- "running" while a shutdown runs. Each shutdown takes the next epoch, the key of its durable run.
    shutdown_state: text().$type<"running">(),
    shutdown_epoch: integer().notNull().default(0),
    // oxlint-disable-next-line ren/no-comments -- The last shutdown's Space.ShutdownReport, with its time as an ISO string.
    shutdown_report: jsonb().$type<{ readonly finishedAt: string; readonly problems: ReadonlyArray<string> }>(),
    // oxlint-disable-next-line ren/no-comments -- "running" while the space changes to another brain provider. Each request takes the next epoch, the key of its durable run, so the last request wins.
    brain_change_state: text().$type<"running">(),
    brain_change_epoch: integer().notNull().default(0),
    brain_change_step: text().$type<Space.BrainChange["step"]>(),
    brain_change_input: jsonb().$type<typeof SpaceChanges.ChangeBrainInput.Encoded>(),
    brain_change_started_at: timestamp(),
    // oxlint-disable-next-line ren/no-comments -- The last change's Space.BrainChangeReport, with its time as an ISO string. `stoppedAt` is when a change last left the brains of the space stopped, which a later change that does not start keeps.
    brain_change_report: jsonb().$type<{
      readonly finishedAt: string
      readonly isChanged: boolean
      readonly chatsNotCopied: number
      readonly problems: ReadonlyArray<string>
      readonly stoppedAt?: string
    }>(),
    created_at: timestamp().defaultNow().notNull(),
    updated_at: timestamp().defaultNow().notNull(),
    archived_at: timestamp(),
    factory: jsonb().$type<Factory.Info>().notNull().default(Factory.empty),
  },
  (table) => [
    index("space_organization_id_created_at_id_idx").on(table.organization_id, table.created_at, table.id),
    uniqueIndex(spaceSlugConstraint).on(table.organization_id, table.slug).where(isNull(table.archived_at)),
    uniqueIndex(privateSpaceOwnerConstraint)
      .on(table.organization_id, table.owner_user_id)
      .where(sql`${table.kind} = 'private' and ${table.archived_at} is null`),
    check("space_kind_check", sql`${table.kind} in ('shared', 'private')`),
    index("space_hand_template_id_idx").on(table.hand_template_id),
    index("space_brain_template_id_idx").on(table.brain_template_id),
    check(
      "space_hand_check",
      sql`case ${table.hand_placement} when 'remote' then ${table.hand_template_id} is not null when 'colocated' then ${table.hand_template_id} is null when 'none' then ${table.hand_template_id} is null when 'device' then ${table.hand_template_id} is null when 'standard' then ${table.hand_template_id} is null else false end`,
    ),
    check("space_owner_check", sql`(${table.kind} = 'private') = (${table.owner_user_id} is not null)`),
    check(
      "space_name_length_check",
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(Primitive.maximumNameLength))}`,
    ),
  ],
)

export const space_member = pgTable(
  "space_member",
  {
    id: text().$type<Space.MembershipID>().primaryKey(),
    space_id: text()
      .$type<Space.ID>()
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    user_id: text()
      .$type<Auth.UserID>()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    created_at: timestamp().defaultNow().notNull(),
    archived_at: timestamp(),
  },
  (table) => [
    uniqueIndex(spaceMemberUserConstraint).on(table.space_id, table.user_id).where(isNull(table.archived_at)),
    index("space_member_user_id_idx").on(table.user_id),
  ],
)

export const space_pending_member = pgTable(
  "space_pending_member",
  {
    id: text().$type<Space.AssignmentID>().primaryKey(),
    space_id: text()
      .$type<Space.ID>()
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    email: text().notNull(),
    created_at: timestamp().defaultNow().notNull(),
    archived_at: timestamp(),
  },
  (table) => [
    uniqueIndex(spacePendingMemberEmailConstraint).on(table.space_id, table.email).where(isNull(table.archived_at)),
    index("space_pending_member_email_idx").on(table.email),
  ],
)

export const spaceJoinRequestPendingConstraint = "space_join_request_space_id_user_id_pending_uidx"

export const space_join_request = pgTable(
  "space_join_request",
  {
    id: text().$type<Space.JoinRequestID>().primaryKey(),
    space_id: text()
      .$type<Space.ID>()
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    user_id: text()
      .$type<Auth.UserID>()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    note: text(),
    status: text().$type<SpaceJoinRequest.Status>().notNull().default("pending"),
    decided_by: text()
      .$type<Auth.UserID>()
      .references(() => user.id, { onDelete: "set null" }),
    created_at: timestamp().defaultNow().notNull(),
    decided_at: timestamp(),
  },
  (table) => [
    uniqueIndex(spaceJoinRequestPendingConstraint)
      .on(table.space_id, table.user_id)
      .where(sql`${table.status} = 'pending'`),
    index("space_join_request_user_id_idx").on(table.user_id),
    check("space_join_request_status_check", sql`${table.status} in ('pending', 'approved', 'declined', 'cancelled')`),
  ],
)

export const space_invite_link = pgTable(
  "space_invite_link",
  {
    id: text().$type<SpaceInviteLink.ID>().primaryKey(),
    space_id: text()
      .$type<Space.ID>()
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    token: text().notNull().unique(),
    created_by: text()
      .$type<Auth.UserID>()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    uses: integer().notNull().default(0),
    created_at: timestamp().defaultNow().notNull(),
    archived_at: timestamp(),
  },
  (table) => [uniqueIndex(spaceInviteLinkLiveConstraint).on(table.space_id).where(isNull(table.archived_at))],
)

export const spaceRelations = defineRelationsPart(
  { organization, user, space, space_member, space_pending_member },
  (r) => ({
    space: {
      organization: r.one.organization({ from: r.space.organization_id, to: r.organization.id }),
      members: r.many.space_member({ from: r.space.id, to: r.space_member.space_id }),
      pendingMembers: r.many.space_pending_member({ from: r.space.id, to: r.space_pending_member.space_id }),
    },
    space_member: {
      space: r.one.space({ from: r.space_member.space_id, to: r.space.id }),
      user: r.one.user({ from: r.space_member.user_id, to: r.user.id }),
    },
    space_pending_member: {
      space: r.one.space({ from: r.space_pending_member.space_id, to: r.space.id }),
    },
  }),
)
