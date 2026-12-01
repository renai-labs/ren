import { describe, expect } from "bun:test"
import { BrainProviders } from "./lib/brain-providers.js"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Agent } from "@ren/schema/agent"
import { Auth } from "@ren/schema/auth"
import { ChannelInstall } from "@ren/schema/channel-install"
import { ChannelMapping } from "@ren/schema/channel-mapping"
import { Schedule } from "@ren/schema/schedule"
import { Session } from "@ren/schema/session"
import type { Space as SpaceSchema } from "@ren/schema/space"
import { and, eq, isNull } from "drizzle-orm"
import { Effect, Layer } from "effect"
import { Access } from "../src/access.js"
import { EgressControl } from "../src/egress-control.js"
import { Onboarding } from "../src/onboarding.js"
import { Space } from "../src/space.js"
import { SpaceInviteLink } from "../src/space/invite-link.js"
import { SpaceJoinRequest } from "../src/space/join-request.js"
import { SpaceMember } from "../src/space/member.js"
import { SpaceProvisioning } from "../src/space/provisioning.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(
  Layer.mergeAll(
    Space.layer.pipe(Layer.provide(BrainProviders.none)),
    SpaceMember.layer,
    SpaceInviteLink.layer,
    SpaceJoinRequest.layer,
    SpaceProvisioning.layer,
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(Access.layer, EgressControl.layerNone, Onboarding.layer)),
    Layer.provideMerge(Testing.layer),
  ),
)

const page = { page: 1, pageSize: 50 }

const user = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID, role = "member") {
  const provisioning = yield* SpaceProvisioning.Service
  const seeded = yield* Seed.user()
  yield* Seed.member(organizationId, seeded.id, role)
  yield* provisioning.createInitialMemberships(organizationId, seeded)
  return { userId: seeded.id, organizationId, roles: [role], email: seeded.email }
})

