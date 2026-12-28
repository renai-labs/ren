import { describe, expect } from "bun:test"
import { BrainProviders } from "./lib/brain-providers.js"
import { Database } from "@ren/db/database"
import { Testing } from "@ren/db/testing"
import type { Agent as AgentSchema } from "@ren/schema/agent"
import { Brain } from "@ren/schema/brain"
import { Label } from "@ren/schema/label"
import type { SessionSettings } from "@ren/schema/session/settings"
import type { Settings as SettingsSchema } from "@ren/schema/settings"
import { asc, eq, isNull } from "drizzle-orm"
import { Effect, Layer } from "effect"
import { ReferenceCheck } from "../src/reference-check.js"
import { Access } from "../src/access.js"
import { EgressControl } from "../src/egress-control.js"
import { Agent } from "../src/agent.js"
import { AgentMembership } from "../src/agent/membership.js"
import { Settings } from "../src/settings.js"
import { RenSettings } from "../src/settings/ren.js"
import { SettingsRows } from "../src/settings/rows.js"
import { Space } from "../src/space.js"
import { SpaceMember } from "../src/space/member.js"
import { Onboarding } from "../src/onboarding.js"
import { testEffect } from "./lib/effect.js"
import { Seed } from "./lib/seed.js"

const it = testEffect(
  Layer.mergeAll(Settings.layer, Agent.layer, AgentMembership.layer).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Space.layer.pipe(Layer.provide(Onboarding.layer), Layer.provide(BrainProviders.none)),
        SpaceMember.layer,
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(Access.layer, EgressControl.layerNone, ReferenceCheck.layerNone)),
    Layer.provideMerge(Testing.layer),
  ),
)

const layer = (settings: Partial<SettingsSchema.Info>): SettingsSchema.Info => ({
  permissions: [],
  references: [],
  ...settings,
})

const write = (owner: SettingsRows.Owner, settings: Partial<SettingsSchema.Info>) =>
  Effect.flatMap(Database.Service, (database) =>
    database.transaction((transaction) => SettingsRows.write(transaction, owner, layer(settings))),
  )

const global = (name: string, input: { readonly isSubagent: boolean }) =>
  Effect.gen(function* () {
    const id = yield* Seed.globalAgent(name, input)
    yield* write({ agent_id: id }, { instructions: `You are ${name}.` })
    return id
  })

const setup = Effect.gen(function* () {
  const spaces = yield* Space.Service
  const database = yield* Database.Service
  const organizationId = yield* Seed.organization()
  const ada = yield* Seed.actor(organizationId, "member")
  const factory = yield* spaces.create(ada, { name: "Factory" })
  const elsewhere = yield* spaces.create(ada, { name: "Elsewhere" })
  const sessionId = yield* Seed.session({ organizationId, spaceId: factory.id, createdBy: ada.userId })
  yield* global("ren", { isSubagent: false })
  yield* global("general", { isSubagent: true })
  const explore = yield* global("explore", { isSubagent: true })
  const create = (
    name: string,
    input: { readonly isSubagent?: boolean; readonly ownerSpaceId?: typeof factory.id } = {},
  ) =>
    Effect.flatMap(Agent.Service, (agents) =>
      agents.create(ada, {
        name,
        description: `Helps as ${name}.`,
        isSubagent: input.isSubagent ?? false,
        ownerSpaceId: input.ownerSpaceId ?? factory.id,
        settings: layer({ instructions: `You are ${name}.` }),
      }),
    )
  const useAgent = (agentId: AgentSchema.ID) =>
    database.db
      .update(Database.Schema.agent_session)
      .set({ agent_id: agentId })
      .where(eq(Database.Schema.agent_session.id, sessionId))
  return {
    ada,
    organizationId,
    factory,
    elsewhere,
    sessionId,
    brainId: Brain.ofSession(sessionId),
    explore,
    create,
    useAgent,
  }
})

const layersOf = (settings: Settings.Interface, brainId: Brain.ID) =>
  Effect.map(settings.pull(brainId), (pulled) => pulled.layers)

