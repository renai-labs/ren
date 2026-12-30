export * as Seed from "./seed.js"

import { MachineProvider } from "../../src/machine-provider.js"
import { Database } from "@ren/db/database"
import { Agent } from "@ren/schema/agent"
import { App } from "@ren/schema/app"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import type { Credential } from "@ren/schema/credential"
import { Device } from "@ren/schema/device"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import type { Skill } from "@ren/schema/skill"
import { Space } from "@ren/schema/space"
import { and, eq } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { HandChoices } from "../../src/hand-choices.js"
import { Hands } from "../../src/hands.js"
import { RenSettings } from "../../src/settings/ren.js"

export const appInput = (ownerSpaceId: Space.ID, slug: string, configuration: Partial<App.Declaration> = {}) =>
  Schema.decodeUnknownSync(App.CreateInput)({
    ownerSpaceId,
    slug,
    name: slug,
    description: `The ${slug} app`,
    ...configuration,
  })

export const env = (name: string, optional = false): Credential.Env => ({ kind: "env", name, optional })

export const skill = (description: string): Skill.Declaration => ({
  type: "content",
  description,
  instructions: description,
  files: {},
  requiredCredentials: [],
})

export const organization = Effect.fnUntraced(function* (id: Auth.OrganizationID = Auth.OrganizationID.create()) {
  const database = yield* Database.Service
  yield* database.db
    .insert(Database.Schema.organization)
    .values({ id, name: "Northstar", slug: id.toLowerCase(), createdAt: new Date() })
  return id
})

export const user = Effect.fnUntraced(function* (
  input: { readonly name?: string; readonly email?: string; readonly emailVerified?: boolean } = {},
) {
  const database = yield* Database.Service
  const id = Auth.UserID.create()
  const seeded = { id, name: input.name ?? "Ada", email: input.email ?? `${id.toLowerCase()}@example.com` }
  yield* database.db.insert(Database.Schema.user).values({
    ...seeded,
    emailVerified: input.emailVerified ?? true,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  return seeded
})

export const member = Effect.fnUntraced(function* (
  organizationId: Auth.OrganizationID,
  userId: Auth.UserID,
  role: string,
) {
  const database = yield* Database.Service
  const id = Auth.MemberID.create()
  yield* database.db.insert(Database.Schema.member).values({ id, organizationId, userId, role, createdAt: new Date() })
  return id
})

export const actor = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID, role: string) {
  const seeded = yield* user()
  yield* member(organizationId, seeded.id, role)
  return { userId: seeded.id, organizationId, roles: [role] }
})

export const space = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID) {
  const database = yield* Database.Service
  const id = Space.ID.create()
  yield* database.db
    .insert(Database.Schema.space)
    .values({ id, organization_id: organizationId, slug: id.toLowerCase().replace("_", "-"), name: "Team" })
  return id
})

export const join = Effect.fnUntraced(function* (spaceId: Space.ID, userId: Auth.UserID) {
  const database = yield* Database.Service
  yield* database.db
    .insert(Database.Schema.space_member)
    .values({ id: Space.MembershipID.create(), space_id: spaceId, user_id: userId })
})

// oxlint-disable-next-line ren/no-comments -- The creator joins the space: roles give nothing inside it.
export const owner = Effect.fnUntraced(function* () {
  const organizationId = yield* organization()
  const creator = yield* user()
  const memberId = yield* member(organizationId, creator.id, "owner")
  const spaceId = yield* space(organizationId)
  yield* join(spaceId, creator.id)
  return { organizationId, spaceId, createdBy: creator.id, memberId, origin: "chat" as const }
})

export const ren = Effect.fnUntraced(function* (input: { readonly instructions?: string } = {}) {
  const database = yield* Database.Service
  const settings = { permissions: [], references: [] }
  yield* database.transaction((transaction) =>
    RenSettings.apply(transaction, {
      settings: { ...settings, ...input, model: { endpointId: "stub", modelId: "stub-model" } },
      agents: [
        { name: "ren", description: "Ren", isSubagent: false, settings },
        { name: "general", description: "The general subagent", isSubagent: true, settings },
        { name: "explore", description: "The explore subagent", isSubagent: true, settings },
      ],
    }),
  )
})

