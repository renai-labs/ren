export * as BrainContext from "./brain-context.js"

import { Database } from "@ren/db/database"
import type { PullContext, PullPerson, PullSchedule } from "@ren/host-api/ren-host-api"
import { Auth } from "@ren/schema/auth"
import type { Space } from "@ren/schema/space"
import { and, asc, eq, isNull, sql } from "drizzle-orm"
import { Effect } from "effect"
import { ScheduleTime } from "./schedule/time.js"

// oxlint-disable-next-line ren/no-comments -- What a brain's root chats know at each turn: the organization, the space, the app's address and the space's people, schedules, webhooks and channels.
export const read = Effect.fnUntraced(function* (
  db: Database.Interface["db"],
  owner: { readonly organizationId: Auth.OrganizationID; readonly spaceId: Space.ID },
  appUrl: string | null,
) {
  const space = Database.Schema.space
  const member = Database.Schema.space_member
  const schedule = Database.Schema.schedule
  const webhook = Database.Schema.webhook
  const mapping = Database.Schema.channel_mapping
  const install = Database.Schema.channel_install
  const found = (yield* db
    .select({ organization: Database.Schema.organization.name, name: space.name, description: space.description })
    .from(space)
    .innerJoin(Database.Schema.organization, eq(Database.Schema.organization.id, space.organization_id))
    .where(and(eq(space.id, owner.spaceId), eq(space.organization_id, owner.organizationId)))).at(0)
  if (!found) return yield* Effect.die(new Error(`Space ${owner.spaceId} not found`))
  const people = yield* db
    .select({
      userId: member.user_id,
      name: Database.Schema.user.name,
      role: Database.Schema.member.role,
      timeZone: Database.Schema.user.timeZone,
    })
    .from(member)
    .innerJoin(Database.Schema.user, eq(Database.Schema.user.id, member.user_id))
    .innerJoin(
      Database.Schema.member,
      and(
        eq(Database.Schema.member.userId, member.user_id),
        eq(Database.Schema.member.organizationId, owner.organizationId),
      ),
    )
    .where(and(eq(member.space_id, owner.spaceId), isNull(member.archived_at)))
    .orderBy(asc(member.created_at), asc(member.id))
    .limit(50)
  const schedules = yield* db
    .select({
      name: schedule.name,
      slug: schedule.slug,
      cron: schedule.cron,
      time_zone: schedule.time_zone,
      run_at: schedule.run_at,
      until_at: schedule.until_at,
      next_run_at: schedule.next_run_at,
      paused_reason: schedule.paused_reason,
      target_session_id: schedule.target_session_id,
    })
    .from(schedule)
    .where(and(eq(schedule.space_id, owner.spaceId), isNull(schedule.archived_at)))
    .orderBy(asc(schedule.created_at), asc(schedule.id))
    .limit(30)
  const webhooks = yield* db
    .select({
      name: sql<string>`coalesce(${webhook.name}, ${Database.Schema.app.webhooks} -> ${webhook.preset} ->> 'name', ${webhook.preset}, ${webhook.slug})`,
      slug: webhook.slug,
      mode: webhook.mode,
    })
    .from(webhook)
    .leftJoin(Database.Schema.app, eq(Database.Schema.app.id, webhook.app_id))
    .where(and(eq(webhook.space_id, owner.spaceId), isNull(webhook.archived_at)))
    .orderBy(asc(webhook.created_at), asc(webhook.id))
    .limit(30)
  const channels = yield* db
    .select({ provider: install.provider, place: mapping.place_name })
    .from(mapping)
    .innerJoin(install, eq(install.id, mapping.install_id))
    .where(and(eq(mapping.space_id, owner.spaceId), eq(install.organization_id, owner.organizationId)))
    .orderBy(asc(mapping.created_at), asc(mapping.id))
    .limit(30)
  return {
    organization: { name: found.organization },
    space: { id: owner.spaceId, name: found.name, description: found.description },
    appUrl,
    people: people.map((person): PullPerson => {
      const roles = Auth.roles(person.role)
      return {
        userId: person.userId,
        name: person.name,
        role: Auth.Role.literals.find((role) => roles.includes(role)) ?? "member",
        timeZone: person.timeZone,
      }
    }),
    schedules: schedules.map((row): PullSchedule => ({
      name: row.name,
      slug: row.slug,
      status: ScheduleTime.statusOf(row),
      when: ScheduleTime.whenOf(row),
      target: row.target_session_id ? "chat" : "new-chat",
    })),
    webhooks,
    channels,
  } satisfies PullContext
})