const names = (layers: SessionSettings.Layers) =>
  layers.agents.map((agent) => `${agent.name}${agent.isSubagent ? " (subagent)" : ""}`)

describe("Settings.pull", () => {
  it.live(
    "a session reads Ren, its org, its space, its agent, the space's subagents and Ren's subagents, each with a hash",
    () =>
      Effect.gen(function* () {
        const settings = yield* Settings.Service
        const s = yield* setup
        yield* write(SettingsRows.ren, {
          instructions: "House rules.",
          model: { endpointId: "stub", modelId: "stub-model" },
        })
        yield* write({ organization_id: s.organizationId }, { instructions: "Never print secrets." })
        yield* write({ space_id: s.factory.id }, { instructions: "We use Bun." })
        const build = yield* s.create("build")
        yield* s.create("reviewer", { isSubagent: true })
        yield* s.useAgent(build.id)
        const read = yield* layersOf(settings, s.brainId)
        expect(read.ren.settings).toEqual(
          layer({ instructions: "House rules.", model: { endpointId: "stub", modelId: "stub-model" } }),
        )
        expect(read.organization.settings).toEqual(layer({ instructions: "Never print secrets." }))
        expect(read.space.settings).toEqual(layer({ instructions: "We use Bun." }))
        expect(names(read)).toEqual(["build", "explore (subagent)", "general (subagent)", "reviewer (subagent)"])
        expect(read.agents.find((agent) => agent.name === "build")?.settings).toEqual(
          layer({ instructions: "You are build." }),
        )
        expect(read.agents.find((agent) => agent.name === "reviewer")?.settings).toEqual(
          layer({ instructions: "You are reviewer." }),
        )
        expect([read.ren, read.organization, read.space, ...read.agents].every((each) => Boolean(each.hash))).toBe(true)
      }),
  )

  it.live("a session with no agent of its own runs as Ren's agent, and a layer with no row has no hash", () =>
    Effect.gen(function* () {
      const settings = yield* Settings.Service
      const s = yield* setup
      const read = yield* layersOf(settings, s.brainId)
      expect([read.ren, read.organization, read.space]).toEqual([{ hash: null }, { hash: null }, { hash: null }])
      expect(names(read)).toEqual(["explore (subagent)", "general (subagent)", "ren"])
      expect(read.agents.find((agent) => agent.name === "ren")).toMatchObject({
        description: "The ren agent",
        settings: layer({ instructions: "You are ren." }),
      })
    }),
  )

  it.live("an edit of one of Ren's agents changes only that agent's hash", () =>
    Effect.gen(function* () {
      const settings = yield* Settings.Service
      const s = yield* setup
      const hashes = Effect.map(layersOf(settings, s.brainId), (read) =>
        Object.fromEntries(read.agents.map((agent) => [agent.name, agent.hash])),
      )
      const before = yield* hashes
      yield* write({ agent_id: s.explore }, { instructions: "You only search." })
      const after = yield* hashes
      expect(Object.keys(before).filter((name) => before[name] !== after[name])).toEqual(["explore"])
    }),
  )

  it.live(
    "an archived agent, a removed one and another session's primary agent are not listed, and a primary agent that became a subagent is listed as one",
    () =>
      Effect.gen(function* () {
        const settings = yield* Settings.Service
        const agents = yield* Agent.Service
        const memberships = yield* AgentMembership.Service
        const s = yield* setup
        const build = yield* s.create("build")
        yield* s.create("other")
        const archived = yield* s.create("archived", { isSubagent: true })
        const visiting = yield* s.create("visiting", { isSubagent: true, ownerSpaceId: s.elsewhere.id })
        const joined = yield* memberships.create(s.ada, { agentId: visiting.id, spaceId: s.factory.id })
        yield* agents.archive(s.ada, archived.id)
        yield* s.useAgent(build.id)
        expect(names(yield* layersOf(settings, s.brainId))).toEqual([
          "build",
          "explore (subagent)",
          "general (subagent)",
          "visiting (subagent)",
        ])
        yield* memberships.archive(s.ada, joined.id)
        yield* agents.update(s.ada, build.id, { isSubagent: true, description: "Builds features." })
        expect(names(yield* layersOf(settings, s.brainId))).toEqual([
          "build (subagent)",
          "explore (subagent)",
          "general (subagent)",
          "ren",
        ])
      }),
  )

  it.live("an ownership move keeps an agent's hash, and an edit of its name, description or settings changes it", () =>
    Effect.gen(function* () {
      const settings = yield* Settings.Service
      const agents = yield* Agent.Service
      const memberships = yield* AgentMembership.Service
      const s = yield* setup
      const reviewer = yield* s.create("reviewer", { isSubagent: true })
      const hash = Effect.map(
        layersOf(settings, s.brainId),
        (read) => read.agents.find((agent) => !["ren", "general", "explore"].includes(agent.name))?.hash,
      )
      const before = yield* hash
      yield* memberships.create(s.ada, { agentId: reviewer.id, spaceId: s.elsewhere.id })
      yield* agents.transferOwnership(s.ada, reviewer.id, { spaceId: s.elsewhere.id })
      expect(yield* hash).toBe(before)
      const seen = new Set([before])
      for (const input of [
        { name: "checker" },
        { description: "Checks work" },
        { settings: layer({ instructions: "You check." }) },
      ]) {
        yield* agents.update(s.ada, reviewer.id, input)
        const after = yield* hash
        expect(seen.has(after)).toBe(false)
        seen.add(after)
      }
    }),
  )

  it.live(
    "a brain with 3 chats gets a changed space layer once, no bodies for current hashes, and each chat's primary agent",
    () =>
      Effect.gen(function* () {
        const settings = yield* Settings.Service
        const database = yield* Database.Service
        const s = yield* setup
        const owner = { organizationId: s.organizationId, spaceId: s.factory.id, createdBy: s.ada.userId }
        const second = yield* Seed.session({ ...owner, brainId: s.brainId })
        const third = yield* Seed.session({ ...owner, brainId: s.brainId })
        const build = yield* s.create("build")
        yield* database.db
          .update(Database.Schema.agent_session)
          .set({ agent_id: build.id })
          .where(eq(Database.Schema.agent_session.id, third))
        yield* write({ space_id: s.factory.id }, { instructions: "We use Bun." })
        const first = yield* settings.pull(s.brainId)
        expect(first.chats.map((chat) => [chat.id, chat.agent])).toEqual([
          [s.sessionId, "ren"],
          [second, "ren"],
          [third, "build"],
        ])
        expect(first.layers.space.settings).toEqual(layer({ instructions: "We use Bun." }))
        expect(yield* settings.pull(s.brainId)).toEqual(first)
      }),
  )

  it.live("a brain that names chats gets those of its own chats, an archived one too, and the layers of all", () =>
    Effect.gen(function* () {
      const settings = yield* Settings.Service
      const database = yield* Database.Service
      const s = yield* setup
      const owner = { organizationId: s.organizationId, spaceId: s.factory.id, createdBy: s.ada.userId }
      const archived = yield* Seed.session({ ...owner, brainId: s.brainId })
      const foreign = yield* Seed.session(owner)
      const build = yield* s.create("build")
      yield* s.useAgent(build.id)
      yield* database.db
        .update(Database.Schema.agent_session)
        .set({ archived_at: new Date() })
        .where(eq(Database.Schema.agent_session.id, archived))
      const all = yield* settings.pull(s.brainId)
      expect(all.chats).toEqual([
        { id: s.sessionId, agent: "build", archived: false },
        { id: archived, agent: "ren", archived: true },
      ])
      expect(names(all.layers)).toContain("build")
      expect(yield* settings.pull(s.brainId, [archived, foreign])).toEqual({
        layers: all.layers,
        chats: [{ id: archived, agent: "ren", archived: true }],
      })
      expect(yield* settings.pull(s.brainId, [])).toEqual({ layers: all.layers, chats: [] })
    }),
  )
})

