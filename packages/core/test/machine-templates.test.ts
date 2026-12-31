import { HttpClient } from "effect/http"
import { MachineEgress } from "../src/machine-egress.js"
import { MachineNetwork } from "../src/machine-network.js"
import { Bundles } from "../src/bundles.js"
import { describe, expect } from "bun:test"
import { Signature } from "@ren/schema/signature"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import { eq, inArray } from "drizzle-orm"
import type { Auth } from "@ren/schema/auth"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Brain } from "@ren/schema/brain"
import type { Actor } from "../src/actor.js"
import { ConfigProvider, Deferred, Effect, Fiber, Layer, Option, Queue, Ref, Schedule, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { Access } from "../src/access.js"
import { EgressControl } from "../src/egress-control.js"
import { MachineTemplates } from "../src/machine-templates.js"
import { Hands } from "../src/hands.js"
import { DurableRunner } from "../src/durable-runner.js"
import { MachineProvider } from "../src/machine-provider.js"
import { MachineRows } from "../src/machine-rows.js"
import { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { Space } from "../src/space.js"
import { Machines } from "../src/machines.js"
import { SpaceCompute } from "../src/space-compute.js"
import { SpaceProvisioning } from "../src/space/provisioning.js"
import { testEffect } from "./lib/effect.js"
import { TestProvider } from "./lib/hand-provider.js"
import { Seed } from "./lib/seed.js"
import { Signer } from "../src/signer.js"
import { Onboarding } from "../src/onboarding.js"

const whileDestroying = await Effect.runPromise(
  Ref.make<(machineId: Machine.ID) => Effect.Effect<void>>(() => Effect.void),
)
const probe = await Effect.runPromise(
  TestProvider.make({
    canColocate: true,
    destroying: (machineId) => Effect.flatMap(Ref.get(whileDestroying), (work) => work(machineId)),
  }),
)

// oxlint-disable-next-line ren/no-comments -- A build of the "built" provider runs until the test opens the gate of its label; a label that starts with "broken" fails.
const started = await Effect.runPromise(Queue.unbounded<string>())
const checked = await Effect.runPromise(Queue.unbounded<string>())
const starting = new Map<string, Deferred.Deferred<void>>()
const gates = new Map<string, Deferred.Deferred<void>>()
const gate = (label: string) => {
  const found = gates.get(label) ?? Deferred.makeUnsafe<void>()
  gates.set(label, found)
  return found
}
const built = await Effect.runPromise(
  TestProvider.make({
    id: "built",
    canLimitHosts: true,
    systemImage: "ren-brain:sys2",
    // oxlint-disable-next-line ren/no-comments -- A label that only grows is a config that only adds.
    stepsBetween: (from, to) =>
      to.label.startsWith(from.label)
        ? Option.some([{ command: `add ${to.label}`, user: "root" as const }])
        : Option.none(),
    images: {
      start: (config) =>
        Queue.offer(started, config.label).pipe(
          Effect.andThen(() => {
            const held = starting.get(config.label)
            return held ? Deferred.await(held) : Effect.void
          }),
          Effect.as({ _tag: "Building", id: config.label } as const),
        ),
      status: (label) =>
        Queue.offer(checked, label).pipe(
          Effect.andThen(Deferred.isDone(gate(label))),
          Effect.map((isDone): MachineProvider.BuildState => {
            if (!isDone) return { _tag: "Building", id: label }
            if (label.startsWith("broken")) return { _tag: "Failed", reason: `${label} does not build` }
            if (label.startsWith("previous-"))
              return { _tag: "Ready", image: `image-${label}`, system: "ren-brain:sys1" }
            return { _tag: "Ready", image: `image-${label}` }
          }),
        ),
    },
  }),
)

const key = await Effect.runPromise(Signature.generate("environments"))

const builds = MachineTemplates.layer.pipe(
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ ENVIRONMENT_TEMPLATE_BUILD_CHECK: "20 millis" }))),
)

const it = testEffect(
  Layer.mergeAll(
    builds,
    SpaceCompute.layer,
    Space.layer.pipe(Layer.provide(Onboarding.layer)),
    SpaceProvisioning.layer,
  ).pipe(
    Layer.provideMerge(
      Hands.layer.pipe(
        Layer.provide(DurableRunner.layerMemory),
        Layer.provide([MachineEgress.layerNone, MachineNetwork.layerNone]),
        Layer.provide(Bundles.layer),
        Layer.provide([
          Signer.layerLocal,
          Layer.succeed(HttpClient.HttpClient, TestProvider.executors([probe, built])),
        ]),
      ),
    ),
    Layer.provideMerge(
      Layer.mergeAll(
        Machines.layer([Effect.succeed(probe.provider), Effect.succeed(built.provider)]),
        DurableRunner.layerMemory,
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(Access.layer, EgressControl.layerNone)),
    Layer.provideMerge(Testing.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          ENVIRONMENT_TEMPLATE_BUILD_CHECK: "20 millis",
          ENVIRONMENT_KEYS: JSON.stringify([
            { id: key.privateKey.id, key: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(key.privateKey.key) },
          ]),
        }),
      ),
    ),
  ),
)

