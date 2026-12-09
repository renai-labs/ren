import { describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import type { Auth } from "@ren/schema/auth"
import type { Channel } from "@ren/schema/channel"
import { ChannelInstall } from "@ren/schema/channel-install"
import { ChannelMapping } from "@ren/schema/channel-mapping"
import { Schedule } from "@ren/schema/schedule"
import { Session } from "@ren/schema/session"
import { Space } from "@ren/schema/space"
import { Webhook } from "@ren/schema/webhook"
import { eq } from "drizzle-orm"
import { DateTime, Effect } from "effect"
import { BrainContext } from "../src/brain-context.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(Testing.layer)

const token = { v: 1 as const, keyId: "local:test", wrappedKey: "", iv: "", ciphertext: "" }

const seedSchedules = Effect.fnUntraced(function* (
  owner: { readonly organizationId: Auth.OrganizationID; readonly createdBy: Auth.UserID },
  spaceId: Space.ID,
  rows: ReadonlyArray<Partial<typeof Database.Schema.schedule.$inferInsert> & { readonly name: string }>,
) {
  const database = yield* Database.Service
  yield* database.db.insert(Database.Schema.schedule).values(
    rows.map((row) => ({
      id: Schedule.ID.create(),
      organization_id: owner.organizationId,
      space_id: spaceId,
      slug: row.name.toLowerCase().replaceAll(" ", "-"),
      owner_id: owner.createdBy,
      message: "Go.",
      cron: "0 9 * * *",
      time_zone: "UTC",
      next_run_at: new Date("2027-01-04T09:00:00.000Z"),
      ...row,
    })),
  )
})

const seedWebhooks = Effect.fnUntraced(function* (
  owner: { readonly organizationId: Auth.OrganizationID; readonly createdBy: Auth.UserID },
  spaceId: Space.ID,
  rows: ReadonlyArray<Partial<typeof Database.Schema.webhook.$inferInsert> & { readonly name: string }>,
) {
  const database = yield* Database.Service
  yield* database.db.insert(Database.Schema.webhook).values(
    rows.map((row) => ({
      id: Webhook.ID.create(),
      organization_id: owner.organizationId,
      space_id: spaceId,
      slug: row.name.toLowerCase().replaceAll(" ", "-"),
      message: "Read it.",
      parser: {},
      owner_id: owner.createdBy,
      token,
      ...row,
    })),
  )
})

const seedInstall = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID, provider: Channel.Provider) {
  const database = yield* Database.Service
  const id = ChannelInstall.ID.create()
  yield* database.db
    .insert(Database.Schema.channel_install)
    .values({ id, organization_id: organizationId, provider, workspace: crypto.randomUUID(), name: provider })
  return id
})

const seedMappings = Effect.fnUntraced(function* (
  installId: ChannelInstall.ID,
  spaceId: Space.ID,
  names: ReadonlyArray<string>,
) {
  const database = yield* Database.Service
  yield* database.db.insert(Database.Schema.channel_mapping).values(
    names.map((name) => ({
      id: ChannelMapping.ID.create(),
      install_id: installId,
      place: `place-${name}`,
      place_name: name,
      space_id: spaceId,
    })),
  )
})

