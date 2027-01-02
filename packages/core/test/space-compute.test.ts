import { MachineProvider } from "../src/machine-provider.js"
import { HandProvider } from "../src/hand-provider.js"
import { describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { SessionHand } from "@ren/schema/session-hand"
import { Machine } from "@ren/schema/machine"
import { Brain } from "@ren/schema/brain"
import type { MachineTemplate } from "@ren/schema/machine-template"
import type { Space } from "@ren/schema/space"
import { eq } from "drizzle-orm"
import { Context, Effect, Equal, Fiber, Latch, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { SqlClient, Statement } from "effect/sql"
import { BrainProvider } from "../src/brain-provider.js"
import { Bundles } from "../src/bundles.js"
import { MachineNetwork } from "../src/machine-network.js"
import { Hands } from "../src/hands.js"
import { DurableRunner } from "../src/durable-runner.js"
import { MachineEgress } from "../src/machine-egress.js"
import { Signer } from "../src/signer.js"
import { SpaceCompute } from "../src/space-compute.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(Testing.layer)

const compute = Effect.gen(function* () {
  const probe = yield* TestProvider.make()
  const context = yield* Layer.build(
    Layer.fresh(SpaceCompute.layer).pipe(
      Layer.provide(
        Hands.layer.pipe(
          Layer.provide(DurableRunner.layerMemory),
          Layer.provide([MachineEgress.layerNone, MachineNetwork.layerNone, Bundles.layer]),
          Layer.provide([Signer.layerLocal, FetchHttpClient.layer]),
          Layer.provide(HandProvider.layer([Effect.succeed(probe.provider)])),
        ),
      ),
      Layer.provide(BrainProvider.layer([])),
    ),
  )
  return Context.get(context, SpaceCompute.Service)
})

const remoteOn = (environmentTemplateId: MachineTemplate.ID): Space.AppliedHand => ({
  placement: "remote",
  version: { environmentTemplateId, image: null, config: {}, system: null },
})

// oxlint-disable-next-line ren/no-comments -- A space with one brain and two top chats on it, bound to `bound`. The brain's machine was made for a remote hand or not, and the brain applied `applied`.
const seeded = Effect.fnUntraced(function* (options: {
  readonly provider?: string
  readonly isRemote: boolean
  readonly applied: (template: MachineTemplate.ID) => Space.AppliedHand
}) {
  const database = yield* Database.Service
  const owner = yield* Seed.owner()
  const first = yield* Seed.machineTemplate(owner.organizationId)
  const second = yield* Seed.machineTemplate(owner.organizationId)
  const brainId = Brain.ID.create()
  const chats = [yield* Seed.session({ ...owner, brainId }), yield* Seed.session({ ...owner, brainId })] as const
  const applied = options.applied(first)
  yield* database.db
    .update(Database.Schema.brain)
    .set({
      hand_placement: options.isRemote ? "remote" : "colocated",
      hand: applied,
    })
    .where(eq(Database.Schema.brain.id, brainId))
  yield* Seed.updateMachine(brainId, {
    provider: options.provider ? MachineProvider.ID.make(options.provider) : null,
  })
  if (applied.placement === "remote")
    yield* database.db.insert(Database.Schema.session_hand).values(
      chats.map((sessionId) => ({
        id: SessionHand.ID.create(),
        session_id: sessionId,
        template_id: first,
        target: Machine.versionOf(Seed.version(first)),
      })),
    )
  const desire = (hand: Space.Hand, provider?: string) =>
    database.db
      .update(Database.Schema.space)
      .set({
        hand_placement: hand.placement,
        hand_template_id: hand.placement === "remote" ? hand.environmentTemplateId : null,
        brain_provider: provider ? MachineProvider.ID.make(provider) : null,
        compute_revision: 1,
      })
      .where(eq(Database.Schema.space.id, owner.spaceId))
  const state = Effect.gen(function* () {
    const brain = (yield* database.db
      .select({ hand: Database.Schema.brain.hand, revision: Database.Schema.brain.compute_revision })
      .from(Database.Schema.brain)
      .where(eq(Database.Schema.brain.id, brainId))).at(0)
    const bound = yield* Effect.forEach(chats, (sessionId) =>
      database.db
        .select({ template: Database.Schema.session_hand.template_id })
        .from(Database.Schema.session_hand)
        .where(eq(Database.Schema.session_hand.session_id, sessionId))
        .pipe(Effect.map((rows) => rows.at(0)?.template ?? null)),
    )
    const template = brain?.hand?.placement === "remote" ? brain.hand.version.environmentTemplateId : null
    return { placement: brain?.hand?.placement, template, revision: brain?.revision, bound }
  })
  return { brainId, chats, first, second, desire, state }
})

describe("SpaceCompute", () => {
  it.live("retention waits for the brain to finish changing the hands of the chats it selected", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* compute
      const subject = yield* seeded({ isRemote: true, applied: remoteOn })
      yield* subject.desire({ placement: "none" })
      const selected = yield* Latch.make()
      const resume = yield* Latch.make()
      const apply = yield* service.applySettings(subject.brainId, { machine: "running" }).pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          statement.compile()[0].includes("ren_lock_session_hands(")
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

  it.live("exhausted hand locks roll back both the applied revision and the assignments", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* compute
      const subject = yield* seeded({ isRemote: true, applied: remoteOn })
      yield* subject.desire({ placement: "none" })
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
      expect(yield* subject.state).toMatchObject({ revision: 1, bound: [null, null] })
    }),
  )

  it.live("a brain with no remote hand wakes while one of its chats is being written", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* compute
      const subject = yield* seeded({ isRemote: false, applied: () => ({ placement: "colocated" }) })
      yield* subject.desire({ placement: "colocated" })
      const held = yield* Latch.make()
      const release = yield* Latch.make()
      const write = yield* sql
        .withTransaction(
          sql`select 1 from agent_session where id = ${subject.chats[1]} for no key update`.pipe(
            Effect.andThen(held.open),
            Effect.andThen(release.await),
          ),
        )
        .pipe(Effect.forkChild)
      yield* held.await
      const plan = yield* service
        .applySettings(subject.brainId, { machine: "running" })
        .pipe(Effect.ensuring(release.open))
      yield* Fiber.join(write)
      expect([plan._tag, (yield* subject.state).revision]).toEqual(["Apply", 1])
    }),
  )

  it.live("a renewal and a change of settings can take the chats in opposite orders", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* compute
      const subject = yield* seeded({ isRemote: true, applied: remoteOn })
      yield* subject.desire({ placement: "remote", environmentTemplateId: subject.first })
      yield* sql`create sequence applications`
      yield* sql`create function record_application() returns trigger language plpgsql as $$
        begin perform nextval('applications'); return new; end $$`
      yield* sql`create trigger record_application before update of compute_revision on brain
        for each row execute function record_application()`
      const held = yield* Latch.make()
      const renewal = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`update session_environment set reserved_until = now() where session_id = ${subject.chats[1]}`
          yield* held.open
          yield* sql<{ started: boolean }>`select last_value > 1 or exists(select 1 from pg_locks
          where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))) as started from applications`.pipe(
            Effect.repeat({ until: (rows) => Boolean(rows.at(0)?.started) }),
          )
          yield* sql`update session_environment set reserved_until = now() where session_id = ${subject.chats[0]}`
        }),
      )
      const apply = held.await.pipe(Effect.andThen(service.applySettings(subject.brainId, { machine: "running" })))
      yield* Effect.all([renewal, apply], { concurrency: 2 }).pipe(Effect.timeout("4 seconds"))
      expect((yield* subject.state).revision).toBe(1)
      expect(yield* sql`select count(*)::int as held from session_hand where reserved_until is not null`).toEqual([
        { held: 2 },
      ])
    }),
  )

  it.live("a settings change gives its template back when an access of the only chat asks for it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* compute
      const subject = yield* seeded({ isRemote: true, applied: remoteOn })
      yield* sql`delete from agent_session where id = ${subject.chats[1]}`
      yield* subject.desire({ placement: "remote", environmentTemplateId: subject.first })
      const isAssigning = yield* Latch.make()
      const hasTemplate = yield* Latch.make()
      const assignment = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`select id from agent_session where id = ${subject.chats[0]} for no key update`
          yield* isAssigning.open
          yield* hasTemplate.await
          yield* sql`select id from machine_template where id = ${subject.first} for update`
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
      const subject = yield* seeded({ provider: "local", isRemote: true, applied: remoteOn })
      yield* subject.desire({ placement: "remote", environmentTemplateId: subject.first }, "test")
      const held = yield* Latch.make()
      const replace = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`update brain set provider = null where id = ${subject.brainId}`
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

  it.live("a woken remote brain applies another remote template: its chats move to it, with the revision", () =>
    Effect.gen(function* () {
      const service = yield* compute
      const subject = yield* seeded({ isRemote: true, applied: remoteOn })
      yield* subject.desire({ placement: "remote", environmentTemplateId: subject.second })
      const plan = yield* service.applySettings(subject.brainId, { machine: "running" })
      expect([plan._tag, yield* subject.state]).toEqual([
        "Apply",
        { placement: "remote", template: subject.second, revision: 1, bound: [subject.second, subject.second] },
      ])
    }),
  )

  it.live("a chat that is deleted while its brain applies a hand does not fail the brain", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const service = yield* compute
      const subject = yield* seeded({ isRemote: true, applied: remoteOn })
      yield* subject.desire({ placement: "remote", environmentTemplateId: subject.second })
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
      expect([plan._tag, (yield* subject.state).bound]).toEqual(["Apply", [null, subject.second]])
    }),
  )

  it.live("a woken brain applies no tools in place: its chats lose their remote bindings", () =>
    Effect.gen(function* () {
      const service = yield* compute
      const subject = yield* seeded({ isRemote: true, applied: remoteOn })
      yield* subject.desire({ placement: "none" })
      const plan = yield* service.applySettings(subject.brainId, { machine: "running" })
      expect([plan._tag, yield* subject.state]).toEqual([
        "Apply",
        { placement: "none", template: null, revision: 1, bound: [null, null] },
      ])
    }),
  )

  it.live("a woken brain whose machine cannot run the space's settings is replaced, and keeps what it applied", () =>
    Effect.gen(function* () {
      const service = yield* compute
      const colocated = (): Space.AppliedHand => ({ placement: "colocated" })
      const cases: ReadonlyArray<{
        readonly name: string
        readonly isRemote: boolean
        readonly applied: (template: MachineTemplate.ID) => Space.AppliedHand
        readonly to: "colocated" | "remote"
        readonly provider?: string
        readonly desiredProvider?: string
      }> = [
        { name: "remote to co-located", isRemote: true, applied: remoteOn, to: "colocated" },
        { name: "co-located to remote", isRemote: false, applied: colocated, to: "remote" },
        { name: "no tools to remote", isRemote: true, applied: () => ({ placement: "none" }), to: "remote" },
        {
          name: "another brain provider",
          isRemote: false,
          applied: colocated,
          to: "colocated",
          provider: "e2b",
          desiredProvider: "local",
        },
      ]
      const outcomes = yield* Effect.forEach(cases, (each) =>
        Effect.gen(function* () {
          const subject = yield* seeded({
            isRemote: each.isRemote,
            applied: each.applied,
            ...(each.provider && { provider: each.provider }),
          })
          const before = yield* subject.state
          yield* subject.desire(
            each.to === "remote"
              ? { placement: "remote", environmentTemplateId: subject.second }
              : { placement: each.to },
            each.desiredProvider,
          )
          const plan = yield* service.applySettings(subject.brainId, { machine: "running" })
          return {
            name: each.name,
            plan: plan._tag,
            isKept: Equal.equals(yield* subject.state, before),
          }
        }),
      )
      expect(outcomes).toEqual(cases.map((each) => ({ name: each.name, plan: "Replace", isKept: true })))
    }),
  )
})
