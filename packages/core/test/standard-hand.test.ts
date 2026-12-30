import { describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { Brain } from "@ren/schema/brain"
import { MachineProvider } from "@ren/schema/machine-provider"
import { SessionHand } from "@ren/schema/session-hand"
import { eq } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { Machines } from "../src/machines.js"
import { Access } from "../src/access.js"
import { EgressControl } from "../src/egress-control.js"
import { Onboarding } from "../src/onboarding.js"
import { Space } from "../src/space.js"
import { StandardHand } from "../src/standard-hand.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(Testing.layer)

const own = { id: "own", canColocate: true, needsHand: false }
const cloud = { id: "cloud", canColocate: false, needsHand: true }

const providers = (all: ReadonlyArray<Parameters<typeof TestProvider.make>[0]>) =>
  all.map((options) => Effect.map(TestProvider.make(options), (probe) => probe.provider))

// oxlint-disable-next-line ren/no-comments -- One Ren server at its start, with these brain providers; the first is the default of the deployment.
const registries = (brains: ReadonlyArray<typeof own>, hands: Parameters<typeof TestProvider.make>[0]) =>
  Machines.layer(providers([...brains, hands]))

const withImage = { systemImage: "ren:1" }

const startsWith = (brains: ReadonlyArray<typeof own>, hands: Parameters<typeof TestProvider.make>[0] = withImage) =>
  StandardHand.store.pipe(Effect.provide(registries(brains, hands)))

const spacesOf = (brains: ReadonlyArray<typeof own>, hands: Parameters<typeof TestProvider.make>[0]) =>
  Layer.build(
    Layer.fresh(Space.layer).pipe(
      Layer.provide(registries(brains, hands)),
      Layer.provide(Layer.mergeAll(Access.layer, EgressControl.layerNone, Onboarding.layer)),
    ),
  ).pipe(Effect.map((context) => Context.get(context, Space.Service)))

const placed = Effect.fnUntraced(function* (options: {
  readonly provider: string | null
  readonly space: MachineProvider.Placement
  readonly chat: MachineProvider.Placement
  readonly brainRunsOn?: string
}) {
  const database = yield* Database.Service
  const owner = yield* Seed.owner()
  const template = yield* Seed.machineTemplate(owner.organizationId)
  const templateFor = (placement: MachineProvider.Placement) => (placement === "remote" ? template : null)
  yield* database.db
    .update(Database.Schema.space)
    .set({
      brain_provider: options.provider ? MachineProvider.ID.make(options.provider) : null,
      hand_placement: options.space,
      hand_template_id: templateFor(options.space),
    })
    .where(eq(Database.Schema.space.id, owner.spaceId))
  const sessionId = yield* Seed.session(owner)
  yield* Seed.updateMachine(Brain.ofSession(sessionId), { provider: options.brainRunsOn ?? null })
  yield* database.db.insert(Database.Schema.session_hand).values({
    id: SessionHand.ID.create(),
    session_id: sessionId,
    placement: options.chat,
    template_id: templateFor(options.chat),
  })
  return Effect.gen(function* () {
    const space = (yield* database.db
      .select({ placement: Database.Schema.space.hand_placement })
      .from(Database.Schema.space)
      .where(eq(Database.Schema.space.id, owner.spaceId))).at(0)
    const chat = (yield* database.db
      .select({ placement: Database.Schema.session_hand.placement })
      .from(Database.Schema.session_hand)
      .where(eq(Database.Schema.session_hand.session_id, sessionId))).at(0)
    return [space?.placement, chat?.placement]
  })
})

describe("StandardHand.store", () => {
  it.live(
    "gives the standard machine only to the chats, and the spaces that name their provider, whose brain needs a hand and has none",
    () =>
      Effect.gen(function* () {
        const cases = {
          "no hand": yield* placed({ provider: null, space: "none", chat: "none" }),
          "the brain's machine": yield* placed({ provider: "cloud", space: "colocated", chat: "colocated" }),
          "a template": yield* placed({ provider: "cloud", space: "remote", chat: "remote" }),
          "a brain with its own hand": yield* placed({ provider: "own", space: "colocated", chat: "none" }),
          "a provider that this Ren does not know": yield* placed({
            provider: "gone",
            space: "none",
            chat: "colocated",
          }),
          "a brain that still runs on its own machine": yield* placed({
            provider: "cloud",
            space: "colocated",
            chat: "colocated",
            brainRunsOn: "own",
          }),
        }
        expect(yield* startsWith([cloud, own])).toEqual({ chats: 2, spaces: 2 })
        expect(yield* Effect.all(cases)).toEqual({
          "no hand": ["none", "standard"],
          "the brain's machine": ["standard", "standard"],
          "a template": ["remote", "remote"],
          "a brain with its own hand": ["colocated", "none"],
          "a provider that this Ren does not know": ["none", "colocated"],
          "a brain that still runs on its own machine": ["standard", "colocated"],
        })
        expect(yield* startsWith([cloud, own])).toEqual({ chats: 0, spaces: 0 })
      }),
  )

  it.live("changes nothing when the default brain has its own hand, or when no machine works without a template", () =>
    Effect.gen(function* () {
      const read = yield* placed({ provider: null, space: "none", chat: "colocated" })
      expect(yield* startsWith([own])).toEqual({ chats: 0, spaces: 0 })
      expect(yield* startsWith([own, cloud])).toEqual({ chats: 0, spaces: 0 })
      expect(yield* startsWith([], {})).toEqual({ chats: 0, spaces: 0 })
      expect(yield* read).toEqual(["none", "colocated"])
    }),
  )

  it.live("a start after an older server ran again changes what that server wrote", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const read = yield* placed({ provider: "cloud", space: "none", chat: "none" })
      yield* startsWith([cloud])
      yield* sql`update session_hand set placement = 'colocated'`
      yield* sql`update space set hand_placement = 'none'`
      expect(yield* startsWith([cloud])).toEqual({ chats: 1, spaces: 1 })
      expect(yield* read).toEqual(["standard", "standard"])
    }),
  )

  it.live("two servers that start together change every chat one time and do not deadlock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const owner = yield* Seed.owner()
      const brainId = Brain.ID.create()
      yield* Seed.session({ ...owner, brainId })
      yield* sql`insert into agent_session
        (id, brain_id, organization_id, space_id, created_by, root_id, harness, start_input)
        select 'ses_many_' || n, brain_id, organization_id, space_id, created_by, 'ses_many_' || n, harness, start_input
        from agent_session, generate_series(1, 1700) n`
      yield* sql`insert into session_hand (id, session_id, placement)
        select 'shd_' || md5(id), id, case when length(id) % 2 = 0 then 'none' else 'colocated' end from agent_session`
      const stored = yield* Effect.all([startsWith([]), startsWith([])], { concurrency: 2 })
      expect(stored.map((each) => each.chats).reduce((sum, count) => sum + count)).toBe(1701)
      expect(yield* sql`select placement, count(*)::int as chats from session_hand group by placement`).toEqual([
        { placement: "standard", chats: 1701 },
      ])
    }),
  )
})