describe("Space", () => {
  it.live("provisions one shared first space and a personal space per member", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const grace = yield* user(organizationId)
      const names = (yield* spaces.list(ada, page)).items.map((space) => space.name)
      expect(names).toEqual(["General Space", "Ada's Personal Space"])
      expect((yield* spaces.list(ada, page)).items.map((space) => space.kind)).toEqual(["shared", "private"])
      const general = (yield* spaces.list(grace, page)).items.at(0)
      expect(general?.name).toBe("General Space")
      expect(general?.memberCount).toBe(2)
    }),
  )

  it.live(
    "a space takes a slug from its name, unique among the live spaces of its organization, and keeps it when renamed",
    () =>
      Effect.gen(function* () {
        const spaces = yield* Space.Service
        const organizationId = yield* Seed.organization()
        const ada = yield* user(organizationId)
        const namesake = yield* user(organizationId)
        expect((yield* spaces.list(ada, page)).items.map((space) => space.slug)).toEqual([
          "general-space",
          "ada-s-personal-space",
        ])
        expect((yield* spaces.list(namesake, page)).items.map((space) => space.slug)).toEqual([
          "general-space",
          "ada-s-personal-space-2",
        ])
        const first = yield* spaces.create(ada, { name: "Sales & Ops" })
        const second = yield* spaces.create(ada, { name: "Sales & Ops" })
        expect([first.slug, second.slug]).toEqual(["sales-ops", "sales-ops-2"])
        expect((yield* spaces.create(ada, { name: "Support", slug: "help" })).slug).toBe("help")
        expect((yield* spaces.create(ada, { name: "!!!" })).slug).toBe("space")
        expect((yield* spaces.create(ada, { name: "x".repeat(70) })).slug).toBe("x".repeat(64))
        expect((yield* spaces.create(ada, { name: "x".repeat(70) })).slug).toBe(`${"x".repeat(62)}-2`)
        const taken = yield* Effect.flip(spaces.create(ada, { name: "Sales", slug: "sales-ops" }))
        expect(taken).toMatchObject({ _tag: "Primitive.Conflict", message: "The slug “sales-ops” is already taken." })
        yield* spaces.update(ada, first.id, { name: "Revenue" })
        expect(yield* spaces.get(ada, "sales-ops")).toMatchObject({ id: first.id, name: "Revenue", slug: "sales-ops" })
        yield* spaces.archive(ada, second.id)
        expect((yield* Effect.flip(spaces.get(ada, "sales-ops-2")))._tag).toBe("Primitive.NotFound")
        expect((yield* spaces.create(ada, { name: "Sales & Ops" })).slug).toBe("sales-ops-2")
        const other = yield* user(yield* Seed.organization())
        expect((yield* spaces.create(other, { name: "Sales & Ops" })).slug).toBe("sales-ops")
        expect((yield* Effect.flip(spaces.get(other, "help")))._tag).toBe("Primitive.NotFound")
      }),
  )

  it.live(
    "hides spaces from members outside them; an admin sees the list entry and joins before changing anything (AC4)",
    () =>
      Effect.gen(function* () {
        const spaces = yield* Space.Service
        const members = yield* SpaceMember.Service
        const organizationId = yield* Seed.organization()
        const ada = yield* user(organizationId)
        const grace = yield* user(organizationId)
        const admin = yield* user(organizationId, "admin")
        const team = yield* spaces.create(ada, { name: "Team", description: "Shared" })
        expect(team).toMatchObject({ canUpdate: true, canAddMember: true, canRemoveMember: true, canArchive: true })
        expect(yield* spaces.get(admin, team.id)).toMatchObject({
          membershipId: null,
          description: "Shared",
          canJoin: true,
          canUpdate: false,
          canAddMember: false,
          canArchive: false,
        })
        expect(yield* spaces.get(grace, team.id)).toMatchObject({
          membershipId: null,
          description: "Shared",
          canJoin: false,
        })
        expect((yield* spaces.list(grace, { ...page, joined: true })).items.map((space) => space.id)).not.toContain(
          team.id,
        )
        expect((yield* Effect.flip(spaces.update(admin, team.id, { description: "Mine" })))._tag).toBe(
          "Primitive.Forbidden",
        )
        expect((yield* Effect.flip(members.create(admin, { spaceId: team.id, userId: grace.userId })))._tag).toBe(
          "Primitive.Forbidden",
        )
        yield* members.create(admin, { spaceId: team.id, userId: admin.userId })
        expect((yield* spaces.update(admin, team.id, { description: "Joined" })).description).toBe("Joined")
        expect((yield* spaces.get(ada, team.id)).memberCount).toBe(2)
      }),
  )

  it.live(
    "a private space is its owner's alone: one per person, no member joins, an admin sees its list entry and archives it (private-spaces tests 1, 2, 4)",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const spaces = yield* Space.Service
        const members = yield* SpaceMember.Service
        const provisioning = yield* SpaceProvisioning.Service
        const organizationId = yield* Seed.organization()
        const ada = yield* user(organizationId)
        const grace = yield* user(organizationId)
        const admin = yield* user(organizationId, "admin")
        const own = (yield* spaces.list(ada, page)).items.find((space) => space.kind === "private")
        expect(own).toMatchObject({ ownerUserId: ada.userId, canAddMember: false, canArchive: false, canJoin: false })
        if (!own) return yield* Effect.die(new Error("expected Ada's private space"))
        yield* provisioning.createInitialMemberships(organizationId, { id: ada.userId, name: "Ada", email: ada.email })
        expect((yield* spaces.list(ada, page)).items.filter((space) => space.kind === "private")).toHaveLength(1)
        expect(
          (yield* spaces.list(admin, { ...page, kind: "private", joined: true })).items.map(
            (space) => space.ownerUserId,
          ),
        ).toEqual([admin.userId])
        const two = yield* spaces.create(ada, { name: "Two" })
        const second = yield* Effect.exit(
          database.db
            .update(Database.Schema.space)
            .set({ kind: "private", owner_user_id: ada.userId })
            .where(eq(Database.Schema.space.id, two.id)),
        )
        expect(second._tag).toBe("Failure")
        expect((yield* Effect.flip(members.create(ada, { spaceId: own.id, userId: grace.userId })))._tag).toBe(
          "Primitive.Forbidden",
        )
        expect((yield* Effect.flip(members.create(admin, { spaceId: own.id, userId: admin.userId })))._tag).toBe(
          "Primitive.NotFound",
        )
        const membership = (yield* members.list(ada, { spaceId: own.id, ...page })).items.at(0)
        if (!membership) return yield* Effect.die(new Error("expected Ada's membership"))
        expect((yield* Effect.flip(members.archive(ada, membership.id)))._tag).toBe("Primitive.Forbidden")
        expect((yield* Effect.flip(spaces.archive(ada, own.id)))._tag).toBe("Primitive.Forbidden")
        expect(yield* spaces.get(admin, own.id)).toMatchObject({
          name: own.name,
          ownerUserId: ada.userId,
          description: null,
          canJoin: false,
          canUpdate: false,
          canArchive: true,
        })
        expect((yield* members.list(admin, { spaceId: own.id, ...page })).items).toEqual([])
        expect((yield* Effect.flip(spaces.get(grace, own.id)))._tag).toBe("Primitive.NotFound")
        expect((yield* spaces.archive(admin, own.id)).archivedAt).not.toBeNull()
      }),
  )

  it.live("a person who leaves the org loses their private space (private-spaces rule 16)", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const provisioning = yield* SpaceProvisioning.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const admin = yield* user(organizationId, "admin")
      const own = (yield* spaces.list(ada, page)).items.find((space) => space.kind === "private")
      if (!own) return yield* Effect.die(new Error("expected Ada's private space"))
      yield* provisioning.archiveMemberships(organizationId, ada.userId)
      expect((yield* Effect.flip(spaces.get(admin, own.id)))._tag).toBe("Primitive.NotFound")
    }),
  )

  it.live(
    "a member who can edit a space marks it for one shutdown; a second request while it runs changes nothing",
    () =>
      Effect.gen(function* () {
        const spaces = yield* Space.Service
        const database = yield* Database.Service
        const organizationId = yield* Seed.organization()
        const ada = yield* user(organizationId)
        const grace = yield* user(organizationId)
        const [general, personal] = (yield* spaces.list(ada, page)).items
        if (!general || !personal) return yield* Effect.die(new Error("Ada has no spaces"))
        const first = yield* spaces.shutdown(ada, general.id, {})
        yield* spaces.shutdown(ada, general.id, {})
        const epoch = (yield* database.db
          .select({ epoch: Database.Schema.space.shutdown_epoch })
          .from(Database.Schema.space)
          .where(eq(Database.Schema.space.id, general.id))).at(0)?.epoch
        expect({
          shutdown: first.compute.shutdown,
          epoch,
          other: (yield* spaces.shutdown(grace, personal.id, {}).pipe(Effect.flip))._tag,
        }).toEqual({ shutdown: "running", epoch: 1, other: "Primitive.NotFound" })
      }),
  )

  it.live("protects the first organization space from archiving and makes archive retries idempotent", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const owner = yield* user(organizationId, "owner")
      const general = (yield* spaces.list(ada, page)).items.at(0)
      if (!general) return yield* Effect.die(new Error("Expected a general space"))
      expect(general.canArchive).toBe(false)
      expect((yield* Effect.flip(spaces.archive(ada, general.id)))._tag).toBe("Primitive.Forbidden")
      expect((yield* spaces.get(owner, general.id)).canArchive).toBe(false)
      expect(yield* Effect.flip(spaces.archive(owner, general.id))).toMatchObject({
        _tag: "Primitive.Forbidden",
        message: "This space cannot be archived.",
      })
      const team = yield* spaces.create(ada, { name: "Team" })
      const archived = yield* spaces.archive(ada, team.id)
      expect(archived.archivedAt).not.toBeNull()
      expect(yield* spaces.archive(ada, team.id)).toEqual(archived)
      expect((yield* Effect.flip(spaces.get(ada, team.id)))._tag).toBe("Primitive.NotFound")
    }),
  )

  it.live("hides spaces from other organizations and keeps a shared space's inside from non-members", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const members = yield* SpaceMember.Service
      yield* Seed.ren()
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const grace = yield* user(organizationId)
      const admin = yield* user(organizationId, "admin")
      const outsider = yield* user(yield* Seed.organization(), "owner")
      const team = yield* spaces.create(ada, { name: "Team", description: "Where we ship" })
      expect(team.factory.agents).toHaveLength(1)
      const added = yield* members.create(ada, { spaceId: team.id, userId: grace.userId })
      yield* members.archive(ada, added.id)
      const withoutOrganizationRole = { userId: outsider.userId, organizationId, roles: [] }
      expect(yield* Effect.flip(spaces.create(withoutOrganizationRole, { name: "Intruder" }))).toMatchObject({
        _tag: "Primitive.Forbidden",
        message: "Join the organization to create spaces.",
      })
      expect((yield* spaces.list(withoutOrganizationRole, page)).items).toEqual([])

      const seen = yield* spaces.get(grace, team.id)
      expect(seen).toMatchObject({ description: "Where we ship", membershipId: null, canUpdate: false, canJoin: false })
      expect(seen.factory.agents).toEqual([])
      expect((yield* spaces.list(grace, page)).items.map((space) => space.id)).toContain(team.id)
      expect((yield* spaces.list(grace, { ...page, joined: true })).items.map((space) => space.id)).not.toContain(
        team.id,
      )
      expect(yield* members.list(grace, { ...page, spaceId: team.id })).toEqual({ ...page, items: [], total: 0 })
      expect((yield* spaces.get(admin, team.id)).canJoin).toBe(true)

      const refused: Effect.Effect<unknown, { readonly _tag: string }>[] = [
        spaces.update(grace, team.id, { name: "Taken" }),
        spaces.archive(grace, team.id),
        members.create(grace, { spaceId: team.id, userId: grace.userId }),
        members.archive(grace, added.id),
      ]
      const refusals = yield* Effect.forEach(refused, (operation) => Effect.flip(operation))
      expect(refusals.map((failure) => failure._tag)).toEqual([
        "Primitive.Forbidden",
        "Primitive.Forbidden",
        "Primitive.NotFound",
        "Primitive.NotFound",
      ])

      const hidden: Effect.Effect<unknown, { readonly _tag: string }>[] = [
        spaces.get(outsider, team.id),
        spaces.update(outsider, team.id, { name: "Taken" }),
        spaces.archive(outsider, team.id),
        members.create(outsider, { spaceId: team.id, userId: outsider.userId }),
        members.archive(outsider, added.id),
      ]
      const failures = yield* Effect.forEach(hidden, (operation) => Effect.flip(operation))
      expect(failures.map((failure) => failure._tag)).toEqual(hidden.map(() => "Primitive.NotFound"))
      expect(yield* members.list(outsider, { ...page, spaceId: team.id })).toEqual({ ...page, items: [], total: 0 })
      expect((yield* spaces.list(outsider, page)).items.map((space) => space.id)).not.toContain(team.id)
    }),
  )

  it.live("rejects updates to archived spaces and new members in them", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const members = yield* SpaceMember.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const grace = yield* user(organizationId)
      const admin = yield* user(organizationId, "admin")
      const team = yield* spaces.create(ada, { name: "Team" })
      yield* spaces.archive(ada, team.id)
      for (const actor of [ada, admin]) {
        expect((yield* Effect.flip(spaces.update(actor, team.id, { name: "Late" })))._tag).toBe("Primitive.NotFound")
        expect((yield* Effect.flip(members.create(actor, { spaceId: team.id, userId: grace.userId })))._tag).toBe(
          "Primitive.NotFound",
        )
      }
    }),
  )
})

