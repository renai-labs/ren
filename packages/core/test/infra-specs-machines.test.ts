import { describe, expect } from "bun:test"
import { Database } from "@ren/db/database"
import { Brain } from "@ren/schema/brain"
import { Infra } from "@ren/schema/infra"
import { Machine } from "@ren/schema/machine"
import { MachineProvider } from "@ren/schema/machine-provider"
import type { Space as SpaceSchema } from "@ren/schema/space"
import { eq } from "drizzle-orm"
import { Effect, Schema, Struct } from "effect"
import { SqlClient } from "effect/sql"
import type { Actor } from "../src/actor.js"
import { ChannelProvider } from "../src/channel-provider.js"
import { InfraSpecs } from "../src/infra-specs.js"
import { MachineTemplates } from "../src/machine-templates.js"
import { Space } from "../src/space.js"
import { testEffect } from "./lib/effect.js"
import { InfraFixture } from "./lib/infra.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(InfraFixture.layer(ChannelProvider.layer(Effect.succeed([]))))

const change = InfraFixture.change

const template = {
  provider: MachineProvider.ID.make("test"),
  config: { label: "python" },
  sessionsPerEnvironment: 2,
  networking: { type: "unrestricted" },
} as const

const python = { ...Struct.omit(template, ["sessionsPerEnvironment"]), chatsPerMachine: 2 }

const folder = (
  o: { readonly bindings: ReturnType<typeof InfraFixture.bindings> },
  spaces: Record<string, unknown>,
  machines: Record<string, unknown>,
) => ({ bindings: o.bindings, spec: InfraFixture.spec(spaces, {}, {}, machines) })

const listed = Effect.fnUntraced(function* (actor: Actor.Info) {
  const templates = yield* MachineTemplates.Service
  return (yield* templates.list(actor, { page: 1, pageSize: 50 })).items
})

const hand = Effect.fnUntraced(function* (actor: Actor.Info, id: SpaceSchema.ID) {
  const spaces = yield* Space.Service
  return (yield* spaces.get(actor, id)).hand
})