const empty = { permissions: [], references: [] }

describe("SettingsRows", () => {
  it.live("an org, a space, an agent and Ren each have one settings row, and a write replaces it", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const owner = yield* Seed.owner()
      const agentId = yield* Seed.agent(owner, "build", { isSubagent: false })
      const owners: ReadonlyArray<SettingsRows.Owner> = [
        { organization_id: owner.organizationId },
        { space_id: owner.spaceId },
        { agent_id: agentId },
        SettingsRows.ren,
      ]
      for (const each of owners) {
        yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* SettingsRows.write(transaction, each, { ...empty, instructions: "First." })
            yield* SettingsRows.write(transaction, each, { ...empty, instructions: "Second." })
          }),
        )
        expect(
          (yield* Effect.flip(database.db.insert(Database.Schema.settings).values({ ...each, settings: empty })))._tag,
        ).toBe("EffectDrizzleQueryError")
      }
      const instructions = Effect.map(database.db.select().from(Database.Schema.settings), (rows) =>
        Object.fromEntries(rows.map((row) => [row.owner_id, row.settings.instructions])),
      )
      expect(yield* instructions).toEqual({
        [owner.organizationId]: "Second.",
        [owner.spaceId]: "Second.",
        [agentId]: "Second.",
        ren: "Second.",
      })
      yield* database.db.delete(Database.Schema.space).where(eq(Database.Schema.space.id, owner.spaceId))
      expect(yield* instructions).toEqual({ [owner.organizationId]: "Second.", ren: "Second." })
    }),
  )

  it.live("two references with the same alias are refused", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const docs = { alias: "docs", repository: "https://github.com/acme/docs", description: "Product docs" }
      const refused = yield* Effect.flip(
        database.transaction((transaction) =>
          SettingsRows.write(transaction, SettingsRows.ren, {
            permissions: [],
            references: [docs, { ...docs, branch: "main" }],
          }),
        ),
      )
      expect(refused).toMatchObject({ _tag: "Primitive.Conflict", message: "Two references use the alias docs." })
    }),
  )
})