describe("SpaceMember", () => {
  it.live("adds only current organization members, once, and lets any member remove anyone including themselves", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const members = yield* SpaceMember.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const grace = yield* user(organizationId)
      const outsider = yield* user(yield* Seed.organization())
      const team = yield* spaces.create(ada, { name: "Team" })
      expect((yield* Effect.flip(members.create(ada, { spaceId: team.id, userId: outsider.userId })))._tag).toBe(
        "Primitive.Conflict",
      )
      const added = yield* members.create(ada, { spaceId: team.id, userId: grace.userId })
      expect(yield* Effect.flip(members.create(ada, { spaceId: team.id, userId: grace.userId }))).toMatchObject({
        _tag: "Primitive.Conflict",
        message: "The user is already a member of this space.",
      })
      const creator = (yield* members.list(grace, { ...page, spaceId: team.id })).items.at(0)
      if (!creator) return yield* Effect.die(new Error("Expected the space creator"))
      const removed = yield* members.archive(grace, creator.id)
      expect(yield* members.archive(grace, creator.id)).toEqual(removed)
      expect((yield* members.archive(grace, added.id)).archivedAt).not.toBeNull()
      expect((yield* members.list(grace, { ...page, spaceId: team.id })).total).toBe(0)
    }),
  )

  it.live("lists one person's memberships only in spaces the caller may list", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const members = yield* SpaceMember.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const grace = yield* user(organizationId)
      const henry = yield* user(organizationId)
      const shared = yield* spaces.create(ada, { name: "Shared" })
      const hidden = yield* spaces.create(ada, { name: "Hidden" })
      yield* members.create(ada, { spaceId: shared.id, userId: grace.userId })
      yield* members.create(ada, { spaceId: shared.id, userId: henry.userId })
      yield* members.create(ada, { spaceId: hidden.id, userId: grace.userId })
      const general = (yield* spaces.list(henry, page)).items.find((space) => space.name === "General Space")
      if (!general) return yield* Effect.die(new Error("Expected the General space"))
      const seen = (yield* members.list(henry, { ...page, userId: grace.userId })).items.map((item) => item.spaceId)
      expect(seen).toHaveLength(2)
      expect(seen).toContain(shared.id)
      expect(seen).toContain(general.id)
      expect((yield* members.list(henry, { ...page, userId: grace.userId, pageSize: 1 })).total).toBe(2)
    }),
  )

  it.live(
    "requires a pending organization invitation for email assignments, which grant no access until accepted",
    () =>
      Effect.gen(function* () {
        const spaces = yield* Space.Service
        const members = yield* SpaceMember.Service
        const provisioning = yield* SpaceProvisioning.Service
        const organizationId = yield* Seed.organization()
        const ada = yield* user(organizationId)
        const team = yield* spaces.create(ada, { name: "Team" })
        yield* Seed.invitation({
          organizationId,
          inviterId: ada.userId,
          email: "canceled@example.com",
          status: "canceled",
        })
        yield* Seed.invitation({
          organizationId,
          inviterId: ada.userId,
          email: "late@example.com",
          expiresAt: new Date(Date.now() - 60_000),
        })
        expect(
          (yield* Effect.flip(members.create(ada, { spaceId: team.id, email: "canceled@example.com" })))._tag,
        ).toBe("Primitive.Conflict")
        const assignment = yield* members.create(ada, { spaceId: team.id, email: " Late@Example.com " })
        expect(assignment).toMatchObject({ status: "pending", email: "late@example.com" })
        const duplicate = yield* Effect.flip(members.create(ada, { spaceId: team.id, email: "late@example.com" }))
        expect(duplicate).toMatchObject({
          _tag: "Primitive.Conflict",
          message: "This email is already pending in this space.",
        })
        expect((yield* spaces.get(ada, team.id)).memberCount).toBe(1)
        const pendingOnly = yield* members.list(ada, { ...page, spaceId: team.id, status: "pending" })
        expect(pendingOnly.items.map((member) => member.id)).toEqual([assignment.id])
        expect((yield* members.list(ada, { ...page, spaceId: team.id })).total).toBe(2)

        const late = yield* Seed.user({ name: "Late", email: "late@example.com" })
        yield* Seed.member(organizationId, late.id, "member")
        yield* provisioning.activatePendingMemberships(organizationId, late)
        const statuses = (yield* members.list(ada, { ...page, spaceId: team.id })).items.map((member) => member.status)
        expect(statuses).toEqual(["active", "active"])
        expect((yield* spaces.get({ userId: late.id, organizationId, roles: ["member"] }, team.id)).memberCount).toBe(2)
      }),
  )

  it.live("revokes access on organization departure and does not restore it on rejoin", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const provisioning = yield* SpaceProvisioning.Service
      const database = yield* Database.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const team = yield* spaces.create(ada, { name: "Team" })
      yield* database.db
        .delete(Database.Schema.member)
        .where(
          and(eq(Database.Schema.member.organizationId, organizationId), eq(Database.Schema.member.userId, ada.userId)),
        )
      yield* provisioning.archiveMemberships(organizationId, ada.userId)
      yield* Seed.member(organizationId, ada.userId, "member")
      yield* provisioning.createInitialMemberships(organizationId, { id: ada.userId, name: "Ada", email: ada.email })
      const names = (yield* spaces.list(ada, page)).items.map((space) => space.name)
      expect(names).toEqual(["General Space", "Team", "Ada's Personal Space"])
      expect((yield* spaces.list(ada, { ...page, joined: true })).items.map((space) => space.name)).toEqual([
        "General Space",
        "Ada's Personal Space",
      ])
      expect((yield* spaces.get(ada, team.id)).membershipId).toBeNull()
    }),
  )
})