describe("the standard machine of a space", () => {
  const adminOf = Effect.fnUntraced(function* () {
    const owner = yield* Seed.owner()
    return {
      spaceId: owner.spaceId,
      actor: { userId: owner.createdBy, organizationId: owner.organizationId, roles: ["owner"] },
    }
  })

  it.live(
    "a deployment without one refuses it, and says why the chats of a brain that needs a hand have no tools",
    () =>
      Effect.gen(function* () {
        const admin = yield* adminOf()
        const local = yield* spacesOf([own], {})
        const refused = yield* local
          .update(admin.actor, admin.spaceId, { hand: { placement: "standard" } })
          .pipe(Effect.flip)
        expect(refused).toMatchObject({ _tag: "Primitive.Invalid", field: "hand" })
        const space = yield* local.get(admin.actor, admin.spaceId)
        expect([space.defaultHand.placement, space.handProblem]).toEqual(["colocated", undefined])
        const remote = yield* spacesOf([cloud], {})
        expect((yield* remote.get(admin.actor, admin.spaceId)).handProblem).toBe(StandardHand.missing)
        const ready = yield* spacesOf([cloud], withImage)
        expect((yield* ready.get(admin.actor, admin.spaceId)).handProblem).toBeUndefined()
      }),
  )

  it.live("a space that names no brain provider goes back to the brain's machine with its deployment", () =>
    Effect.gen(function* () {
      const admin = yield* adminOf()
      const template = yield* Seed.machineTemplate(admin.actor.organizationId)
      const remote = yield* spacesOf([], withImage)
      yield* remote.update(admin.actor, admin.spaceId, {
        hand: { placement: "remote", environmentTemplateId: template },
      })
      const updated = yield* remote.update(admin.actor, admin.spaceId, { hand: { placement: "standard" } })
      expect(updated.defaultHand).toEqual({ placement: "standard" })
      const local = yield* spacesOf([own], withImage)
      expect((yield* local.get(admin.actor, admin.spaceId)).defaultHand).toEqual({ placement: "colocated" })
      const chosen = yield* local.update(admin.actor, admin.spaceId, { hand: { placement: "standard" } })
      expect(chosen.defaultHand).toEqual({ placement: "standard" })
    }),
  )
})