describe("BrainContext", () => {
  it.live(
    "names the organization, the space, the app, and the space's members with their roles and time zones, schedules, webhooks and channels, and nothing of another space",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const owner = yield* Seed.owner()
        const spaceId = owner.spaceId
        const elsewhere = yield* Seed.space(owner.organizationId)
        yield* database.db
          .update(Database.Schema.space)
          .set({ name: "Engineering", description: "Builds the storefront." })
          .where(eq(Database.Schema.space.id, spaceId))
        yield* database.db
          .update(Database.Schema.user)
          .set({ timeZone: "Europe/Berlin" })
          .where(eq(Database.Schema.user.id, owner.createdBy))
        const grace = yield* Seed.user({ name: "Grace Hopper" })
        yield* Seed.member(owner.organizationId, grace.id, "admin")
        yield* Seed.join(spaceId, grace.id)
        const left = yield* Seed.user({ name: "Left" })
        yield* Seed.member(owner.organizationId, left.id, "member")
        yield* database.db.insert(Database.Schema.space_member).values({
          id: Space.MembershipID.create(),
          space_id: spaceId,
          user_id: left.id,
          archived_at: new Date(),
        })
        const outside = yield* Seed.user({ name: "Outside" })
        yield* Seed.member(owner.organizationId, outside.id, "member")
        yield* Seed.join(elsewhere, outside.id)
        const at = new Date("2027-01-04T09:30:00.000Z")
        const chat = Session.ID.create()
        yield* seedSchedules(owner, spaceId, [
          { name: "Daily digest", cron: "0 8 * * 1-5", time_zone: "Europe/Berlin" },
          {
            name: "Follow up",
            cron: null,
            time_zone: null,
            run_at: at,
            next_run_at: null,
            paused_reason: "user",
            target_session_id: chat,
          },
          { name: "Archived", archived_at: new Date() },
        ])
        yield* seedSchedules(owner, elsewhere, [{ name: "Elsewhere" }])
        yield* seedWebhooks(owner, spaceId, [
          { name: "Stripe payments", mode: "live" },
          { name: "Archived", archived_at: new Date() },
        ])
        yield* seedWebhooks(owner, elsewhere, [{ name: "Elsewhere" }])
        const slack = yield* seedInstall(owner.organizationId, "slack")
        const github = yield* seedInstall(owner.organizationId, "github")
        yield* seedMappings(slack, spaceId, ["eng"])
        yield* seedMappings(github, spaceId, ["acme/api"])
        yield* seedMappings(slack, elsewhere, ["random"])
        expect(
          yield* BrainContext.read(
            database.db,
            { organizationId: owner.organizationId, spaceId },
            "https://app.example.com",
          ),
        ).toEqual({
          organization: { name: "Northstar" },
          space: { id: spaceId, name: "Engineering", description: "Builds the storefront." },
          appUrl: "https://app.example.com",
          people: [
            { userId: owner.createdBy, name: "Ada", role: "owner", timeZone: "Europe/Berlin" },
            { userId: grace.id, name: "Grace Hopper", role: "admin", timeZone: null },
          ],
          schedules: [
            {
              name: "Daily digest",
              slug: "daily-digest",
              status: "active",
              when: { cron: "0 8 * * 1-5", timeZone: "Europe/Berlin" },
              target: "new-chat",
            },
            {
              name: "Follow up",
              slug: "follow-up",
              status: "paused",
              when: { at: DateTime.fromDateUnsafe(at) },
              target: "chat",
            },
          ],
          webhooks: [{ name: "Stripe payments", slug: "stripe-payments", mode: "live" }],
          channels: [
            { provider: "slack", place: "eng" },
            { provider: "github", place: "acme/api" },
          ],
        })
      }),
  )

  it.live("lists at most 50 people, 30 schedules, 30 webhooks and 30 channels", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const owner = yield* Seed.owner()
      yield* Effect.forEach(
        Array.from({ length: 50 }, (_, index) => index),
        (index) =>
          Effect.gen(function* () {
            const person = yield* Seed.user({ name: `Person ${index}` })
            yield* Seed.member(owner.organizationId, person.id, "member")
            yield* Seed.join(owner.spaceId, person.id)
          }),
        { discard: true },
      )
      const names = Array.from({ length: 31 }, (_, index) => `Item ${index}`)
      yield* seedSchedules(
        owner,
        owner.spaceId,
        names.map((name) => ({ name })),
      )
      yield* seedWebhooks(
        owner,
        owner.spaceId,
        names.map((name) => ({ name })),
      )
      yield* seedMappings(yield* seedInstall(owner.organizationId, "slack"), owner.spaceId, names)
      const context = yield* BrainContext.read(
        database.db,
        { organizationId: owner.organizationId, spaceId: owner.spaceId },
        null,
      )
      expect([
        context.people.length,
        context.schedules.length,
        context.webhooks.length,
        context.channels.length,
        context.appUrl,
      ]).toEqual([50, 30, 30, 30, null])
    }),
  )
})