describe("Space archive and agents", () => {
  it.live("a space that owns a live agent cannot be archived, and the error names the agents", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const database = yield* Database.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const factory = yield* spaces.create(ada, { name: "Factory" })
      const agentId = Agent.ID.create()
      yield* database.db.insert(Database.Schema.agent).values({
        id: agentId,
        organization_id: organizationId,
        owner_space_id: factory.id,
        name: "build",
        is_subagent: false,
      })
      const refused = yield* Effect.flip(spaces.archive(ada, factory.id))
      expect(refused._tag).toBe("Primitive.Conflict")
      expect(refused.message).toContain("build")
      yield* database.db
        .update(Database.Schema.agent)
        .set({ archived_at: new Date() })
        .where(eq(Database.Schema.agent.id, agentId))
      expect((yield* spaces.archive(ada, factory.id)).archivedAt).not.toBeNull()
    }),
  )

  it.live("archiving a space removes the channel mappings to it and archives its schedules (schedules S29)", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const database = yield* Database.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const eng = yield* spaces.create(ada, { name: "Eng" })
      const kept = yield* spaces.create(ada, { name: "Kept" })
      const installId = ChannelInstall.ID.create()
      yield* database.db.insert(Database.Schema.channel_install).values({
        id: installId,
        organization_id: organizationId,
        provider: "github",
        workspace: `${Date.now()}`,
        name: "acme",
      })
      yield* database.db.insert(Database.Schema.channel_mapping).values([
        {
          id: ChannelMapping.ID.create(),
          install_id: installId,
          place: "8812",
          place_name: "acme/api",
          space_id: eng.id,
        },
        {
          id: ChannelMapping.ID.create(),
          install_id: installId,
          place: "8813",
          place_name: "acme/web",
          space_id: kept.id,
        },
      ])
      yield* database.db.insert(Database.Schema.schedule).values(
        [eng.id, kept.id].map((spaceId) => ({
          id: Schedule.ID.create(),
          organization_id: organizationId,
          space_id: spaceId,
          slug: "digest",
          name: "Digest",
          owner_id: ada.userId,
          cron: "0 9 * * *",
          time_zone: "UTC",
          message: "Digest.",
          next_run_at: new Date(Date.now() + 3_600_000),
        })),
      )
      yield* spaces.archive(ada, eng.id)
      expect(
        (yield* database.db.select().from(Database.Schema.channel_mapping)).map((mapping) => mapping.space_id),
      ).toEqual([kept.id])
      expect(
        (yield* database.db
          .select({ spaceId: Database.Schema.schedule.space_id })
          .from(Database.Schema.schedule)
          .where(isNull(Database.Schema.schedule.archived_at))).map((row) => row.spaceId),
      ).toEqual([kept.id])
    }),
  )
})