describe("InfraSpecs machines", () => {
  it.live("pull writes the org's machines and each shared space's runtime, and its plan is empty", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const spaces = yield* Space.Service
      const infra = yield* InfraSpecs.Service
      const o = yield* InfraFixture.org
      const provider = MachineProvider.ID.make("test")
      const made = yield* templates.create(o.admin, { ...template, name: "Python", description: "Data work." })
      yield* spaces.update(o.admin, o.home.id, {
        brainScope: "session",
        brain: { provider, environmentTemplateId: made.id },
        hand: { placement: "remote", environmentTemplateId: made.id },
      })

      const pulled = yield* infra.pull(o.admin, {})

      expect(Schema.encodeSync(Infra.Pulled)(pulled).spec.machines).toEqual({
        Python: { ...python, description: "Data work." },
      })
      expect(pulled.spec.spaces["home"]).toMatchObject({
        brainScope: "session",
        brain: { machine: "Python" },
        hand: { placement: "remote", machine: "Python" },
      })
      expect(pulled.write).toContain("machines/Python")
      expect(yield* infra.plan(o.admin, yield* InfraFixture.replan(pulled))).toMatchObject({
        changes: [],
        problems: [],
        lock: pulled.lock,
      })
    }),
  )

  it.live(
    "apply creates a template from the folder, updates what changed, and archives it when the folder drops it",
    () =>
      Effect.gen(function* () {
        const infra = yield* InfraSpecs.Service
        const templates = yield* MachineTemplates.Service
        const o = yield* InfraFixture.org
        const first = folder(o, { home: { name: "Home" } }, { Python: python })

        const created = yield* infra.plan(o.admin, first)
        expect(created).toMatchObject({
          changes: [change("create", "machine", "machines/Python")],
          problems: [],
        })
        yield* infra.apply(o.admin, { ...first, digest: created.digest })
        const made = (yield* listed(o.admin)).at(0)
        expect(made).toMatchObject({ name: "Python", provider: "test", config: { label: "python" } })
        expect(yield* infra.plan(o.admin, first)).toMatchObject({ changes: [], problems: [] })

        const second = yield* InfraFixture.current(
          o.admin,
          folder(
            o,
            { home: { name: "Home" } },
            { Python: { ...python, config: { label: "python3" }, chatsPerMachine: 4 } },
          ),
        )
        const updated = yield* infra.plan(o.admin, second)
        expect(InfraFixture.withoutValues(updated.changes)).toEqual([
          change("update", "machine", "machines/Python", { fields: ["config", "chatsPerMachine"] }),
        ])
        yield* infra.apply(o.admin, { ...second, digest: updated.digest })
        expect(yield* templates.get(o.admin, made?.id ?? "")).toMatchObject({
          config: { label: "python3" },
          sessionsPerEnvironment: 4,
        })

        const third = yield* InfraFixture.current(o.admin, folder(o, { home: { name: "Home" } }, {}))
        const archived = yield* infra.plan(o.admin, third)
        expect(archived.changes).toEqual([change("archive", "machine", "machines/Python")])
        yield* infra.apply(o.admin, { ...third, digest: archived.digest })
        expect(yield* listed(o.admin)).toEqual([])
      }),
  )

  it.live("apply creates a template before a space's hand names it, and moves the hand off before archiving it", () =>
    Effect.gen(function* () {
      const infra = yield* InfraSpecs.Service
      const o = yield* InfraFixture.org
      const remote = yield* InfraFixture.current(
        o.admin,
        folder(o, { home: { name: "Home", hand: { placement: "remote", machine: "Python" } } }, { Python: python }),
      )

      const planned = yield* infra.plan(o.admin, remote)
      expect(planned.problems).toEqual([])
      expect(InfraFixture.withoutValues(planned.changes)).toEqual([
        change("create", "machine", "machines/Python"),
        change("update", "space", "spaces/home", { fields: ["hand"] }),
      ])
      const applied = yield* infra.apply(o.admin, { ...remote, digest: planned.digest })
      const made = (yield* listed(o.admin)).at(0)
      expect(yield* hand(o.admin, o.home.id)).toMatchObject({
        placement: "remote",
        environmentTemplateId: made?.id ?? "",
      })
      expect(yield* infra.plan(o.admin, { ...remote, lock: applied.lock })).toMatchObject({ changes: [], problems: [] })

      const back = { ...folder(o, { home: { name: "Home" } }, {}), lock: applied.lock }
      const reverted = yield* infra.plan(o.admin, back)
      expect(InfraFixture.withoutValues(reverted.changes)).toEqual([
        change("update", "space", "spaces/home", { fields: ["hand"] }),
        change("archive", "machine", "machines/Python"),
      ])
      yield* infra.apply(o.admin, { ...back, digest: reverted.digest })
      expect(yield* hand(o.admin, o.home.id)).toEqual({ placement: "colocated" })
      expect(yield* listed(o.admin)).toEqual([])
    }),
  )

  it.live("deploy.yaml makes a device the default of a space only when its owner allowed the space", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const spaces = yield* Space.Service
      const infra = yield* InfraSpecs.Service
      const o = yield* InfraFixture.org
      const ada = yield* Seed.user({ name: "Ada", email: "Ada@acme.com" })
      yield* Seed.member(o.organizationId, ada.id, "member")
      const owner = { organizationId: o.organizationId, userId: ada.id }
      const deviceId = yield* Seed.device(owner, { name: "Mac mini", spaceIds: [], offlineSince: new Date() })
      const bound = (device: string) => ({
        ...folder(o, { home: { name: "Home", hand: { placement: "none" } } }, {}),
        bindings: InfraFixture.bindings(o.organizationId.toLowerCase(), {
          home: { hand: { device, owner: "ada@acme.com" } },
        }),
      })
      const input = yield* InfraFixture.current(o.admin, bound("Mac mini"))
      const at = "deploy.yaml/spaces/home/hand"
      // oxlint-disable-next-line ren/no-comments -- The same words for a device that is not there and for one that is not shared, so nobody learns the names of a person's devices.
      const problem = (device: string) => [
        {
          path: at,
          message: `The space “home” can use no device “${device}” of ada@acme.com. They connect it with “ren device connect”, and allow the space in Settings → Machines.`,
        },
      ]
      expect((yield* infra.plan(o.admin, bound("Mac Pro"))).problems).toEqual(problem("Mac Pro"))
      const refused = yield* infra.plan(o.admin, input)
      expect(refused.problems).toEqual(problem("Mac mini"))
      expect((yield* infra.apply(o.admin, { ...input, digest: refused.digest }).pipe(Effect.flip))._tag).toBe(
        "Primitive.Invalid",
      )

      yield* sql`insert into device_space (device_id, space_id) values (${deviceId}, ${o.home.id})`
      const planned = yield* infra.plan(o.admin, input)
      expect([planned.problems, InfraFixture.withoutValues(planned.changes)]).toEqual([
        [],
        [change("update", "space", "spaces/home", { fields: ["hand"] })],
      ])
      const applied = yield* infra.apply(o.admin, { ...input, digest: planned.digest })
      expect((yield* spaces.get(o.admin, o.home.id)).defaultHand).toEqual({
        placement: "device",
        deviceId,
      })
      expect(yield* infra.plan(o.admin, { ...input, lock: applied.lock })).toMatchObject({ changes: [], problems: [] })
      const pulled = yield* infra.pull(o.admin, {})
      expect([pulled.bindings.spaces["home"]?.hand, pulled.spec.spaces["home"]?.hand]).toEqual([
        { device: "Mac mini", owner: "ada@acme.com" },
        undefined,
      ])

      yield* Seed.device(owner, { name: "Mac mini", spaceIds: [o.home.id] })
      expect((yield* infra.plan(o.admin, input)).problems).toEqual([
        { path: at, message: "ada@acme.com has 2 devices named “Mac mini”. Rename one of them." },
      ])
    }),
  )

  it.live(
    "a space whose brain needs a hand gets the standard machine when its file names none, and refuses the others",
    () =>
      Effect.gen(function* () {
        const infra = yield* InfraSpecs.Service
        const o = yield* InfraFixture.org
        const cloud = (hand?: Record<string, unknown>) =>
          InfraFixture.current(
            o.admin,
            folder(
              o,
              { home: { name: "Home" }, lab: { name: "Lab", brain: { provider: "cloud" }, ...(hand && { hand }) } },
              {},
            ),
          )
        const problems = yield* Effect.forEach(["colocated", "none", "standard"], (placement) =>
          cloud({ placement }).pipe(
            Effect.flatMap((input) => infra.plan(o.admin, input)),
            Effect.map((plan) => plan.problems),
          ),
        )
        expect(problems).toEqual([
          [
            {
              path: "spaces/lab/hand",
              message: "The brain of this space needs a hand: “standard” or “remote”, not “colocated”.",
            },
          ],
          [
            {
              path: "spaces/lab/hand",
              message: "The brain of this space needs a hand: “standard” or “remote”, not “none”.",
            },
          ],
          [],
        ])
        const input = yield* cloud()
        const plan = yield* infra.plan(o.admin, input)
        yield* infra.apply(o.admin, { ...input, digest: plan.digest })
        const spaces = yield* Space.Service
        expect((yield* spaces.get(o.admin, "lab")).defaultHand).toEqual({ placement: "standard" })
        const pulled = Schema.encodeSync(Infra.Pulled)(yield* infra.pull(o.admin, {}))
        expect(pulled.spec.spaces.lab).toMatchObject({ brain: { provider: "cloud" } })
        expect(pulled.spec.spaces.lab).not.toHaveProperty("hand")
      }),
  )

  it.live("a space with its own brain machine can name the standard one, and a pull writes it", () =>
    Effect.gen(function* () {
      const infra = yield* InfraSpecs.Service
      const o = yield* InfraFixture.org
      const input = yield* InfraFixture.current(
        o.admin,
        folder(o, { home: { name: "Home", hand: { placement: "standard" } } }, {}),
      )
      const plan = yield* infra.plan(o.admin, input)
      yield* infra.apply(o.admin, { ...input, digest: plan.digest })
      const pulled = Schema.encodeSync(Infra.Pulled)(yield* infra.pull(o.admin, {}))
      expect(pulled.spec.spaces.home).toMatchObject({ hand: { placement: "standard" } })
    }),
  )

  it.live(
    "a folder that changes a space's brain provider changes it with its scope and hand, or none of them while chats have files there",
    () =>
      Effect.gen(function* () {
        const infra = yield* InfraSpecs.Service
        const database = yield* Database.Service
        const o = yield* InfraFixture.org
        const chat = { organizationId: o.admin.organizationId, spaceId: o.home.id, createdBy: o.admin.userId }
        const shared = Brain.ID.create()
        yield* Seed.session({ ...chat, brainId: shared })
        const wanted = yield* InfraFixture.current(
          o.admin,
          folder(o, { home: { name: "Home", brainScope: "session", brain: { provider: "cloud" } } }, {}),
        )
        const planned = yield* infra.plan(o.admin, wanted)
        expect(planned.problems).toEqual([])
        expect(planned.changes).toMatchObject([
          {
            path: "spaces/home",
            fields: ["brainScope", "brain", "hand"],
            consequences: [{ type: "brainSwitches", from: "Test", to: "Test", chats: 1, working: 0 }],
          },
        ])
        yield* Seed.session(chat)
        const archived = yield* Seed.session({ ...chat, brainId: shared })
        yield* database.db
          .update(Database.Schema.agent_session)
          .set({ archived_at: new Date() })
          .where(eq(Database.Schema.agent_session.id, archived))
        yield* database.db
          .update(Database.Schema.brain)
          .set({ hand: { placement: "colocated" } })
          .where(eq(Database.Schema.brain.id, shared))
        yield* database.db
          .update(Database.Schema.machine)
          .set({ binding: { name: "one" } })
          .where(eq(Database.Schema.machine.id, Machine.ofBrain(shared)))
        const later = yield* infra.plan(o.admin, wanted)
        expect([later.changes[0]?.consequences, later.digest]).toMatchObject([
          [{ chats: 2, withFiles: 2, archivedWithFiles: 1 }],
          planned.digest,
        ])
        const space = Effect.map(
          database.db.select().from(Database.Schema.space).where(eq(Database.Schema.space.id, o.home.id)),
          (rows) => rows.at(0),
        )
        const before = { brain_provider: null, brain_scope: "space", hand_placement: "colocated" }
        yield* infra.apply(o.admin, { ...wanted, digest: planned.digest })
        expect(yield* space).toMatchObject({ ...before, brain_change_state: null })
        yield* Seed.updateMachine(shared, { binding: null })
        yield* infra.apply(o.admin, { ...wanted, digest: planned.digest })
        expect(yield* space).toMatchObject({
          ...before,
          brain_change_state: "running",
          brain_change_step: "files",
          brain_change_input: {
            brain: { provider: "cloud" },
            brainScope: "session",
            hand: { placement: "standard" },
          },
        })
      }),
  )

  it.live("a plan reports each part that apply would refuse: providers, configs and templates not built yet", () =>
    Effect.gen(function* () {
      const infra = yield* InfraSpecs.Service
      const o = yield* InfraFixture.org

      const plan = yield* infra.plan(
        o.admin,
        folder(
          o,
          {
            home: {
              name: "Home",
              brain: { provider: "nope" },
              hand: { placement: "remote", machine: "Built" },
            },
          },
          {
            Built: { provider: "built", config: { label: "built" } },
            Empty: { provider: "test", config: { label: "" } },
            Ghost: { provider: "nope", config: {} },
          },
        ),
      )

      expect(plan.problems).toEqual([
        { path: "machines/Empty", message: expect.stringContaining("label") },
        { path: "machines/Ghost", message: "This deployment has no machine provider “nope”." },
        { path: "spaces/home/brain", message: "This deployment has no brain provider “nope”." },
        {
          path: "spaces/home/hand",
          message:
            "Machine “Built” has no image until its first build is ready. Apply it without this change first, then apply again when it is built.",
        },
      ])
    }),
  )

  it.live("archiving a template that a space outside the spec uses is a plan problem", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const templates = yield* MachineTemplates.Service
      const infra = yield* InfraSpecs.Service
      const o = yield* InfraFixture.org
      const made = yield* templates.create(o.admin, {
        ...template,
        name: "Python",
      })
      const own = yield* InfraFixture.privateSpace(o, "own")
      yield* database.db
        .update(Database.Schema.space)
        .set({ hand_placement: "remote", hand_template_id: made.id })
        .where(eq(Database.Schema.space.id, own))
      const input = { ...(yield* InfraFixture.pulled(o.admin)), spec: InfraFixture.spec({ home: { name: "Home" } }) }

      const plan = yield* infra.plan(o.admin, input)

      expect(plan.changes).toEqual([change("archive", "machine", "machines/Python")])
      expect(plan.problems).toEqual([
        {
          path: "machines/Python",
          message:
            "Space “Team” uses this machine, and the folder does not manage it. Pick another brain or hand for it in the app first.",
        },
      ])
    }),
  )

  it.live(
    "a plan says how many running copies a changed config replaces, and only the first one changes its digest",
    () =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const infra = yield* InfraSpecs.Service
        const o = yield* InfraFixture.org
        const declared = folder(o, { home: { name: "Home" } }, { Python: python })
        const created = yield* infra.plan(o.admin, declared)
        yield* infra.apply(o.admin, { ...declared, digest: created.digest })
        const made = (yield* listed(o.admin)).at(0)
        if (!made) return yield* Effect.die(new Error("no template"))
        const run = Effect.gen(function* () {
          const id = yield* Seed.hand(o.home.id, made.id, { binding: {} })
          yield* database.db
            .update(Database.Schema.machine)
            .set({ image_template: { machineTemplateId: made.id, config: made.config, system: null } })
            .where(eq(Database.Schema.machine.id, id))
        })
        const planned = Effect.fnUntraced(function* (python: Record<string, unknown>) {
          const input = yield* InfraFixture.current(o.admin, folder(o, { home: { name: "Home" } }, { Python: python }))
          const plan = yield* infra.plan(o.admin, input)
          return { digest: plan.digest, consequences: plan.changes.at(0)?.consequences }
        })
        const changed = { ...python, config: { label: "python3" } }
        const harmless = yield* planned(changed)
        expect(harmless.consequences).toBeUndefined()
        yield* run
        expect((yield* planned({ ...python, chatsPerMachine: 4 })).consequences).toBeUndefined()
        const first = yield* planned(changed)
        yield* run
        const second = yield* planned(changed)
        expect([first, second].map((each) => each.consequences)).toEqual([
          [{ type: "machinesReplaced", machines: 1, files: "deleted" }],
          [{ type: "machinesReplaced", machines: 2, files: "deleted" }],
        ])
        expect(second.digest).toBe(first.digest)
        expect(first.digest).not.toBe(harmless.digest)
      }),
  )

  it.live("a change in Ren to a template since the lock is changed, and a change on both sides is a conflict", () =>
    Effect.gen(function* () {
      const templates = yield* MachineTemplates.Service
      const infra = yield* InfraSpecs.Service
      const o = yield* InfraFixture.org
      const declared = folder(o, { home: { name: "Home" } }, { Python: python })
      const created = yield* infra.plan(o.admin, declared)
      const applied = yield* infra.apply(o.admin, { ...declared, digest: created.digest })
      const made = (yield* listed(o.admin)).at(0)
      yield* templates.update(o.admin, made?.id ?? (yield* Effect.die(new Error("no template"))), {
        sessionsPerEnvironment: 3,
      })

      expect((yield* infra.plan(o.admin, { ...declared, lock: applied.lock })).changes).toEqual([
        change("update", "machine", "machines/Python", {
          status: "changed",
          fields: ["chatsPerMachine"],
          values: [{ field: "chatsPerMachine", ren: "3", folder: "2" }],
        }),
      ])
      const edited = {
        ...folder(o, { home: { name: "Home" } }, { Python: { ...python, config: { label: "python3" } } }),
        lock: applied.lock,
      }
      expect(InfraFixture.withoutValues((yield* infra.plan(o.admin, edited)).changes)).toEqual([
        change("update", "machine", "machines/Python", {
          status: "conflict",
          fields: ["config", "chatsPerMachine"],
        }),
      ])
    }),
  )
})
