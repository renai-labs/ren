import { describe, expect } from "bun:test"
import { Testing } from "@ren/db/testing"
import type { Auth } from "@ren/schema/auth"
import { Effect, Layer } from "effect"
import { Access } from "../src/access.js"
import { EgressControl } from "../src/egress-control.js"
import { Onboarding } from "../src/onboarding.js"
import { OrganizationInvitation } from "../src/organization-invitation.js"
import { OrganizationMember } from "../src/organization-member.js"
import { Space } from "../src/space.js"
import { SpaceProvisioning } from "../src/space/provisioning.js"
import { BrainProviders } from "./lib/brain-providers.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(
  Layer.mergeAll(
    Space.layer.pipe(Layer.provide(Onboarding.layer), Layer.provide(BrainProviders.none)),
    SpaceProvisioning.layer,
    OrganizationMember.layer,
    OrganizationInvitation.layer,
  ).pipe(Layer.provideMerge(Layer.mergeAll(Access.layer, EgressControl.layerNone)), Layer.provideMerge(Testing.layer)),
)

const page = { page: 1, pageSize: 50 }

const person = Effect.fnUntraced(function* (
  organizationId: Auth.OrganizationID,
  role: "owner" | "admin" | "member",
  name: string,
) {
  const provisioning = yield* SpaceProvisioning.Service
  const seeded = yield* Seed.user({ name })
  yield* Seed.member(organizationId, seeded.id, role)
  yield* provisioning.createInitialMemberships(organizationId, seeded)
  return { userId: seeded.id, organizationId, roles: [role], email: seeded.email }
})

const unreachable = {
  invite: () => Effect.die(new Error("Ren asked Better Auth for an invitation that it should refuse itself.")),
  cancel: () => Effect.die(new Error("Ren asked Better Auth to cancel an invitation that it should refuse itself.")),
}

describe("OrganizationMember", () => {
  it.live("any member lists the organization's members with their roles, and no one from elsewhere", () =>
    Effect.gen(function* () {
      const members = yield* OrganizationMember.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* person(organizationId, "owner", "Ada")
      yield* person(organizationId, "admin", "Grace")
      const linus = yield* person(organizationId, "member", "Linus")
      yield* person(yield* Seed.organization(), "owner", "Elsewhere")
      const listed = yield* members.list(linus, page)
      expect(listed.total).toBe(3)
      expect(listed.items.map((member) => [member.name, member.role])).toEqual([
        ["Ada", "owner"],
        ["Grace", "admin"],
        ["Linus", "member"],
      ])
      expect(listed.items[0]).toMatchObject({ userId: ada.userId, email: ada.email })
    }),
  )
})

describe("OrganizationInvitation", () => {
  it.live("only admins and owners see invitations, and a member can neither invite nor cancel", () =>
    Effect.gen(function* () {
      const invitations = yield* OrganizationInvitation.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* person(organizationId, "owner", "Ada")
      const linus = yield* person(organizationId, "member", "Linus")
      const pending = yield* Seed.invitation({ organizationId, inviterId: ada.userId, email: "pending@example.com" })
      yield* Seed.invitation({
        organizationId,
        inviterId: ada.userId,
        email: "late@example.com",
        expiresAt: new Date(Date.now() - 60_000),
      })
      expect(
        (yield* invitations.list(ada, page)).items
          .map((invitation) => [invitation.email, invitation.status])
          .toSorted(),
      ).toEqual([
        ["late@example.com", "expired"],
        ["pending@example.com", "pending"],
      ])
      expect((yield* invitations.list(linus, page)).total).toBe(0)
      const refused = yield* Effect.flip(
        invitations.create(linus, { email: "new@example.com", role: "member", spaceIds: [] }, unreachable.invite),
      )
      expect(refused._tag).toBe("Primitive.Forbidden")
      expect((yield* Effect.flip(invitations.cancel(linus, pending, unreachable.cancel)))._tag).toBe(
        "Primitive.Forbidden",
      )
    }),
  )

  it.live("an admin adds an invited person only to shared spaces that the admin is in", () =>
    Effect.gen(function* () {
      const spaces = yield* Space.Service
      const invitations = yield* OrganizationInvitation.Service
      const organizationId = yield* Seed.organization()
      const ada = yield* person(organizationId, "owner", "Ada")
      const grace = yield* person(organizationId, "admin", "Grace")
      const design = yield* spaces.create(ada, { name: "Design" })
      expect(
        yield* Effect.flip(
          invitations.create(
            grace,
            { email: "new@example.com", role: "member", spaceIds: [design.id] },
            unreachable.invite,
          ),
        ),
      ).toMatchObject({ _tag: "Primitive.Invalid", field: "spaceIds" })
    }),
  )
})