describe("Space factory", () => {
  it.live(
    "the factory keeps usable agents in order, a read drops the ones no longer usable with their edges, and it starts as ren",
    () =>
      Effect.gen(function* () {
        const spaces = yield* Space.Service
        const database = yield* Database.Service
        yield* Seed.ren()
        const ren = (yield* database.db
          .select({ id: Database.Schema.agent.id })
          .from(Database.Schema.agent)
          .where(and(eq(Database.Schema.agent.name, "ren"), isNull(Database.Schema.agent.organization_id)))).at(0)?.id
        if (!ren) return yield* Effect.die(new Error("The seed wrote no ren agent"))
        const organizationId = yield* Seed.organization()
        const ada = yield* user(organizationId)
        const factory = yield* spaces.create(ada, { name: "Factory" })
        const other = yield* spaces.create(ada, { name: "Other" })
        expect(factory.factory).toEqual({ maxHandoffs: 20, agents: [{ agentId: ren }] })
        const owner = { organizationId, spaceId: factory.id }
        const plan = yield* Seed.agent(owner, "plan", { isSubagent: false })
        const build = yield* Seed.agent(owner, "build", { isSubagent: false })
        const helper = yield* Seed.agent(owner, "helper", { isSubagent: true })
        const elsewhere = yield* Seed.agent({ organizationId, spaceId: other.id }, "elsewhere", { isSubagent: false })
        expect((yield* spaces.get(ada, factory.id)).factory.agents).toEqual([])
        const stored = {
          maxHandoffs: 5,
          agents: [
            { agentId: build, to: [{ agentId: plan, max: 2, else: ren }, { agentId: ren }] },
            { agentId: plan, maxRuns: 3 },
            { agentId: ren },
          ],
        }
        expect((yield* spaces.update(ada, factory.id, { factory: stored })).factory).toEqual(stored)
        for (const unusable of [elsewhere, helper, "agt_missing", "plan"]) {
          expect(
            (yield* Effect.flip(
              spaces.update(ada, factory.id, { factory: { maxHandoffs: 5, agents: [{ agentId: unusable }] } }),
            ))._tag,
          ).toBe("Primitive.Invalid")
        }
        expect(
          (yield* Effect.flip(
            spaces.update(ada, factory.id, {
              factory: { maxHandoffs: 5, agents: [{ agentId: build, to: [{ agentId: build }] }] },
            }),
          )).message,
        ).toBe(`${build} cannot hand off to itself.`)
        yield* database.db
          .update(Database.Schema.agent)
          .set({ archived_at: new Date() })
          .where(eq(Database.Schema.agent.id, plan))
        expect((yield* spaces.get(ada, factory.id)).factory).toEqual({
          maxHandoffs: 5,
          agents: [{ agentId: build, to: [{ agentId: ren }] }, { agentId: ren }],
        })
        expect(
          yield* database.db
            .select({ factory: Database.Schema.space.factory })
            .from(Database.Schema.space)
            .where(eq(Database.Schema.space.id, factory.id)),
        ).toEqual([{ factory: stored }])
      }),
  )

  it.live("saving a factory that chains two agents completes the organization's factory.created onboarding step", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const onboarding = yield* Onboarding.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const space = yield* spaces.create(ada, { name: "Factory" })
      const plan = yield* Seed.agent({ organizationId, spaceId: space.id }, "plan", { isSubagent: false })
      const build = yield* Seed.agent({ organizationId, spaceId: space.id }, "build", { isSubagent: false })
      const created = Effect.map(
        onboarding.get(ada),
        (info) =>
          info.organization.steps.find((state) => state.step === Onboarding.steps.organization.factoryCreated)
            ?.completedAt ?? null,
      )
      yield* spaces.update(ada, space.id, { factory: { maxHandoffs: 5, agents: [{ agentId: plan }] } })
      expect(yield* created).toBeNull()
      yield* spaces.update(ada, space.id, {
        factory: { maxHandoffs: 5, agents: [{ agentId: plan, to: [{ agentId: build }] }, { agentId: build }] },
      })
      expect(yield* created).not.toBeNull()
    }),
  )
})