const renSettings = (instructions: string) => ({ instructions, permissions: [], references: [] })

const apply = (defaults: RenSettings.Defaults) =>
  Effect.flatMap(Database.Service, (database) =>
    database.transaction((transaction) => RenSettings.apply(transaction, defaults)),
  )

const globalAgents = Effect.flatMap(Database.Service, (database) =>
  database.db
    .select({
      id: Database.Schema.agent.id,
      name: Database.Schema.agent.name,
      description: Database.Schema.agent.description,
      archived: Database.Schema.agent.archived_at,
    })
    .from(Database.Schema.agent)
    .where(isNull(Database.Schema.agent.organization_id))
    .orderBy(asc(Database.Schema.agent.name)),
)

describe("RenSettings.apply", () => {
  it.live("a rerun updates Ren's agents in place and archives the ones it no longer lists", () =>
    Effect.gen(function* () {
      yield* apply({
        settings: renSettings("House rules."),
        agents: [
          { name: "ren", description: "Ren", isSubagent: false, settings: renSettings("You are Ren.") },
          { name: "explore", description: "Explores", isSubagent: true, settings: renSettings("You search.") },
        ],
      })
      const first = yield* globalAgents
      yield* apply({
        settings: renSettings("House rules, revised."),
        agents: [
          { name: "ren", description: "Ren, revised", isSubagent: false, settings: renSettings("You are Ren.") },
        ],
      })
      const second = yield* globalAgents
      expect(second.map((agent) => [agent.name, agent.description, Boolean(agent.archived)])).toEqual([
        ["explore", "Explores", true],
        ["ren", "Ren, revised", false],
      ])
      expect(second.map((agent) => agent.id)).toEqual(first.map((agent) => agent.id))
    }),
  )

  it.live("writes the system labels with their fixed IDs, once however often it runs", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      yield* apply({ settings: renSettings("House rules."), agents: [] })
      yield* apply({ settings: renSettings("House rules."), agents: [] })
      const labels = yield* database.db
        .select({ id: Database.Schema.label.id, name: Database.Schema.label.name })
        .from(Database.Schema.label)
        .where(isNull(Database.Schema.label.organization_id))
        .orderBy(asc(Database.Schema.label.id))
      expect(labels).toEqual(Label.system.map((label) => ({ id: label.id, name: label.name })))
    }),
  )
})