export const globalAgent = Effect.fnUntraced(function* (name: string, input: { readonly isSubagent: boolean }) {
  const database = yield* Database.Service
  const id = Agent.ID.create()
  yield* database.db
    .insert(Database.Schema.agent)
    .values({ id, name, description: `The ${name} agent`, is_subagent: input.isSubagent })
  return id
})

export const agent = Effect.fnUntraced(function* (
  owner: { readonly organizationId: Auth.OrganizationID; readonly spaceId: Space.ID },
  name: string,
  input: { readonly isSubagent: boolean },
) {
  const database = yield* Database.Service
  const id = Agent.ID.create()
  yield* database.db.insert(Database.Schema.agent).values({
    id,
    organization_id: owner.organizationId,
    owner_space_id: owner.spaceId,
    name,
    is_subagent: input.isSubagent,
  })
  return id
})

type MachineValues = Partial<typeof Database.Schema.machine.$inferInsert>

export const updateMachine = Effect.fnUntraced(function* (brainId: Brain.ID, values: MachineValues) {
  const database = yield* Database.Service
  yield* database.db
    .update(Database.Schema.machine)
    .set(values)
    .where(eq(Database.Schema.machine.id, Machine.ofBrain(brainId)))
})

export const brain = Effect.fnUntraced(function* (
  owner: {
    readonly organizationId: Auth.OrganizationID
    readonly spaceId: Space.ID
    readonly brainId: Brain.ID
    readonly scope: Brain.Scope
  },
  machine: MachineValues = {},
) {
  const database = yield* Database.Service
  const machineId = Machine.ofBrain(owner.brainId)
  const of = { organization_id: owner.organizationId, space_id: owner.spaceId }
  const made = yield* database.db
    .insert(Database.Schema.brain)
    .values({ id: owner.brainId, scope: owner.scope, ...of })
    .onConflictDoNothing()
    .returning({ id: Database.Schema.brain.id })
  if (made.length === 0) return
  yield* database.db
    .insert(Database.Schema.machine)
    .values({ id: machineId, kind: "brain", ...of })
    .onConflictDoNothing()
  yield* database.db
    .update(Database.Schema.brain)
    .set({ machine_id: machineId })
    .where(eq(Database.Schema.brain.id, owner.brainId))
  if (Object.keys(machine).length > 0) yield* updateMachine(owner.brainId, machine)
})

export const session = Effect.fnUntraced(function* (
  owner: {
    readonly organizationId: Auth.OrganizationID
    readonly spaceId: Space.ID
    readonly createdBy: Auth.UserID
    readonly brainId?: Brain.ID
  },
  start: Partial<Session.StartInput> = {},
) {
  const database = yield* Database.Service
  const id = start.sessionId ?? Session.ID.create()
  const brainId = owner.brainId ?? Brain.ofSession(id)
  const isMember = yield* database.db
    .select({ id: Database.Schema.member.id })
    .from(Database.Schema.member)
    .where(
      and(
        eq(Database.Schema.member.organizationId, owner.organizationId),
        eq(Database.Schema.member.userId, owner.createdBy),
      ),
    )
  if (isMember.length === 0) yield* member(owner.organizationId, owner.createdBy, "owner")
  // oxlint-disable-next-line ren/no-comments -- One transaction, as in Ren: the cleanup of a stack that starts now would take a brain without a chat for an unused one.
  yield* database.db.transaction(() =>
    Effect.gen(function* () {
      yield* brain({ ...owner, brainId, scope: owner.brainId ? "space" : "session" })
      yield* database.db.insert(Database.Schema.agent_session).values({
        id,
        brain_id: brainId,
        organization_id: owner.organizationId,
        space_id: owner.spaceId,
        created_by: owner.createdBy,
        root_id: id,
        harness: "opencode",
        start_input: Schema.encodeSync(Session.StartInput)({
          sessionId: id,
          harness: "opencode",
          interactive: true,
          ...start,
        }),
        started_at: null,
      })
    }),
  )
  return id
})