describe("Space and agents acting in a session", () => {
  it.live(
    "an agent acts as its sender in every space, except the sender's private space when its chat is elsewhere (AC17, AC18)",
    () =>
      Effect.gen(function* () {
        const spaces = yield* Space.Service
        const organizationId = yield* Seed.organization()
        const ada = yield* user(organizationId)
        const factory = yield* spaces.create(ada, { name: "Factory" })
        const other = yield* spaces.create(ada, { name: "Other" })
        const own = (yield* spaces.list(ada, page)).items.find((space) => space.kind === "private")
        if (!own) return yield* Effect.die(new Error("expected Ada's private space"))
        const agent = {
          ...ada,
          agent: { agentId: Agent.ID.create(), sessionId: Session.ID.create(), spaceId: factory.id, fence: own.id },
        }
        expect((yield* spaces.get(agent, other.id)).id).toBe(other.id)
        expect((yield* spaces.update(agent, other.id, { name: "Renamed" })).name).toBe("Renamed")
        expect((yield* Effect.flip(spaces.get(agent, own.id)))._tag).toBe("Primitive.NotFound")
        expect((yield* spaces.list(agent, page)).items.map((space) => space.id)).not.toContain(own.id)
      }),
  )
})

describe("SpaceInviteLink", () => {
  it.live("an organization member who opens the link joins the space, and each join counts one use", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const links = yield* SpaceInviteLink.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const grace = yield* user(organizationId)
      const design = yield* spaces.create(ada, { name: "Design" })
      const link = yield* links.get(ada, design.id)
      expect(link.uses).toBe(0)
      expect(yield* links.get(ada, design.id)).toEqual(link)
      expect(yield* links.preview(grace.userId, link.token)).toMatchObject({
        state: "joinable",
        space: { id: design.id, name: "Design" },
      })
      expect(yield* links.accept(grace.userId, link.token)).toEqual({
        organizationId,
        spaceId: design.id,
        slug: design.slug,
      })
      expect((yield* links.preview(grace.userId, link.token)).state).toBe("member")
      yield* links.accept(grace.userId, link.token)
      expect((yield* links.get(ada, design.id)).uses).toBe(1)
      expect((yield* spaces.get(grace, design.id)).membershipId).not.toBeNull()
    }),
  )

  it.live("joining through the link closes the person's pending request to join the space", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const requests = yield* SpaceJoinRequest.Service
      const links = yield* SpaceInviteLink.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const grace = yield* user(organizationId)
      const design = yield* spaces.create(ada, { name: "Design" })
      const request = yield* requests.create(grace, { spaceId: design.id })
      yield* links.accept(grace.userId, (yield* links.get(ada, design.id)).token)
      expect((yield* requests.list(ada, { spaceId: design.id, page: 1, pageSize: 50 })).items).toMatchObject([
        { id: request.id, status: "cancelled" },
      ])
    }),
  )

  it.live("only members of a shared space read or reset its link", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const links = yield* SpaceInviteLink.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const grace = yield* user(organizationId)
      const design = yield* spaces.create(ada, { name: "Design" })
      const own = (yield* spaces.list(ada, { page: 1, pageSize: 50 })).items.find((space) => space.kind === "private")
      expect((yield* Effect.flip(links.get(grace, design.id)))._tag).toBe("Primitive.Forbidden")
      expect((yield* Effect.flip(links.reset(grace, design.id)))._tag).toBe("Primitive.Forbidden")
      expect((yield* Effect.flip(links.get(ada, own?.id ?? design.id)))._tag).toBe("Primitive.Forbidden")
    }),
  )

  it.live("someone outside the organization is refused and learns only the organization's name", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const links = yield* SpaceInviteLink.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const stranger = yield* user(yield* Seed.organization())
      const design = yield* spaces.create(ada, { name: "Design" })
      const link = yield* links.get(ada, design.id)
      expect(yield* links.preview(stranger.userId, link.token)).toEqual({
        state: "outside",
        organization: { id: organizationId, name: "Northstar" },
        space: null,
      })
      expect(yield* Effect.flip(links.accept(stranger.userId, link.token))).toMatchObject({
        _tag: "Primitive.Forbidden",
        message: "This link is for people in Northstar. Ask an admin to invite you.",
      })
      expect((yield* links.get(ada, design.id)).uses).toBe(0)
    }),
  )

  it.live("a reset stops the old link and starts a new one at zero uses", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const links = yield* SpaceInviteLink.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const grace = yield* user(organizationId)
      const design = yield* spaces.create(ada, { name: "Design" })
      const old = yield* links.get(ada, design.id)
      const fresh = yield* links.reset(ada, design.id)
      expect(fresh.token).not.toBe(old.token)
      expect(yield* links.get(ada, design.id)).toEqual(fresh)
      expect((yield* links.preview(grace.userId, old.token)).state).toBe("invalid")
      expect((yield* Effect.flip(links.accept(grace.userId, old.token)))._tag).toBe("Primitive.NotFound")
      expect((yield* links.accept(grace.userId, fresh.token)).spaceId).toBe(design.id)
    }),
  )

  it.live("archiving the space stops its link", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const links = yield* SpaceInviteLink.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* user(organizationId)
      const grace = yield* user(organizationId)
      const design = yield* spaces.create(ada, { name: "Design" })
      const link = yield* links.get(ada, design.id)
      yield* spaces.archive(ada, design.id)
      expect((yield* links.preview(grace.userId, link.token)).state).toBe("invalid")
      expect((yield* Effect.flip(links.accept(grace.userId, link.token)))._tag).toBe("Primitive.NotFound")
    }),
  )
})