const page = { page: 1, pageSize: 50 }

const user = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID, role = "member") {
  const provisioning = yield* SpaceProvisioning.Service
  const seeded = yield* Seed.user()
  yield* Seed.member(organizationId, seeded.id, role)
  yield* provisioning.createInitialMemberships(organizationId, seeded)
  return { userId: seeded.id, organizationId, roles: [role] }
})

const team = Effect.fnUntraced(function* () {
  const spaces = yield* Space.Service
  const organizationId = yield* Seed.organization()
  const ada = yield* user(organizationId)
  const admin = yield* user(organizationId, "admin")
  const space = yield* spaces.create(ada, { name: "Team" })
  return { organizationId, ada, admin, space }
})

const input = {
  name: "Python",
  provider: MachineProvider.ID.make("test"),
  config: { label: "python" },
  sessionsPerEnvironment: 2,
  networking: { type: "unrestricted" },
} satisfies MachineTemplate.CreateInput

describe("MachineTemplates", () => {
  it.live("an admin makes an org machine template; the provider checks the config and keeps its own form", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const setup = yield* team()
      const made = yield* templates.create(setup.admin, { ...input, config: { label: "python", extra: "dropped" } })
      expect(made).toMatchObject({
        name: "Python",
        provider: "test",
        config: { label: "python" },
        sessionsPerEnvironment: 2,
        archivedAt: null,
      })
      expect(yield* templates.get(setup.admin, made.id)).toEqual(made)
      expect((yield* templates.list(setup.admin, page)).items).toEqual([made])
    }),
  )

  it.live("a template says which preview platforms its config declares, and refuses one that Ren does not know", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const setup = yield* team()
      const made = yield* templates.create(setup.admin, { ...input, config: { label: "app", platforms: ["android"] } })
      expect(made.platforms).toEqual(["android"])
      expect((yield* templates.get(setup.ada, made.id)).platforms).toEqual(["android"])
      const without = yield* templates.update(setup.admin, made.id, { config: { label: "app" } })
      expect("platforms" in without).toBe(false)
      const config = { label: "app", platforms: ["windows"] }
      expect(yield* templates.update(setup.admin, made.id, { config }).pipe(Effect.flip)).toMatchObject({
        _tag: "Primitive.Invalid",
        field: "config",
      })
    }),
  )

  it.live("an unknown provider or a config the provider refuses is Invalid, and names the field", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const setup = yield* team()
      const unknown = yield* templates
        .create(setup.admin, { ...input, provider: MachineProvider.ID.make("e2b") })
        .pipe(Effect.flip)
      expect(unknown).toMatchObject({ _tag: "Primitive.Invalid", field: "provider" })
      const refused = yield* templates.create(setup.admin, { ...input, config: { label: "" } }).pipe(Effect.flip)
      expect(refused).toMatchObject({ _tag: "Primitive.Invalid", field: "config" })
      const made = yield* templates.create(setup.admin, input)
      const update = yield* templates.update(setup.admin, made.id, { config: { label: 3 } }).pipe(Effect.flip)
      expect(update).toMatchObject({ _tag: "Primitive.Invalid", field: "config" })
      expect((yield* templates.update(setup.admin, made.id, { config: { label: "new" } })).config).toEqual({
        label: "new",
      })
    }),
  )

  it.live("every member sees the org's machine templates; only admins change them; another org sees none", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const setup = yield* team()
      const made = yield* templates.create(setup.admin, input)
      expect(yield* templates.get(setup.ada, made.id)).toEqual(made)
      expect((yield* templates.create(setup.ada, input).pipe(Effect.flip))._tag).toBe("Primitive.Forbidden")
      expect((yield* templates.update(setup.ada, made.id, { name: "Mine" }).pipe(Effect.flip))._tag).toBe(
        "Primitive.Forbidden",
      )
      expect((yield* templates.archive(setup.ada, made.id).pipe(Effect.flip))._tag).toBe("Primitive.Forbidden")
      expect((yield* templates.list(yield* user(yield* Seed.organization()), page)).items).toEqual([])
    }),
  )

  it.live(
    "a member of a space picks an organization's template as its remote hand, or none, and no brain waits for it",
    () =>
      Effect.gen(function* () {
        const templates = yield* MachineTemplates.Service
        const spaces = yield* Space.Service
        const setup = yield* team()
        const grace = yield* user(setup.organizationId)
        const made = yield* templates.create(setup.admin, input)
        expect(setup.space.hand).toEqual({ placement: "colocated" })
        const remote = { placement: "remote", environmentTemplateId: made.id } as const
        const both = { ...remote, machineTemplateId: made.id }
        expect((yield* spaces.update(grace, setup.space.id, { hand: remote }).pipe(Effect.flip))._tag).toBe(
          "Primitive.Forbidden",
        )
        const database = yield* Database.Service
        const revision = database.db
          .select({ revision: Database.Schema.space.compute_revision })
          .from(Database.Schema.space)
          .where(eq(Database.Schema.space.id, setup.space.id))
          .pipe(Effect.map((rows) => rows.at(0)?.revision))
        const updated = yield* spaces.update(setup.ada, setup.space.id, { hand: remote })
        expect([updated.hand, updated.defaultHand]).toEqual([both, { placement: "remote", machineTemplateId: made.id }])
        expect((yield* spaces.update(setup.ada, setup.space.id, { hand: { placement: "none" } })).hand).toEqual({
          placement: "none",
        })
        expect(yield* revision).toBe(0)
        const foreign = yield* templates.create((yield* team()).admin, input)
        expect(
          yield* spaces
            .update(setup.ada, setup.space.id, { hand: { placement: "remote", environmentTemplateId: foreign.id } })
            .pipe(Effect.flip),
        ).toMatchObject({ _tag: "Primitive.Invalid", field: "hand" })
      }),
  )

  it.live(
    "a space's brain runs a built template of its brain provider with any hand; an unknown provider or another provider's template is refused",
    () =>
      Effect.gen(function* () {
        const templates = yield* MachineTemplates.Service
        const spaces = yield* Space.Service
        const setup = yield* team()
        const made = yield* templates.create(setup.admin, input)
        const provider = MachineProvider.ID.make("test")
        expect(setup.space.brain).toEqual({ provider, machineTemplateId: null, environmentTemplateId: null })
        const brain = { provider, environmentTemplateId: made.id }
        const remote = { placement: "remote", machineTemplateId: made.id } as const
        const updated = yield* spaces.update(setup.ada, setup.space.id, { brain, hand: remote })
        expect([updated.brain, updated.defaultHand]).toEqual([{ ...brain, machineTemplateId: made.id }, remote])
        const other = yield* Seed.machineTemplate(setup.organizationId, { provider: "other" })
        const refused = (change: Parameters<typeof spaces.update>[2]) =>
          spaces.update(setup.ada, setup.space.id, change).pipe(Effect.flip)
        expect(yield* refused({ brain: { provider, environmentTemplateId: other } })).toMatchObject({
          _tag: "Primitive.Invalid",
          field: "brain",
        })
        expect(
          yield* refused({ brain: { provider: MachineProvider.ID.make("nope"), environmentTemplateId: null } }),
        ).toMatchObject({ _tag: "Primitive.Invalid", field: "brain" })
      }),
  )

  it.live("archiving a template that a space uses is refused, with the spaces", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const spaces = yield* Space.Service
      const setup = yield* team()
      const made = yield* templates.create(setup.admin, input)
      yield* spaces.update(setup.ada, setup.space.id, { hand: { placement: "remote", environmentTemplateId: made.id } })
      expect(yield* templates.archive(setup.admin, made.id).pipe(Effect.flip)).toMatchObject({
        _tag: "Primitive.Conflict",
        message:
          "Spaces use this machine template: Team. Pick another brain or default for them, or shut them down first.",
      })
      yield* spaces.update(setup.ada, setup.space.id, {
        brain: { provider: MachineProvider.ID.make("test"), environmentTemplateId: made.id },
        hand: { placement: "none" },
      })
      expect((yield* templates.archive(setup.admin, made.id).pipe(Effect.flip))._tag).toBe("Primitive.Conflict")
      yield* spaces.update(setup.ada, setup.space.id, {
        brain: { provider: MachineProvider.ID.make("test"), environmentTemplateId: null },
      })
      expect((yield* templates.archive(setup.admin, made.id)).archivedAt).not.toBeNull()
    }),
  )

  it.live("a brain tracks the template of its image through changes, missing templates and system images", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const owner = yield* Seed.owner()
      const brainId = Brain.ID.create()
      yield* Seed.brain({ ...owner, brainId, scope: "session" })
      const first = yield* Seed.machineTemplate(owner.organizationId)
      const next = yield* Seed.machineTemplate(owner.organizationId)
      const machine = Database.Schema.machine
      const id = Machine.ofBrain(brainId)
      const applied = yield* Effect.forEach([first, next, MachineTemplate.ID.create(), first, null], (template) =>
        database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* MachineRows.update(transaction, id, {
              image_template: template ? { machineTemplateId: template, config: {}, system: null } : null,
            })
            return (yield* transaction
              .select({ template: machine.template_id })
              .from(machine)
              .where(eq(machine.id, id))).at(0)?.template
          }),
        ),
      )
      expect(applied).toEqual([first, next, null, first, null])
    }),
  )

  it.live("archiving refuses a template still applied to a brain after the space selects another", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const templates = yield* MachineTemplates.Service
      const setup = yield* team()
      const old = yield* templates.create(setup.admin, input)
      const next = yield* templates.create(setup.admin, { ...input, name: "Next" })
      yield* Seed.brain(
        { organizationId: setup.organizationId, spaceId: setup.space.id, brainId: Brain.ID.create(), scope: "session" },
        { image_template: { machineTemplateId: old.id, config: {}, system: null } },
      )
      yield* database.db
        .update(Database.Schema.space)
        .set({ brain_template_id: next.id })
        .where(eq(Database.Schema.space.id, setup.space.id))
      expect(yield* templates.archive(setup.admin, old.id).pipe(Effect.flip)).toMatchObject({
        _tag: "Primitive.Conflict",
        message:
          "Spaces use this machine template: Team. Pick another brain or default for them, or shut them down first.",
      })
    }),
  )

  it.live("archiving refuses a template still applied to a remote hand after the space selects another", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const templates = yield* MachineTemplates.Service
      const hands = yield* Hands.Service
      const setup = yield* team()
      const old = yield* templates.create(setup.admin, input)
      const next = yield* templates.create(setup.admin, { ...input, name: "Next" })
      const session = yield* Seed.subject(setup.organizationId, setup.space.id)
      yield* Seed.bind(session, old.id)
      const applied = yield* hands.access(session, Seed.noOwnHand)
      yield* database.db
        .update(Database.Schema.space)
        .set({ hand_placement: "remote", hand_template_id: next.id })
        .where(eq(Database.Schema.space.id, setup.space.id))
      expect(yield* templates.archive(setup.admin, old.id).pipe(Effect.flip)).toMatchObject({
        _tag: "Primitive.Conflict",
        message:
          "Spaces use this machine template: Team. Pick another brain or default for them, or shut them down first.",
      })
      expect((yield* hands.access(session, Seed.noOwnHand)).url.href).toBe(applied.url.href)
    }),
  )

  it.live(
    "archiving waits for no idle chat: such a chat gets the default of its space at its next access, and a note",
    () =>
      Effect.gen(function* () {
        const templates = yield* MachineTemplates.Service
        const database = yield* Database.Service
        const compute = yield* SpaceCompute.Service
        const hands = yield* Hands.Service
        const sql = yield* SqlClient.SqlClient
        const setup = yield* team()
        const made = yield* templates.create(setup.admin, input)
        const idle = yield* Seed.subject(setup.organizationId, setup.space.id)
        const silent = yield* Seed.subject(setup.organizationId, setup.space.id)
        yield* Seed.bind(idle, made.id)
        yield* Seed.bind(silent, made.id)
        yield* hands.access(idle, Seed.noOwnHand)
        yield* sql`update session_hand set reserved_until = now() - interval '1 day' where session_id = ${idle.sessionId}`
        yield* sql`update machine set keep_alive_until = null where kind = 'hand'`
        yield* hands.cleanup
        yield* templates.archive(setup.admin, made.id)
        yield* Effect.forEach([idle, silent], (chat) => compute.giveHands(chat.brainId))
        const rows = yield* database.db
          .select({
            placement: Database.Schema.session_hand.placement,
            replaced: Database.Schema.session_hand.replaced_name,
          })
          .from(Database.Schema.session_hand)
          .where(inArray(Database.Schema.session_hand.session_id, [idle.sessionId, silent.sessionId]))
        const expected = { placement: "colocated" as const, replaced: made.name }
        expect(rows).toEqual([expected, expected])
      }),
  )

  it.live("archiving hides an unused machine template and destroys its unbound machines", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const templates = yield* MachineTemplates.Service
      const hands = yield* Hands.Service
      const setup = yield* team()
      const made = yield* templates.create(setup.admin, input)
      const session = yield* Seed.subject(setup.organizationId, setup.space.id)
      yield* Seed.bind(session, made.id)
      yield* hands.access(session, Seed.noOwnHand)
      const machineId = (yield* Ref.get(probe.provisions)).at(-1)
      yield* sql`delete from session_hand where session_id = ${session.sessionId}`
      const archived = yield* templates.archive(setup.admin, made.id)
      expect(archived.archivedAt).not.toBeNull()
      expect(yield* templates.archive(setup.admin, made.id)).toEqual(archived)
      expect((yield* templates.get(setup.admin, made.id).pipe(Effect.flip))._tag).toBe("Primitive.NotFound")
      expect((yield* hands.access(session, Seed.noOwnHand).pipe(Effect.flip))._tag).toBe("Hands.NotFound")
      expect((yield* Ref.get(probe.destroyed)).at(-1)).toBe(machineId)
    }),
  )

  it.live("archiving keeps a brain's machine of another space that got the ID of a machine it destroys", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const hands = yield* Hands.Service
      const database = yield* Database.Service
      const machine = Database.Schema.machine
      const setup = yield* team()
      const other = yield* Seed.owner()
      const made = yield* templates.create(setup.admin, input)
      const session = yield* Seed.subject(setup.organizationId, setup.space.id)
      yield* Seed.bind(session, made.id)
      yield* hands.access(session, Seed.noOwnHand)
      const chosen = Database.Schema.session_hand
      yield* database.db.delete(chosen).where(eq(chosen.session_id, session.sessionId))
      yield* Effect.addFinalizer(() => Ref.set(whileDestroying, () => Effect.void))
      yield* Ref.set(whileDestroying, (machineId) =>
        database.db
          .delete(machine)
          .where(eq(machine.id, machineId))
          .pipe(
            Effect.andThen(Seed.brain({ ...other, brainId: Hand.brainOf(machineId), scope: "session" })),
            Effect.provideService(Database.Service, database),
            Effect.orDie,
          ),
      )
      yield* templates.archive(setup.admin, made.id)
      const machineId = (yield* Ref.get(probe.destroyed)).at(-1)
      if (!machineId) return yield* Effect.die(new Error("No machine was destroyed"))
      expect(yield* database.db.select().from(machine).where(eq(machine.id, machineId))).toMatchObject([
        { kind: "brain", space_id: other.spaceId },
      ])
    }),
  )

  it.live(
    "archival waits for a chat that gets the template meanwhile, so that the chat sees the archive at its next access",
    () =>
      Effect.gen(function* () {
        const compute = yield* SpaceCompute.Service
        const templates = yield* MachineTemplates.Service
        const sql = yield* SqlClient.SqlClient
        const setup = yield* team()
        const made = yield* templates.create(setup.admin, input)
        const session = yield* Seed.subject(setup.organizationId, setup.space.id)
        const locked = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const holder = yield* sql
          .withTransaction(
            sql`lock table session_hand in share mode`.pipe(
              Effect.andThen(Deferred.succeed(locked, undefined)),
              Effect.andThen(Deferred.await(release)),
            ),
          )
          .pipe(Effect.forkChild)
        yield* Deferred.await(locked)
        const binding = yield* Seed.bind(session, made.id).pipe(Effect.forkChild)
        const waiting = (count: number) =>
          sql<{ readonly waiting: number }>`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'
      `.pipe(
            Effect.repeat({
              until: (rows) => (rows.at(0)?.waiting ?? 0) >= count,
              schedule: Schedule.spaced("5 millis"),
            }),
          )
        yield* waiting(1)
        const archival = yield* templates.archive(setup.admin, made.id).pipe(Effect.forkChild)
        const observed = yield* Effect.raceFirst(
          waiting(2).pipe(Effect.as("waiting")),
          Fiber.await(archival).pipe(Effect.as("finished")),
        )
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(holder)
        yield* Fiber.join(binding)
        expect(observed).toBe("waiting")
        expect((yield* Fiber.join(archival)).archivedAt).not.toBeNull()
        yield* compute.giveHands(session.brainId)
        expect(yield* sql`select placement from session_hand where session_id = ${session.sessionId}`).toEqual([
          { placement: "colocated" },
        ])
      }),
  )

  it.live("lists each provider with a JSON Schema of its config, for the form", () =>
    Effect.gen(function* () {
      const registry = yield* Machines.Registry
      expect(registry.providers.map((provider) => provider.info).slice(0, 1)).toEqual([
        {
          id: MachineProvider.ID.make("test"),
          title: "Test",
          description: "Environments that live in the test’s memory.",
          canLimitHosts: false,
          canColocate: true,
          life: "Managed",
          brain: "HasOwnHand",
          isHand: true,
          configSchema: {
            dialect: "draft-2020-12",
            schema: {
              type: "object",
              title: "Test",
              properties: {
                label: {
                  type: "string",
                  minLength: 1,
                  title: "Label",
                  description: "A name for the test environments.",
                },
                platforms: {
                  type: "array",
                  items: { $ref: "#/$defs/PreviewPlatform.Name" },
                  title: "Preview platforms",
                  description: expect.stringContaining("web, ios or android"),
                  examples: [["web"]],
                },
              },
              additionalProperties: true,
            },
            definitions: { "PreviewPlatform.Name": { type: "string", enum: ["web", "ios", "android"] } },
          },
        },
      ])
    }),
  )

  const builtInput = (label: string) => ({
    ...input,
    provider: MachineProvider.ID.make("built"),
    config: { label },
  })

  const settled = (id: MachineTemplate.ID, actor: Actor.Info) =>
    Effect.flatMap(MachineTemplates.Service, (templates) => templates.get(actor, id)).pipe(
      Effect.repeat({
        until: (template) => template.buildStatus === "ready" || template.buildStatus === "failed",
        schedule: Schedule.spaced("20 millis"),
      }),
    )

  it.live("a save during a build waits for it, and the newest config builds next", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const setup = yield* team()
      const a = `a-${crypto.randomUUID()}`
      const b = `b-${crypto.randomUUID()}`
      const made = yield* templates.create(setup.admin, builtInput(a))
      expect(made).toMatchObject({ buildStatus: "queued", image: null })
      expect(yield* Queue.take(started)).toBe(a)
      expect((yield* templates.update(setup.admin, made.id, { config: { label: b } })).buildStatus).toBe("queued")
      yield* Deferred.succeed(gate(a), undefined)
      expect(yield* Queue.take(started)).toBe(b)
      yield* Deferred.succeed(gate(b), undefined)
      expect(yield* settled(made.id, setup.admin)).toMatchObject({ buildStatus: "ready", image: `image-${b}` })
    }),
  )

  it.live("save A, then B, then A during A's build: the image is A", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const setup = yield* team()
      const a = `a-${crypto.randomUUID()}`
      const b = `b-${crypto.randomUUID()}`
      const made = yield* templates.create(setup.admin, builtInput(a))
      expect(yield* Queue.take(started)).toBe(a)
      yield* templates.update(setup.admin, made.id, { config: { label: b } })
      yield* templates.update(setup.admin, made.id, { config: { label: a } })
      yield* Deferred.succeed(gate(b), undefined)
      yield* Deferred.succeed(gate(a), undefined)
      expect(yield* Queue.take(started)).toBe(a)
      expect(yield* settled(made.id, setup.admin)).toMatchObject({ buildStatus: "ready", image: `image-${a}` })
    }),
  )

  it.live("two build owners and a save during build start wait for that build before starting the new config", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const setup = yield* team()
      const a = `starting-${crypto.randomUUID()}`
      const b = `next-${crypto.randomUUID()}`
      const held = yield* Deferred.make<void>()
      starting.set(a, held)
      yield* Queue.clear(checked)
      const made = yield* templates.create(setup.admin, builtInput(a))
      expect(yield* Queue.take(started)).toBe(a)
      yield* Layer.build(Layer.fresh(builds))
      yield* templates.update(setup.admin, made.id, { config: { label: b } })
      yield* Deferred.succeed(held, undefined)
      const next = yield* Effect.raceFirst(
        Queue.take(started).pipe(Effect.map((label) => ({ type: "start", label }))),
        Queue.take(checked).pipe(Effect.map((label) => ({ type: "status", label }))),
      )
      expect(next).toEqual({ type: "status", label: a })
      yield* Deferred.succeed(gate(a), undefined)
      expect(yield* Queue.take(started)).toBe(b)
      yield* Deferred.succeed(gate(b), undefined)
      expect((yield* settled(made.id, setup.admin)).image).toBe(`image-${b}`)
    }),
  )

  it.live("a failed build keeps the last image and shows its error; a space cannot pick a template never built", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const spaces = yield* Space.Service
      const setup = yield* team()
      const broken = `broken-${crypto.randomUUID()}`
      const good = `good-${crypto.randomUUID()}`
      const made = yield* templates.create(setup.admin, builtInput(broken))
      expect(yield* Queue.take(started)).toBe(broken)
      const remote = { placement: "remote", environmentTemplateId: made.id } as const
      expect(yield* spaces.update(setup.ada, setup.space.id, { hand: remote }).pipe(Effect.flip)).toMatchObject({
        _tag: "Primitive.Invalid",
        field: "hand",
        message: `The machine template ${made.id} has no image yet; wait until its build is ready`,
      })
      yield* Deferred.succeed(gate(broken), undefined)
      expect(yield* settled(made.id, setup.admin)).toMatchObject({
        buildStatus: "failed",
        image: null,
        buildError: `${broken} does not build`,
      })
      expect(yield* spaces.update(setup.ada, setup.space.id, { hand: remote }).pipe(Effect.flip)).toMatchObject({
        message: `The machine template ${made.id} has no image: its build failed. Fix the template and save it again.`,
      })
      yield* templates.update(setup.admin, made.id, { config: { label: good } })
      expect(yield* Queue.take(started)).toBe(good)
      yield* Deferred.succeed(gate(good), undefined)
      expect((yield* settled(made.id, setup.admin)).image).toBe(`image-${good}`)
      expect((yield* spaces.update(setup.ada, setup.space.id, { hand: remote })).hand).toMatchObject(remote)
      const later = `broken-${crypto.randomUUID()}`
      yield* templates.update(setup.admin, made.id, { config: { label: later } })
      expect(yield* Queue.take(started)).toBe(later)
      yield* Deferred.succeed(gate(later), undefined)
      expect(yield* settled(made.id, setup.admin)).toMatchObject({
        buildStatus: "failed",
        image: `image-${good}`,
        buildError: `${later} does not build`,
      })
    }),
  )

  it.live("limited networking needs a provider that can limit hosts", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const setup = yield* team()
      const limited = {
        type: "limited",
        allowPackageManagers: true,
        allowMcpServers: false,
        allowedHosts: ["api.example.com"],
      } as const
      expect(yield* templates.create(setup.admin, { ...input, networking: limited }).pipe(Effect.flip)).toMatchObject({
        _tag: "Primitive.Invalid",
        field: "networking",
      })
      const label = `n-${crypto.randomUUID()}`
      yield* Deferred.succeed(gate(label), undefined)
      const made = yield* templates.create(setup.admin, { ...builtInput(label), networking: limited })
      expect(made.networking).toEqual(limited)
      expect(yield* Queue.take(started)).toBe(label)
    }),
  )

  it.live("Retry build uses unchanged config, preserves the ready image and coalesces duplicate requests", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const setup = yield* team()
      const good = `good-${crypto.randomUUID()}`
      const broken = `broken-${crypto.randomUUID()}`
      const made = yield* templates.create(setup.admin, builtInput(good))
      expect(yield* Queue.take(started)).toBe(good)
      yield* Deferred.succeed(gate(good), undefined)
      yield* settled(made.id, setup.admin)
      yield* templates.update(setup.admin, made.id, { config: { label: broken } })
      expect(yield* Queue.take(started)).toBe(broken)
      yield* Deferred.succeed(gate(broken), undefined)
      yield* settled(made.id, setup.admin)
      gates.set(broken, Deferred.makeUnsafe<void>())
      expect(yield* templates.retryBuild(setup.ada, made.id, {}).pipe(Effect.flip)).toMatchObject({
        _tag: "Primitive.Forbidden",
      })
      const retried = yield* Effect.all(
        Array.from({ length: 4 }, () => templates.retryBuild(setup.admin, made.id, {})),
        { concurrency: "unbounded" },
      )
      expect(retried.every((template) => template.image === `image-${good}`)).toBe(true)
      expect(yield* Queue.take(started)).toBe(broken)
      yield* Deferred.succeed(gate(broken), undefined)
      expect(yield* settled(made.id, setup.admin)).toMatchObject({
        config: { label: broken },
        buildStatus: "failed",
        image: `image-${good}`,
      })
      expect(yield* Queue.clear(started)).not.toContain(broken)
    }),
  )

  it.live("a first build completed after a system change is discarded and built again on the right system", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const setup = yield* team()
      const label = crypto.randomUUID()
      const id = MachineTemplate.ID.create()
      yield* Deferred.succeed(gate(`previous-${label}`), undefined)
      yield* Deferred.succeed(gate(label), undefined)
      yield* database.db.insert(Database.Schema.machine_template).values({
        id,
        organization_id: setup.organizationId,
        name: "Changing system",
        provider: MachineProvider.ID.make("built"),
        config: { label },
        sessions_per_machine: 8,
        build_status: "building",
        config_version: 1,
        build_id: `previous-${label}`,
        build_version: 1,
      })
      expect(yield* settled(id, setup.admin)).toMatchObject({ buildStatus: "ready", image: `image-${label}` })
      expect(yield* Queue.take(started)).toBe(label)
    }),
  )

  it.live("a preview counts the running copies that a change updates and replaces, and only an admin sees it", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const templates = yield* MachineTemplates.Service
      const setup = yield* team()
      const label = crypto.randomUUID()
      yield* Deferred.succeed(gate(label), undefined)
      const template = yield* templates.create(setup.admin, {
        name: "Preview",
        provider: MachineProvider.ID.make("built"),
        config: { label },
        sessionsPerEnvironment: 8,
        networking: { type: "unrestricted" },
      })
      const runs = Effect.fnUntraced(function* (machine: { readonly system: string; readonly binding: boolean }) {
        const spaceId = yield* Seed.space(setup.organizationId)
        const id = yield* Seed.hand(spaceId, template.id, machine.binding ? { binding: {} } : {})
        yield* database.db
          .update(Database.Schema.machine)
          .set({ image_template: { machineTemplateId: template.id, config: { label }, system: machine.system } })
          .where(eq(Database.Schema.machine.id, id))
      })
      yield* runs({ system: "ren-brain:sys2", binding: true })
      yield* runs({ system: "ren-brain:sys2", binding: true })
      yield* runs({ system: "ren-brain:sys1", binding: true })
      yield* runs({ system: "ren-brain:sys2", binding: false })
      const old = yield* Seed.hand(yield* Seed.space(setup.organizationId), template.id, { binding: {} })
      yield* database.db
        .update(Database.Schema.machine)
        .set({
          image_template: null,
          target: { machineTemplateId: template.id, image: null, config: { label }, system: null },
        })
        .where(eq(Database.Schema.machine.id, old))
      const preview = (input: MachineTemplate.UpdateInput) => templates.previewUpdate(setup.admin, template.id, input)
      expect(yield* preview({ name: "Other", config: { label } })).toEqual({
        updated: 0,
        replaced: 0,
        files: "deleted",
      })
      expect(yield* preview({ config: { label: `${label}-more` } })).toEqual({
        updated: 2,
        replaced: 2,
        files: "deleted",
      })
      expect(yield* preview({ config: { label: "less" } })).toEqual({ updated: 0, replaced: 4, files: "deleted" })
      expect((yield* templates.get(setup.admin, template.id)).config).toEqual({ label })
      const member = yield* user(setup.organizationId)
      expect((yield* templates.previewUpdate(member, template.id, {}).pipe(Effect.flip))._tag).toBe(
        "Primitive.Forbidden",
      )
    }),
  )

  it.live("a Ren restart during a build asks about that build, and starts no second one", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const setup = yield* team()
      const label = `running-${crypto.randomUUID()}`
      const id = MachineTemplate.ID.create()
      yield* database.db.insert(Database.Schema.machine_template).values({
        id,
        organization_id: setup.organizationId,
        name: "Running",
        provider: MachineProvider.ID.make("built"),
        config: { label },
        sessions_per_machine: 8,
        build_status: "building",
        config_version: 3,
        build_id: label,
        build_version: 3,
      })
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(Layer.fresh(builds))
          yield* Deferred.succeed(gate(label), undefined)
          expect(yield* settled(id, setup.admin)).toMatchObject({ buildStatus: "ready", image: `image-${label}` })
        }),
      )
      expect(yield* Queue.clear(started)).not.toContain(label)
    }),
  )

  it.live(
    "at start, a template built on another system image builds again on the provider's, and keeps its old image until then",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const setup = yield* team()
        const label = `system-${crypto.randomUUID()}`
        const id = MachineTemplate.ID.create()
        yield* database.db.insert(Database.Schema.machine_template).values({
          id,
          organization_id: setup.organizationId,
          name: "Old system",
          provider: MachineProvider.ID.make("built"),
          config: { label },
          sessions_per_machine: 8,
          build_status: "ready",
          image: "image-old",
          image_config: { label },
          image_system: "ren-brain:sys1",
        })
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* Layer.build(Layer.fresh(builds))
            expect(yield* Queue.take(started)).toBe(label)
            yield* Deferred.succeed(gate(label), undefined)
            expect(yield* settled(id, setup.admin)).toMatchObject({ buildStatus: "ready", image: `image-${label}` })
          }),
        )
        const row = (yield* database.db
          .select({ system: Database.Schema.machine_template.image_system })
          .from(Database.Schema.machine_template)
          .where(eq(Database.Schema.machine_template.id, id))).at(0)
        expect(row?.system).toBe("ren-brain:sys2")
      }),
  )

  it.live(
    "a running Ren builds again a template that an older Ren marked ready on another system image (rolling deploy)",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const setup = yield* team()
        const label = `overlap-${crypto.randomUUID()}`
        const id = MachineTemplate.ID.create()
        yield* database.db.insert(Database.Schema.machine_template).values({
          id,
          organization_id: setup.organizationId,
          name: "Older Ren",
          provider: MachineProvider.ID.make("built"),
          config: { label },
          sessions_per_machine: 8,
          build_status: "ready",
          image: "image-old",
          image_config: { label },
          image_system: "ren-brain:sys1",
        })
        expect(yield* Queue.take(started)).toBe(label)
        yield* Deferred.succeed(gate(label), undefined)
        expect(yield* settled(id, setup.admin)).toMatchObject({ buildStatus: "ready", image: `image-${label}` })
        const row = (yield* database.db
          .select({ system: Database.Schema.machine_template.image_system })
          .from(Database.Schema.machine_template)
          .where(eq(Database.Schema.machine_template.id, id))).at(0)
        expect(row?.system).toBe("ren-brain:sys2")
      }),
  )

  it.live("at start, Ren builds again a template left queued without a build", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const setup = yield* team()
      const label = `left-${crypto.randomUUID()}`
      const id = MachineTemplate.ID.create()
      yield* database.db.insert(Database.Schema.machine_template).values({
        id,
        organization_id: setup.organizationId,
        name: "Left",
        provider: MachineProvider.ID.make("built"),
        config: { label },
        sessions_per_machine: 8,
        build_status: "queued",
        config_version: 3,
      })
      yield* Deferred.succeed(gate(label), undefined)
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(Layer.fresh(builds))
          expect(yield* Queue.take(started)).toBe(label)
          expect(yield* settled(id, setup.admin)).toMatchObject({ buildStatus: "ready", image: `image-${label}` })
        }),
      )
    }),
  )
})
