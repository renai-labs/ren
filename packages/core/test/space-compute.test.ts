import { MachineProvider } from "../src/machine-provider.js"
import { describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import type { SessionHand } from "@ren/schema/session-hand"
import { Machine } from "@ren/schema/machine"
import { Brain } from "@ren/schema/brain"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Space } from "@ren/schema/space"
import { eq } from "drizzle-orm"
import { Context, Effect, Equal, Fiber, Latch, Layer, Struct } from "effect"
import { FetchHttpClient } from "effect/http"
import { SqlClient, Statement } from "effect/sql"
import { BrainPlace } from "../src/brain-place.js"
import { Machines } from "../src/machines.js"
import { Bundles } from "../src/bundles.js"
import { MachineNetwork } from "../src/machine-network.js"
import { HandChoices } from "../src/hand-choices.js"
import { Hands } from "../src/hands.js"
import { DurableRunner } from "../src/durable-runner.js"
import { MachineEgress } from "../src/machine-egress.js"
import { Signer } from "../src/signer.js"
import { SpaceCompute } from "../src/space-compute.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(Testing.layer)

const computeWith = Effect.fnUntraced(function* (
  brains: ReadonlyArray<Parameters<typeof TestProvider.make>[0]>,
  hands: Parameters<typeof TestProvider.make>[0] = {},
  platforms: ReadonlyArray<string> = [],
) {
  const probe = yield* TestProvider.make(hands)
  const context = yield* Layer.build(
    Layer.fresh(SpaceCompute.layer).pipe(
      Layer.provide(
        Hands.layer.pipe(
          Layer.provide(DurableRunner.layerMemory),
          Layer.provide([MachineEgress.layerNone, MachineNetwork.layerNone, Bundles.layer]),
          Layer.provide([Signer.layerLocal, FetchHttpClient.layer]),
          Layer.provide(Machines.layer([Effect.succeed(probe.provider)])),
        ),
      ),
      Layer.provide(
        Machines.layer([
          ...[...brains, hands].map((options) => Effect.map(TestProvider.make(options), (made) => made.provider)),
          ...platforms.map(TestProvider.platform),
        ]),
      ),
    ),
  )
  return Context.get(context, SpaceCompute.Service)
})

const compute = computeWith([])

// oxlint-disable-next-line ren/no-comments -- A space with one brain and two top chats on it. Their hands are `hands`; a chat without one is from an older Ren.
const seeded = Effect.fnUntraced(function* (options: {
  readonly provider?: string
  readonly madeFor?: "remote" | "colocated"
  readonly applied?: (template: MachineTemplate.ID) => Space.AppliedHand
  readonly hands?: "remote" | "colocated"
}) {
  const database = yield* Database.Service
  const sql = yield* SqlClient.SqlClient
  const owner = yield* Seed.owner()
  const template = yield* Seed.machineTemplate(owner.organizationId)
  const brainId = Brain.ID.create()
  const chats = [yield* Seed.session({ ...owner, brainId }), yield* Seed.session({ ...owner, brainId })] as const
  yield* database.db
    .update(Database.Schema.brain)
    .set({ hand_placement: options.madeFor ?? "colocated", hand: options.applied?.(template) ?? null })
    .where(eq(Database.Schema.brain.id, brainId))
  yield* Seed.updateMachine(brainId, {
    provider: options.provider ? MachineProvider.ID.make(options.provider) : null,
  })
  if (options.hands === "remote") yield* Effect.forEach(chats, (sessionId) => Seed.bind({ sessionId }, template))
  if (options.hands === "colocated")
    yield* database.transaction((transaction) => HandChoices.give(transaction, chats, { placement: "colocated" }))
  const desire = (hand: SessionHand.Choice, provider?: string) =>
    database.db
      .update(Database.Schema.space)
      .set({
        hand_placement: hand.placement,
        hand_template_id: hand.placement === "remote" ? hand.machineTemplateId : null,
        brain_provider: provider ? MachineProvider.ID.make(provider) : null,
        compute_revision: 1,
      })
      .where(eq(Database.Schema.space.id, owner.spaceId))
  const build = (image: string) => sql`update machine_template set image = ${image} where id = ${template}`
  const state = Effect.gen(function* () {
    const revision = (yield* database.db
      .select({ revision: Database.Schema.brain.compute_revision })
      .from(Database.Schema.brain)
      .where(eq(Database.Schema.brain.id, brainId))).at(0)?.revision
    const hands = yield* Effect.forEach(chats, (sessionId) =>
      database.db
        .select({ placement: Database.Schema.session_hand.placement, target: Database.Schema.session_hand.target })
        .from(Database.Schema.session_hand)
        .where(eq(Database.Schema.session_hand.session_id, sessionId))
        .pipe(Effect.map((rows) => [rows.at(0)?.placement ?? null, rows.at(0)?.target?.image ?? null])),
    )
    return { revision, hands }
  })
  return { ...owner, brainId, chats, template, desire, build, state }
})