const setup = Effect.fnUntraced(function* () {
  const spaces = yield* Space.Service
  const organizationId = yield* Seed.organization()
  const ada = yield* user(organizationId)
  const team = yield* spaces.create(ada, { name: "Team" })
  return { spaces, organizationId, ada, team }
})

const memberRows = Effect.fnUntraced(function* (spaceId: SpaceSchema.ID, userId: Auth.UserID) {
  const database = yield* Database.Service
  return yield* database.db
    .select({ id: Database.Schema.space_member.id })
    .from(Database.Schema.space_member)
    .where(
      and(
        eq(Database.Schema.space_member.space_id, spaceId),
        eq(Database.Schema.space_member.user_id, userId),
        isNull(Database.Schema.space_member.archived_at),
      ),
    )
})

describe("SpaceJoinRequest", () => {
  it.live("any role asks once for a shared space it is not in; a private space and a member are refused", () =>
    Effect.gen(function* () {
      const requests = yield* SpaceJoinRequest.Service
      const { spaces, organizationId, ada, team } = yield* setup()
      const grace = yield* user(organizationId)
      const admin = yield* user(organizationId, "admin")
      const owner = yield* user(organizationId, "owner")
      yield* Effect.forEach([grace, admin, owner], (asker) =>
        Effect.gen(function* () {
          expect(yield* spaces.get(asker, team.id)).toMatchObject({ canRequestJoin: true, joinRequestId: null })
          const request = yield* requests.create(asker, { spaceId: team.id, note: "  Let me in  " })
          expect(request).toMatchObject({
            spaceId: team.id,
            userId: asker.userId,
            note: "Let me in",
            status: "pending",
            decidedBy: null,
            decidedAt: null,
          })
          expect(yield* spaces.get(asker, team.id)).toMatchObject({ canRequestJoin: false, joinRequestId: request.id })
          expect((yield* Effect.flip(requests.create(asker, { spaceId: team.id })))._tag).toBe("Primitive.Conflict")
        }),
      )
      expect(yield* spaces.get(ada, team.id)).toMatchObject({ canRequestJoin: false, joinRequestId: null })
      expect((yield* Effect.flip(requests.create(ada, { spaceId: team.id })))._tag).toBe("Primitive.Conflict")
      const personal = (yield* spaces.list(ada, page)).items.find((space) => space.kind === "private")
      if (!personal) return yield* Effect.die(new Error("expected Ada's private space"))
      expect(yield* spaces.get(grace, personal.id).pipe(Effect.flip)).toMatchObject({ _tag: "Primitive.NotFound" })
      expect((yield* Effect.flip(requests.create(grace, { spaceId: personal.id })))._tag).toBe("Primitive.NotFound")
      expect((yield* spaces.get(admin, personal.id)).canRequestJoin).toBe(false)
      expect((yield* Effect.flip(requests.create(admin, { spaceId: personal.id })))._tag).toBe("Primitive.Forbidden")
    }),
  )

  it.live("only members of the space list, approve and decline; the asker sees and cancels their own", () =>
    Effect.gen(function* () {
      const requests = yield* SpaceJoinRequest.Service
      const { organizationId, ada, team } = yield* setup()
      const grace = yield* user(organizationId)
      const admin = yield* user(organizationId, "admin")
      const request = yield* requests.create(grace, { spaceId: team.id })
      expect((yield* requests.list(ada, { ...page, spaceId: team.id })).items.map((item) => item.id)).toEqual([
        request.id,
      ])
      expect((yield* requests.list(grace, { ...page, spaceId: team.id })).total).toBe(0)
      expect((yield* requests.list(admin, { ...page, spaceId: team.id })).total).toBe(0)
      expect((yield* requests.list(grace, page)).items.map((item) => item.id)).toEqual([request.id])
      expect((yield* requests.list(ada, page)).total).toBe(0)
      expect((yield* requests.list(ada, { ...page, spaceId: team.id, status: "approved" })).total).toBe(0)
      expect((yield* Effect.flip(requests.approve(grace, request.id, {})))._tag).toBe("Primitive.Forbidden")
      expect((yield* Effect.flip(requests.decline(grace, request.id, {})))._tag).toBe("Primitive.Forbidden")
      expect((yield* Effect.flip(requests.approve(admin, request.id, {})))._tag).toBe("Primitive.NotFound")
      expect((yield* Effect.flip(requests.cancel(admin, request.id, {})))._tag).toBe("Primitive.NotFound")
      expect((yield* Effect.flip(requests.cancel(ada, request.id, {})))._tag).toBe("Primitive.Forbidden")
      const cancelled = yield* requests.cancel(grace, request.id, {})
      expect(cancelled).toMatchObject({ status: "cancelled", decidedBy: grace.userId })
      expect((yield* Effect.flip(requests.cancel(grace, request.id, {})))._tag).toBe("Primitive.Conflict")
      expect((yield* Effect.flip(requests.approve(ada, request.id, {})))._tag).toBe("Primitive.Conflict")
    }),
  )

  it.live("approving adds the member and closes the request; a declined person can ask again", () =>
    Effect.gen(function* () {
      const requests = yield* SpaceJoinRequest.Service
      const { spaces, organizationId, ada, team } = yield* setup()
      const grace = yield* user(organizationId)
      const first = yield* requests.create(grace, { spaceId: team.id })
      expect(yield* requests.decline(ada, first.id, {})).toMatchObject({ status: "declined", decidedBy: ada.userId })
      expect(yield* memberRows(team.id, grace.userId)).toHaveLength(0)
      const second = yield* requests.create(grace, { spaceId: team.id })
      expect(second.id).not.toBe(first.id)
      expect(yield* requests.approve(ada, second.id, {})).toMatchObject({ status: "approved", decidedBy: ada.userId })
      expect(yield* memberRows(team.id, grace.userId)).toHaveLength(1)
      expect(yield* spaces.get(grace, team.id)).toMatchObject({ canRequestJoin: false, joinRequestId: null })
      expect((yield* spaces.list(grace, { ...page, joined: true })).items.map((space) => space.id)).toContain(team.id)
      expect((yield* spaces.get(ada, team.id)).memberCount).toBe(2)
      expect((yield* Effect.flip(requests.decline(ada, second.id, {})))._tag).toBe("Primitive.Conflict")
    }),
  )

  it.live("approving a person who is already a member closes the request without a second row", () =>
    Effect.gen(function* () {
      const requests = yield* SpaceJoinRequest.Service
      const { organizationId, ada, team } = yield* setup()
      const grace = yield* user(organizationId)
      const request = yield* requests.create(grace, { spaceId: team.id })
      yield* Seed.join(team.id, grace.userId)
      expect(yield* requests.approve(ada, request.id, {})).toMatchObject({ status: "approved" })
      expect(yield* memberRows(team.id, grace.userId)).toHaveLength(1)
    }),
  )

  it.live("a pending request closes when the person joins another way", () =>
    Effect.gen(function* () {
      const requests = yield* SpaceJoinRequest.Service
      const members = yield* SpaceMember.Service
      const { organizationId, ada, team } = yield* setup()
      const grace = yield* user(organizationId)
      const admin = yield* user(organizationId, "admin")
      const added = yield* requests.create(grace, { spaceId: team.id })
      const joined = yield* requests.create(admin, { spaceId: team.id })
      yield* members.create(ada, { spaceId: team.id, userId: grace.userId })
      yield* members.create(admin, { spaceId: team.id, userId: admin.userId })
      const mine = (actor: typeof grace) => requests.list(actor, { ...page, status: "cancelled" })
      expect((yield* mine(grace)).items.map((item) => item.id)).toEqual([added.id])
      expect((yield* mine(admin)).items.map((item) => item.id)).toEqual([joined.id])
      expect((yield* requests.list(ada, { ...page, spaceId: team.id, status: "pending" })).total).toBe(0)
    }),
  )

  it.live("a pending request closes when its space is archived or the person leaves the organization", () =>
    Effect.gen(function* () {
      const requests = yield* SpaceJoinRequest.Service
      const provisioning = yield* SpaceProvisioning.Service
      const { spaces, organizationId, ada, team } = yield* setup()
      const other = yield* spaces.create(ada, { name: "Other" })
      const grace = yield* user(organizationId)
      const heidi = yield* user(organizationId)
      yield* requests.create(grace, { spaceId: team.id })
      yield* requests.create(grace, { spaceId: other.id })
      yield* requests.create(heidi, { spaceId: other.id })
      yield* spaces.archive(ada, team.id)
      expect((yield* requests.list(grace, { ...page, status: "pending" })).items.map((item) => item.spaceId)).toEqual([
        other.id,
      ])
      yield* provisioning.archiveMemberships(organizationId, grace.userId)
      expect((yield* requests.list(grace, { ...page, status: "pending" })).total).toBe(0)
      expect((yield* requests.list(heidi, { ...page, status: "pending" })).total).toBe(1)
      expect((yield* requests.list(ada, { ...page, spaceId: other.id, status: "pending" })).items).toHaveLength(1)
    }),
  )
})