export const subject = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID, spaceId: Space.ID) {
  const creator = yield* user()
  const sessionId = yield* session({ organizationId, spaceId, createdBy: creator.id })
  return { sessionId, organizationId, spaceId, brainId: Brain.ofSession(sessionId), generation: 1 }
})

export const invitation = Effect.fnUntraced(function* (input: {
  readonly organizationId: Auth.OrganizationID
  readonly inviterId: Auth.UserID
  readonly email?: string
  readonly status?: string
  readonly expiresAt?: Date
}) {
  const database = yield* Database.Service
  const id = Auth.InvitationID.create()
  yield* database.db.insert(Database.Schema.invitation).values({
    id,
    organizationId: input.organizationId,
    inviterId: input.inviterId,
    email: input.email ?? "invitee@example.com",
    role: "member",
    status: input.status ?? "pending",
    expiresAt: input.expiresAt ?? new Date(Date.now() + 60_000),
    createdAt: new Date(),
  })
  return id
})

export const team = Effect.fnUntraced(function* (organizationId: Auth.OrganizationID) {
  const database = yield* Database.Service
  const existing = yield* database.db
    .select({ id: Database.Schema.space.id })
    .from(Database.Schema.space)
    .where(and(eq(Database.Schema.space.organization_id, organizationId), eq(Database.Schema.space.name, "Team")))
  const found = existing.at(0)
  if (found) return found.id
  const id = Space.ID.create()
  yield* database.db
    .insert(Database.Schema.space)
    .values({ id, organization_id: organizationId, slug: id.toLowerCase().replace("_", "-"), name: "Team" })
  return id
})

// oxlint-disable-next-line ren/no-comments -- The version of a seeded template that a brain applies: no image, the seeded config.
export const version = (environmentTemplateId: MachineTemplate.ID): Machine.OldVersion => ({
  environmentTemplateId,
  image: null,
  config: { label: "seeded" },
  system: null,
})

// oxlint-disable-next-line ren/no-comments -- Gives the chat a hand on a machine of the template, at the seeded version unless the test names another.
// oxlint-disable-next-line ren/no-comments -- Null: Ren's standard machine.
export const bind = Effect.fnUntraced(function* (
  chat: { readonly sessionId: Session.ID },
  machineTemplateId: MachineTemplate.ID | null,
  target?: Machine.Version,
) {
  const database = yield* Database.Service
  yield* database.transaction((transaction) =>
    machineTemplateId
      ? HandChoices.give(
          transaction,
          [chat.sessionId],
          { placement: "remote", machineTemplateId },
          { version: target ?? Machine.versionOf(version(machineTemplateId)) },
        )
      : HandChoices.give(transaction, [chat.sessionId], { placement: "standard" }),
  )
})

export const noOwnHand = Effect.fail(
  new Hands.NotFound({ reason: "noHand", message: "The brain has no machine of its own" }),
)

const devices = Database.Schema.device

// oxlint-disable-next-line ren/no-comments -- A device of the person that the named spaces can use.
export const device = Effect.fnUntraced(function* (
  owner: { readonly organizationId: Auth.OrganizationID; readonly userId: Auth.UserID },
  options: { readonly name: string; readonly spaceIds: ReadonlyArray<Space.ID>; readonly offlineSince?: Date },
) {
  const database = yield* Database.Service
  const machineId = Machine.ID.create()
  const id = Device.ID.create()
  yield* database.db.insert(Database.Schema.machine).values({
    id: machineId,
    kind: "hand",
    provider: "device",
    organization_id: owner.organizationId,
    phase: options.offlineSince ? "offline" : "ready",
    offline_since: options.offlineSince ?? null,
  })
  yield* database.db.insert(devices).values({
    id,
    organization_id: owner.organizationId,
    owner_user_id: owner.userId,
    machine_id: machineId,
    name: options.name,
    os: "macos",
    arch: "arm64",
    root: "/Users/ada/.ren/chats",
    // oxlint-disable-next-line ren/no-comments -- Less than each id that Ren makes. A device that is offline since a time was online before it.
    connection_id: options.offlineSince ? "0" : null,
  })
  if (options.spaceIds.length > 0)
    yield* database.db
      .insert(Database.Schema.device_space)
      .values(options.spaceIds.map((spaceId) => ({ device_id: id, space_id: spaceId })))
  return id
})