describe("the chats that an older Ren started, with Ren's standard machine", () => {
  const own = { id: "own", canColocate: true }
  const cloud = { id: "cloud", needsHand: true }
  const standard = { systemImage: "ren:1" }

  it.live("a brain that needs a hand and had none gives them the standard machine", () =>
    Effect.gen(function* () {
      const service = yield* computeWith([], standard)
      yield* Effect.forEach(
        ["none", "colocated"] as const,
        Effect.fnUntraced(function* (placement) {
          const subject = yield* seeded({ applied: () => ({ placement }) })
          yield* subject.desire({ placement })
          yield* service.giveHands(subject.brainId)
          expect((yield* subject.state).hands).toEqual([
            ["standard", null],
            ["standard", null],
          ])
        }),
      )
    }),
  )

  it.live("a brain that names a platform gives them the standard machine, also when the default has machines", () =>
    Effect.gen(function* () {
      const service = yield* computeWith([own], standard, ["platform"])
      const subject = yield* seeded({ provider: "platform" })
      yield* subject.desire({ placement: "colocated" })
      yield* service.applySettings(subject.brainId, { machine: "none" })
      expect((yield* subject.state).hands).toEqual([
        ["standard", null],
        ["standard", null],
      ])
    }),
  )

  it.live("a chat that an older server started since the start of this one gets the standard machine too", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const service = yield* computeWith([own], standard, ["platform"])
      const subject = yield* seeded({ provider: "platform" })
      const [first, second] = subject.chats
      yield* database.transaction((transaction) =>
        Effect.gen(function* () {
          yield* HandChoices.give(transaction, [first], { placement: "none" })
          yield* HandChoices.give(transaction, [second], { placement: "colocated" })
        }),
      )
      const onMachine = yield* seeded({ provider: own.id, hands: "colocated" })
      yield* service.giveHands(onMachine.brainId)
      expect((yield* onMachine.state).hands).toEqual([
        ["colocated", null],
        ["colocated", null],
      ])
      yield* service.giveHands(subject.brainId)
      expect((yield* subject.state).hands).toEqual([
        ["standard", null],
        ["standard", null],
      ])
    }),
  )

  it.live("a chat on a platform does not take the machines of the other chats of its space", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const subject = yield* seeded({ provider: own.id, applied: () => ({ placement: "colocated" }) })
      yield* subject.desire({ placement: "colocated" })
      yield* Seed.updateMachine(subject.brainId, { binding: { machineId: "one" } })
      const older = yield* Seed.session(Struct.omit(subject, ["brainId"]))
      yield* Seed.updateMachine(Brain.ofSession(older), { provider: null })
      yield* database.db
        .update(Database.Schema.agent_session)
        .set({ started_at: new Date() })
        .where(eq(Database.Schema.agent_session.id, older))
      const machine = Effect.map(TestProvider.make(own), (probe) => probe.provider)
      yield* BrainPlace.settle.pipe(Effect.provide(Machines.layer([machine, TestProvider.platform("platform")])))
      const provider = Effect.map(
        database.db
          .select({ provider: Database.Schema.space.brain_provider })
          .from(Database.Schema.space)
          .where(eq(Database.Schema.space.id, subject.spaceId)),
        (rows) => rows.at(0)?.provider,
      )
      expect(yield* provider).toBeNull()
      const service = yield* computeWith([own], standard, ["platform"])
      expect((yield* service.check(subject.brainId))._tag).toBe("Apply")
    }),
  )

  it.live("a brain on its own machine keeps that machine as their hand, with the files on it", () =>
    Effect.gen(function* () {
      const cases = [
        { brains: [own], provider: "own", space: undefined },
        { brains: [own, cloud], provider: undefined, space: undefined },
        // oxlint-disable-next-line ren/no-comments -- The space moved to a brain that needs a hand. This brain still runs on its own machine until its next wake.
        { brains: [cloud, own], provider: "own", space: "cloud" },
        // oxlint-disable-next-line ren/no-comments -- A server that lost the setting of its provider.
        { brains: [cloud], provider: "own", space: "own" },
      ]
      yield* Effect.forEach(
        cases,
        Effect.fnUntraced(function* (each) {
          const service = yield* computeWith(each.brains, standard)
          const subject = yield* seeded({
            applied: () => ({ placement: "colocated" }),
            ...(each.provider && { provider: each.provider }),
          })
          yield* subject.desire({ placement: "colocated" }, each.space)
          yield* service.giveHands(subject.brainId)
          expect((yield* subject.state).hands).toEqual([
            ["colocated", null],
            ["colocated", null],
          ])
        }),
      )
    }),
  )

  it.live("a Ren without a standard machine leaves them without tools, as before", () =>
    Effect.gen(function* () {
      const service = yield* compute
      const subject = yield* seeded({ applied: () => ({ placement: "none" }) })
      yield* service.giveHands(subject.brainId)
      expect((yield* subject.state).hands).toEqual([
        ["none", null],
        ["none", null],
      ])
    }),
  )
})