// oxlint-disable-next-line ren/no-comments -- A machine of the template for the chats of a space.
export const hand = Effect.fnUntraced(function* (
  spaceId: Space.ID,
  templateId: MachineTemplate.ID,
  values: Pick<MachineValues, "old_id" | "binding" | "url" | "phase" | "generation" | "keep_alive_until"> = {},
) {
  const database = yield* Database.Service
  const id = values.old_id ? Machine.ofHand(values.old_id) : Machine.ID.create()
  const template = (yield* database.db
    .select()
    .from(Database.Schema.machine_template)
    .where(eq(Database.Schema.machine_template.id, templateId))).at(0)
  if (!template) return yield* Effect.die(new Error(`Machine template ${templateId} does not exist`))
  yield* database.db.insert(Database.Schema.machine).values({
    id,
    kind: "hand",
    provider: template.provider,
    organization_id: template.organization_id,
    space_id: spaceId,
    template_id: templateId,
    target: Machine.versionOf(version(templateId)),
    ...values,
  })
  return id
})

// oxlint-disable-next-line ren/no-comments -- A person's own computer, online, that lets the spaces use it. An executor on this machine stands in for it at `url`.
export const laptop = Effect.fnUntraced(function* (
  owner: { readonly organizationId: Auth.OrganizationID; readonly createdBy: Auth.UserID },
  input: {
    readonly url: string
    readonly root: string
    readonly spaceIds: ReadonlyArray<Space.ID>
    readonly machineId?: Machine.ID
  },
) {
  const database = yield* Database.Service
  const machineId = input.machineId ?? Machine.ID.create()
  const id = Device.ID.create()
  yield* database.db.insert(Database.Schema.machine).values({
    id: machineId,
    kind: "hand",
    provider: "device",
    organization_id: owner.organizationId,
    phase: "ready",
    url: input.url,
  })
  yield* database.db.insert(Database.Schema.device).values({
    id,
    organization_id: owner.organizationId,
    owner_user_id: owner.createdBy,
    machine_id: machineId,
    name: "Ada’s MacBook",
    os: "macos",
    arch: "arm64",
    root: input.root,
    abilities: [Machine.Ability.shell, Machine.Ability.files],
  })
  if (input.spaceIds.length > 0)
    yield* database.db
      .insert(Database.Schema.device_space)
      .values(input.spaceIds.map((spaceId) => ({ device_id: id, space_id: spaceId })))
  return { id, machineId }
})

export const onDevice = Effect.fnUntraced(function* (sessionId: Session.ID, machineId: Machine.ID) {
  const database = yield* Database.Service
  const found = (yield* database.db
    .select({ id: devices.id })
    .from(devices)
    .where(eq(devices.machine_id, machineId))).at(0)
  if (!found) return yield* Effect.die(new Error(`Machine ${machineId} is no device`))
  yield* database.transaction((transaction) =>
    transaction
      .delete(Database.Schema.session_hand)
      .where(eq(Database.Schema.session_hand.session_id, sessionId))
      .pipe(Effect.andThen(HandChoices.give(transaction, [sessionId], { placement: "device", deviceId: found.id }))),
  )
})

export const machineTemplate = Effect.fnUntraced(function* (
  organizationId: Auth.OrganizationID,
  options: {
    readonly id?: MachineTemplate.ID
    readonly provider?: string
    readonly sessionsPerEnvironment?: number
  } = {},
) {
  const database = yield* Database.Service
  const id = options.id ?? MachineTemplate.ID.create()
  yield* database.db.insert(Database.Schema.machine_template).values({
    id,
    organization_id: organizationId,
    name: "Sandbox",
    provider: MachineProvider.ID.make(options.provider ?? "test"),
    config: { label: "seeded" },
    sessions_per_machine: options.sessionsPerEnvironment ?? 8,
  })
  return id
})