describe("SpaceCompute", () => {
  it.live("a brain that wakes gives none of its chats the new default of the space", () =>
    Effect.gen(function* () {
      const service = yield* compute
      const subject = yield* seeded({ hands: "colocated" })
      yield* subject.desire({ placement: "remote", machineTemplateId: subject.template })
      expect((yield* service.applySettings(subject.brainId, { machine: "running" }))._tag).toBe("Apply")
      yield* subject.desire({ placement: "none" })
      expect((yield* service.applySettings(subject.brainId, { machine: "running" }))._tag).toBe("Apply")
      expect(yield* subject.state).toEqual({
        revision: 1,
        hands: [
          ["colocated", null],
          ["colocated", null],
        ],
      })
    }),
  )

  it.live(
    "a chat that an older Ren started gets the hand that its brain used, once, also when the default changed",
    () =>
      Effect.gen(function* () {
        const service = yield* compute
        const subject = yield* seeded({
          applied: (environmentTemplateId) => ({
            placement: "remote",
            version: { environmentTemplateId, image: "used", config: {}, system: null },
          }),
        })
        yield* subject.desire({ placement: "none" })
        yield* Effect.all([service.giveHands(subject.brainId), service.giveHands(subject.brainId)], { concurrency: 2 })
        expect((yield* subject.state).hands).toEqual([
          ["remote", "used"],
          ["remote", "used"],
        ])
      }),
  )

  it.live(
    "the revision changes when a chat gets another hand than the one it started with, and not for a new chat",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const service = yield* compute
        const subject = yield* seeded({ hands: "colocated" })
        yield* sql`update session_hand h set created_at = c.created_at from agent_session c where c.id = h.session_id`
        const before = yield* service.revision(subject.brainId)
        const added = yield* Seed.session({ ...subject, brainId: subject.brainId })
        yield* Seed.bind({ sessionId: added }, subject.template)
        yield* sql`update session_hand h set created_at = c.created_at from agent_session c where c.id = h.session_id`
        expect(yield* service.revision(subject.brainId)).toBe(before)
        yield* sql`update session_hand set created_at = now() + interval '1 second' where session_id = ${added}`
        expect(yield* service.revision(subject.brainId)).not.toBe(before)
      }),
  )

  it.live("retention waits for the brain to finish changing the hands of the chats it selected", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* compute
      const subject = yield* seeded({ hands: "remote" })
      yield* subject.build("next")
      const selected = yield* Latch.make()
      const resume = yield* Latch.make()
      const apply = yield* service.applySettings(subject.brainId, { machine: "running" }).pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          statement.compile()[0].endsWith("for no key update nowait")
            ? selected.open.pipe(Effect.andThen(resume.await), Effect.as(statement))
            : Effect.succeed(statement),
        ),
        Effect.forkChild,
      )
      yield* selected.await
      const deletion = yield* sql`delete from agent_session where id = ${subject.chats[0]} returning id`.pipe(
        Effect.forkChild,
      )
      const blocked = yield* sql<{ waiting: boolean }>`select exists(select 1 from pg_stat_activity
        where datname = current_database() and query like 'delete from agent_session%'
          and cardinality(pg_blocking_pids(pid)) > 0) as waiting`.pipe(
        Effect.repeat({ until: (rows) => Boolean(rows.at(0)?.waiting) || deletion.pollUnsafe() !== undefined }),
        Effect.ensuring(resume.open),
      )
      expect((yield* Fiber.join(apply))._tag).toBe("Apply")
      expect(yield* Fiber.join(deletion)).toEqual([{ id: subject.chats[0] }])
      expect(blocked).toEqual([{ waiting: true }])
    }),
  )

  it.live("exhausted hand locks roll back both the applied revision and the new versions", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* compute
      const subject = yield* seeded({ hands: "remote" })
      yield* subject.desire({ placement: "none" })
      yield* subject.build("next")
      const before = yield* subject.state
      const held = yield* Latch.make()
      const release = yield* Latch.make()
      const shutdown = yield* sql
        .withTransaction(
          sql`select 1 from agent_session where id = ${subject.chats[1]} for no key update`.pipe(
            Effect.andThen(held.open),
            Effect.andThen(release.await),
          ),
        )
        .pipe(Effect.forkChild)
      yield* held.await
      const apply = service.applySettings(subject.brainId, { machine: "running" })
      const failure = yield* apply.pipe(Effect.flip, Effect.ensuring(release.open))
      yield* Fiber.join(shutdown)
      expect(failure._tag).toBe("MachineRows.Contended")
      expect(yield* subject.state).toEqual(before)
      yield* apply
      expect(yield* subject.state).toEqual({
        revision: 1,
        hands: [
          ["remote", "next"],
          ["remote", "next"],
        ],
      })
    }),
  )

  it.live("a settings change gives its template back when an access of the only chat asks for it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* compute
      const subject = yield* seeded({ hands: "remote" })
      yield* sql`delete from agent_session where id = ${subject.chats[1]}`
      yield* subject.desire({ placement: "remote", machineTemplateId: subject.template })
      yield* subject.build("next")
      const isAssigning = yield* Latch.make()
      const hasTemplate = yield* Latch.make()
      const assignment = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`select id from agent_session where id = ${subject.chats[0]} for no key update`
          yield* isAssigning.open
          yield* hasTemplate.await
          yield* sql`select id from machine_template where id = ${subject.template} for update`
        }),
      )
      const apply = isAssigning.await.pipe(
        Effect.andThen(service.applySettings(subject.brainId, { machine: "running" })),
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          statement.compile()[0].startsWith('update "brain" set')
            ? hasTemplate.open.pipe(Effect.as(statement))
            : Effect.succeed(statement),
        ),
      )
      const result = yield* Effect.all([apply, assignment], { concurrency: 2 }).pipe(Effect.timeout("4 seconds"))
      expect(result[0]._tag).toBe("Apply")
      expect((yield* subject.state).revision).toBe(1)
    }),
  )

  it.live("a check waiting for a replacement uses the provider after the replacement commits", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* compute
      const subject = yield* seeded({ provider: "local", hands: "colocated" })
      yield* subject.desire({ placement: "colocated" }, "test")
      const held = yield* Latch.make()
      const replace = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`update machine set provider = null where id = ${Machine.ofBrain(subject.brainId)}`
          yield* held.open
          yield* sql<{ waiting: boolean }>`select exists(select 1 from pg_locks
          where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))) as waiting`.pipe(
            Effect.repeat({ until: (rows) => Boolean(rows.at(0)?.waiting) }),
          )
        }),
      )
      const result = yield* Effect.all([replace, held.await.pipe(Effect.andThen(service.check(subject.brainId)))], {
        concurrency: 2,
      }).pipe(Effect.timeout("3 seconds"))
      expect(result[1]._tag).toBe("Apply")
    }),
  )

  it.live("a chat that is deleted while its brain applies a new version does not fail the brain", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* compute
      const subject = yield* seeded({ hands: "remote" })
      yield* subject.build("next")
      const isDeleted = yield* Latch.make()
      const mayCommit = yield* Latch.make()
      const deletion = sql.withTransaction(
        sql`delete from agent_session where id = ${subject.chats[0]}`.pipe(
          Effect.andThen(isDeleted.open),
          Effect.andThen(mayCommit.await),
        ),
      )
      const commit = isDeleted.await.pipe(
        Effect.andThen(
          sql<{ readonly waiting: number }>`select count(*)::int as waiting from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`.pipe(
            Effect.repeat({ until: (rows) => rows.at(0)?.waiting === 1 }),
          ),
        ),
        Effect.andThen(mayCommit.open),
      )
      const applied = isDeleted.await.pipe(
        Effect.andThen(service.applySettings(subject.brainId, { machine: "running" })),
      )
      const plan = (yield* Effect.all([applied, deletion, commit], { concurrency: "unbounded" }))[0]
      expect([plan._tag, (yield* subject.state).hands]).toEqual([
        "Apply",
        [
          [null, null],
          ["remote", "next"],
        ],
      ])
    }),
  )

  it.live("a wake replaces a machine of another provider, and one that cannot run the tools of a chat", () =>
    Effect.gen(function* () {
      const service = yield* compute
      const planOf = (options: Parameters<typeof seeded>[0], provider?: string) =>
        Effect.gen(function* () {
          const subject = yield* seeded(options)
          yield* subject.desire({ placement: "colocated" }, provider)
          const before = yield* subject.state
          const plan = yield* service.applySettings(subject.brainId, { machine: "running" })
          return [plan._tag, Equal.equals(yield* subject.state, before)]
        })
      expect([
        yield* planOf({ hands: "colocated", provider: "e2b" }, "local"),
        yield* planOf({ hands: "remote", madeFor: "remote" }),
        yield* planOf({ hands: "remote", madeFor: "colocated" }),
      ]).toEqual([
        ["Replace", true],
        ["Replace", true],
        ["Apply", false],
      ])
    }),
  )
})
