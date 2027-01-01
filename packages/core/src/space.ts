export * as Space from "./space.js"

import { Database } from "@ren/db/database"
import { Agent } from "@ren/schema/agent"
import { Factory } from "@ren/schema/factory"
import { FactoryCheck } from "@ren/schema/factory-check"
import { MachineProvider } from "@ren/schema/machine-provider"
import { Space } from "@ren/schema/space"
import { SpaceChanges } from "@ren/schema/space-changes"
import { SpaceMember } from "@ren/schema/space-member"
import type { SessionHand } from "@ren/schema/session-hand"
import { and, asc, count, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { Context, DateTime, Effect, Equal, Layer, Option, Schema, Struct } from "effect"
import { Access } from "./access.js"
import { CredentialOffboarding } from "./credential/offboarding.js"
import { DeviceRemoval } from "./device/removal.js"
import { EgressControl } from "./egress-control.js"
import { HandChoices } from "./hand-choices.js"
import { AppQueries } from "./app/queries.js"
import { BrainPlace } from "./brain-place.js"
import { Machines } from "./machines.js"
import { Actor } from "./actor.js"
import { AgentQueries } from "./agent/queries.js"
import { Onboarding } from "./onboarding.js"
import { Primitive } from "./primitive.js"
import { SpacePolicy } from "./space/policy.js"
import { SpaceQueries } from "./space/queries.js"
import { StandardHand } from "./standard-hand.js"
import { TaskFactory } from "./task/factory.js"

export interface Interface extends Primitive.Interface<typeof Space.definition> {
  readonly changeBrain: (
    actor: Actor.Info,
    id: Space.ID,
    input: SpaceChanges.ChangeBrainInput,
  ) => Effect.Effect<Space.Info, Primitive.NotFound | Primitive.Forbidden | Primitive.Conflict | Primitive.Invalid>
  readonly changeSlug: (
    actor: Actor.Info,
    id: Space.ID,
    slug: string,
  ) => Effect.Effect<Space.Info, Primitive.NotFound | Primitive.Forbidden | Primitive.Conflict>
  readonly previewBrain: (
    actor: Actor.Info,
    id: Space.ID,
  ) => Effect.Effect<SpaceChanges.BrainChangePreview, Primitive.NotFound | Primitive.Forbidden>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Space") {}

const notFound = new Primitive.NotFound({ message: "Space not found." })

const memberCount = sql<number>`(
  select count(*)::int from ${Database.Schema.space_member}
  where ${Database.Schema.space_member.space_id} = ${Database.Schema.space.id}
    and ${Database.Schema.space_member.archived_at} is null
)`

const firstSpace = alias(Database.Schema.space, "first_space")

const isFirstOrganizationSpace = sql<boolean>`${Database.Schema.space.id} = (
  select ${firstSpace.id} from ${Database.Schema.space} as ${firstSpace}
  where ${firstSpace.organization_id} = ${Database.Schema.space.organization_id}
  order by ${firstSpace.created_at}, ${firstSpace.id}
  limit 1
)`

// oxlint-disable-next-line ren/no-comments -- A brain with a machine that applied an older brain setting, or that runs another image than its template's last build.
const isComputePending = sql<boolean>`exists (
  select 1 from ${Database.Schema.brain}
  join ${Database.Schema.machine} on ${Database.Schema.machine.id} = ${Database.Schema.brain.machine_id}
  left join ${Database.Schema.machine_template} on ${Database.Schema.machine_template.id} = ${Database.Schema.space.brain_template_id}
  where ${Database.Schema.brain.space_id} = ${Database.Schema.space.id}
    and ${Database.Schema.machine.binding} is not null
    and (${Database.Schema.brain.compute_revision} < ${Database.Schema.space.compute_revision}
      or (${Database.Schema.machine_template.image} is not null and ${Database.Schema.machine.image} is distinct from ${Database.Schema.machine_template.image}))
)`

// oxlint-disable-next-line ren/no-comments -- A brain that a platform starts itself has no binding. Only its stop waits longer than a minute: until the brain saved its chats.
const waitsForSave = sql<boolean>`exists (
  select 1 from ${Database.Schema.machine}
  where ${Database.Schema.machine.space_id} = ${Database.Schema.space.id}
    and ${Database.Schema.machine.kind} = 'brain'
    and ${Database.Schema.machine.binding} is null
    and ${Database.Schema.machine.stopping} is not null
    and ${Database.Schema.machine.stopping_since} < (now() at time zone 'utc') - interval '1 minute'
)`

const select = (transaction: Database.Transaction, actor: Actor.Info) =>
  transaction
    .select({
      space: Database.Schema.space,
      membershipId: SpaceQueries.membership.id,
      isFirstOrganizationSpace,
      memberCount,
      joinRequestId: sql<Space.JoinRequestID | null>`(
        select ${Database.Schema.space_join_request.id} from ${Database.Schema.space_join_request}
        where ${Database.Schema.space_join_request.space_id} = ${Database.Schema.space.id}
          and ${Database.Schema.space_join_request.user_id} = ${actor.userId}
          and ${Database.Schema.space_join_request.status} = 'pending'
      )`,
      isComputePending,
      waitsForSave,
      isDefaultDeviceGone: SpaceQueries.isDefaultDeviceGone,
      usable: AgentQueries.factoryOrder,
    })
    .from(Database.Schema.space)
    .leftJoin(SpaceQueries.membership, SpaceQueries.membershipOf(actor))

type Row = Effect.Success<ReturnType<typeof select>>[number]

const actions = {
  ...SpacePolicy.actions,
  addMember: Primitive.action(SpaceMember.definition, "create"),
  removeMember: Primitive.action(SpaceMember.definition, "archive"),
  requestJoin: SpacePolicy.joinRequestActions.create,
}

// oxlint-disable-next-line ren/no-comments -- The brain's provider must be one this deployment registers, and its template one of that provider. Returns the provider.
const checkBrain = Effect.fnUntraced(function* (
  registry: Machines.Registry["Service"],
  transaction: Database.Transaction,
  actor: Actor.Info,
  brain: SpaceQueries.BrainMachine,
) {
  const provider = Machines.brain(registry, brain.provider)
  if (brain.provider && Option.isNone(provider))
    return yield* new Primitive.Invalid({
      message: `This deployment has no brain provider ${brain.provider}`,
      field: "brain",
    })
  if (!brain.machineTemplateId) return provider
  const templateProvider = yield* HandChoices.checkTemplate(
    transaction,
    actor.organizationId,
    brain.machineTemplateId,
    "brain",
  )
  if (templateProvider !== brain.provider)
    return yield* new Primitive.Invalid({
      message: `The brain needs a template of its provider ${brain.provider ?? "(none)"}, not of ${templateProvider}`,
      field: "brain",
    })
  return provider
})

// oxlint-disable-next-line ren/no-comments -- A space runs only machines that can run. Its default device must allow it, but can be offline now.
const checkMachines = Effect.fnUntraced(function* (
  registry: Machines.Registry["Service"],
  transaction: Database.Transaction,
  actor: Actor.Info,
  spaceId: Space.ID,
  machines: {
    readonly brain: SpaceQueries.BrainMachine
    readonly hand: SessionHand.Choice
    readonly isHandPicked: boolean
  },
) {
  yield* checkBrain(registry, transaction, actor, machines.brain)
  const hand = machines.hand
  if (machines.isHandPicked || hand.placement !== "standard")
    yield* HandChoices.checkPlacement(registry, machines.brain.provider, hand.placement)
  if (hand.placement === "remote")
    yield* HandChoices.checkTemplate(transaction, actor.organizationId, hand.machineTemplateId, "hand")
  if (hand.placement === "device" && Option.isNone(yield* HandChoices.deviceIn(transaction, spaceId, hand.deviceId)))
    return yield* new Primitive.Invalid({
      message: "The owner of the device did not allow this space to use it.",
      field: "hand",
    })
})

const hasChats = (transaction: Database.Transaction, id: Space.ID) =>
  transaction
    .select({ id: Database.Schema.agent_session.id })
    .from(Database.Schema.agent_session)
    .where(eq(Database.Schema.agent_session.space_id, id))
    .limit(1)
    .pipe(Effect.map((rows) => rows.length > 0))

// oxlint-disable-next-line ren/no-comments -- A save of the settings never moves chats to another provider: only changeBrain stops the old brains first.
const checkSameProvider = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  space: typeof Database.Schema.space.$inferSelect,
  wanted: SpaceQueries.BrainMachine,
  current: SpaceQueries.BrainMachine,
) {
  if (space.brain_change_state)
    return yield* new Primitive.Conflict({
      message: "The brain of this space is changing. Save again when that has finished.",
    })
  if (wanted.provider !== current.provider && (yield* hasChats(transaction, space.id)))
    return yield* new Primitive.Invalid({
      message: "This space already has chats. Change where its brain runs with space-brain.change, which moves them.",
      field: "brain",
    })
})

const brainChangeOf = (space: typeof Database.Schema.space.$inferSelect): Space.BrainChange | null => {
  const to = space.brain_change_input?.brain.provider
  if (!space.brain_change_state || !space.brain_change_step || !space.brain_change_started_at || !to) return null
  return {
    to: MachineProvider.ID.make(to),
    step: space.brain_change_step,
    startedAt: DateTime.fromDateUnsafe(space.brain_change_started_at),
  }
}

// oxlint-disable-next-line ren/no-comments -- What a changed space gives in place of the brain's machine, if it has to: to its archived chats too, because a person can open them again. This is what the space and its chats stored, not how it reads now: chats without tools lose none.
const placementForOwnHand = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  space: typeof Database.Schema.space.$inferSelect,
  input: SpaceChanges.ChangeBrainInput,
) {
  if (input.ownHandTo) return input.ownHandTo.placement
  if (!input.hand && space.hand_placement === "colocated") return "colocated"
  const onOwnHand = yield* transaction
    .select({ id: Database.Schema.agent_session.id })
    .from(Database.Schema.agent_session)
    .innerJoin(Database.Schema.brain, eq(Database.Schema.brain.id, Database.Schema.agent_session.brain_id))
    .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, Database.Schema.agent_session.space_id))
    .leftJoin(Database.Schema.session_hand, SpaceQueries.handOfChat)
    .where(and(SpaceQueries.isChatOf([space.id]), sql`${SpaceQueries.placementOf} = 'colocated'`))
    .limit(1)
  return onOwnHand.length > 0 ? "colocated" : undefined
})

// oxlint-disable-next-line ren/no-comments -- The default of a changed space, and the hand that it gives the chats of its brains' machines. A brain that needs a hand gives them Ren's standard machine when nobody picks another one.
const checkChange = Effect.fnUntraced(function* (
  registry: Machines.Registry["Service"],
  transaction: Database.Transaction,
  actor: Actor.Info,
  input: SpaceChanges.ChangeBrainInput,
  space: typeof Database.Schema.space.$inferSelect,
) {
  if (!input.brain.provider)
    return yield* new Primitive.Invalid({ message: "Pick where the brain runs.", field: "brain" })
  const brain = SpaceQueries.brainMachineOf(input.brain)
  if (input.hand)
    yield* checkMachines(registry, transaction, actor, space.id, {
      brain,
      hand: Space.choiceOf(input.hand),
      isHandPicked: true,
    })
  else yield* checkBrain(registry, transaction, actor, brain)
  const kind = StandardHand.brainKindOf(registry, input.brain.provider)
  const wanted = input.ownHandTo
  if (
    wanted &&
    (wanted.placement === "device" ||
      Option.exists(kind, (found) => !MachineProvider.handChoices(found).includes(wanted.placement)))
  )
    return yield* new Primitive.Invalid({
      message: "Pick Ren’s standard machine or a machine of a template for the chats that use the brain’s machine.",
      field: "ownHandTo",
    })
  const needsOne = yield* placementForOwnHand(transaction, space, input)
  if (needsOne && StandardHand.placementFor(kind, needsOne) === "standard" && !StandardHand.isAvailable(registry))
    return yield* new Primitive.Invalid({ message: StandardHand.missing, field: "ownHandTo" })
  if (wanted?.placement === "remote")
    yield* HandChoices.checkTemplate(transaction, actor.organizationId, wanted.machineTemplateId, "ownHandTo")
})

const checkChats = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  id: Space.ID,
  input: SpaceChanges.ChangeBrainInput,
  options: { readonly isNamed: boolean },
) {
  const losing = yield* SpaceQueries.chatsThatLoseFiles(transaction, id, input)
  if (losing.length > 0) return yield* new Primitive.Conflict({ message: SpaceQueries.fileLoss(losing) })
  const moving = yield* SpaceQueries.movingChats(transaction, id)
  if (moving.length > 0) return yield* new Primitive.Conflict({ message: SpaceQueries.stillMoving(moving, options) })
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const registry = yield* Machines.Registry
    const deploymentProvider = Option.getOrNull(Option.map(registry.defaultBrain, (provider) => provider.id))
    const database = yield* Database.Service
    const access = yield* Access.Service
    const control = yield* EgressControl.Service
    const onboarding = yield* Onboarding.Service

    const visibleTo = (actor: Actor.Info) =>
      and(
        eq(Database.Schema.space.organization_id, actor.organizationId),
        isNull(Database.Schema.space.archived_at),
        Access.where(access.plan(actor, actions.get), SpaceQueries.where),
      )

    const resourceOf = (actor: Actor.Info, row: Pick<Row, "membershipId" | "space" | "isFirstOrganizationSpace">) =>
      SpacePolicy.resource({
        membershipId: row.membershipId,
        kind: row.space.kind,
        isOwner: row.space.owner_user_id === actor.userId,
        isFirst: row.isFirstOrganizationSpace,
      })

    const defaultHandOf = (row: Row) =>
      SpaceQueries.defaultHand(
        { ...row.space, isDefaultDeviceGone: row.isDefaultDeviceGone },
        StandardHand.brainKindOf(registry, row.space.brain_provider),
      )

    // oxlint-disable-next-line ren/no-comments -- private-spaces rule 7: no `read`, list entry only. A shared space shows its description to every member of the organization; its factory needs `read`.
    const toInfo =
      (actor: Actor.Info) =>
      (row: Row): Space.Info => {
        const resource = resourceOf(actor, row)
        const isAllowed = (action: string) => access.isAllowed({ actor, action, resource })
        const canRead = isAllowed(actions.read)
        const brain = SpaceQueries.brainMachine(row.space, deploymentProvider)
        const hand = defaultHandOf(row)
        return {
          id: row.space.id,
          organizationId: row.space.organization_id,
          kind: row.space.kind,
          ownerUserId: row.space.owner_user_id,
          slug: row.space.slug,
          name: row.space.name,
          description: canRead || row.space.kind === "shared" ? row.space.description : null,
          icon: row.space.icon,
          brainScope: row.space.brain_scope,
          brain: { ...brain, environmentTemplateId: brain.machineTemplateId },
          hand: SpaceQueries.oldHand(hand),
          defaultHand: hand,
          isDefaultDeviceGone: row.isDefaultDeviceGone,
          ...(hand.placement === "standard" &&
            !StandardHand.isAvailable(registry) && { handProblem: StandardHand.missing }),
          compute: {
            isPending: row.isComputePending,
            shutdown: row.space.shutdown_state,
            lastShutdown: row.space.shutdown_report && {
              finishedAt: DateTime.makeUnsafe(row.space.shutdown_report.finishedAt),
              problems: row.space.shutdown_report.problems,
            },
            brainChange: brainChangeOf(row.space),
            lastBrainChange: row.space.brain_change_report && {
              ...Struct.omit(row.space.brain_change_report, ["stoppedAt"]),
              finishedAt: DateTime.makeUnsafe(row.space.brain_change_report.finishedAt),
            },
            waitsForSave: row.waitsForSave,
          },
          memberCount: row.memberCount,
          membershipId: row.membershipId,
          factory: canRead ? TaskFactory.keep(row.space.factory, row.usable) : Factory.empty,
          canUpdate: isAllowed(actions.update),
          canJoin: isAllowed(actions.join),
          canRequestJoin: !row.joinRequestId && isAllowed(actions.requestJoin),
          joinRequestId: row.joinRequestId,
          canAddMember: isAllowed(actions.addMember),
          canRemoveMember: isAllowed(actions.removeMember),
          canArchive: isAllowed(actions.archive),
          createdAt: DateTime.fromDateUnsafe(row.space.created_at),
          updatedAt: DateTime.fromDateUnsafe(row.space.updated_at),
          archivedAt: row.space.archived_at && DateTime.fromDateUnsafe(row.space.archived_at),
        }
      }

    const find = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      actor: Actor.Info,
      where: SQL | undefined,
    ) {
      const info = (yield* select(transaction, actor).where(where)).map(toInfo(actor)).at(0)
      if (!info) return yield* notFound
      return info
    })

    const findVisible = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      actor: Actor.Info,
      id: Space.ID,
    ) {
      const rows = yield* select(transaction, actor)
        .where(and(eq(Database.Schema.space.id, id), eq(Database.Schema.space.organization_id, actor.organizationId)))
        .for("update", { of: Database.Schema.space })
      const row = rows.at(0)
      if (!row) return
      const resource = resourceOf(actor, row)
      if (!access.isAllowed({ actor, action: actions.get, resource })) return
      return { row, resource }
    })

    // oxlint-disable-next-line ren/no-comments -- Each brain applies a changed brain setting at its next start or wake, and shows it as pending until then. A new default hand waits for nothing: only new chats read it.
    const changedMachines = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      actor: Actor.Info,
      row: Row,
      input: Pick<Space.UpdateInput, "brain" | "hand">,
    ) {
      if (!input.brain && !input.hand) return {}
      const current = SpaceQueries.brainMachine(row.space, deploymentProvider)
      const brain = input.brain ? SpaceQueries.brainMachineOf(input.brain) : current
      const hand = input.hand && Space.choiceOf(input.hand)
      yield* checkMachines(registry, transaction, actor, row.space.id, {
        brain,
        hand: hand ?? defaultHandOf(row),
        isHandPicked: Boolean(hand),
      })
      const provider = input.brain ? brain.provider : row.space.brain_provider
      return {
        ...(input.brain && SpaceQueries.brainColumns(brain)),
        ...(hand && SpaceQueries.handColumns(StandardHand.storedFor(registry, provider, hand))),
        ...(!Equal.equals(brain, current) && {
          compute_revision: sql`${Database.Schema.space.compute_revision} + 1`,
        }),
      }
    })

    return Service.of({
      list: Effect.fn("Space.list")(function* (actor: Actor.Info, input: Space.ListInput) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            if (!access.isAllowed({ actor, action: actions.list, resource: Access.organization })) {
              return { items: [], page: input.page, pageSize: input.pageSize, total: 0 }
            }
            const where = and(
              visibleTo(actor),
              input.joined ? isNotNull(SpaceQueries.membership.id) : undefined,
              input.kind ? eq(Database.Schema.space.kind, input.kind) : undefined,
            )
            const rows = yield* select(transaction, actor)
              .where(where)
              .orderBy(asc(Database.Schema.space.created_at), asc(Database.Schema.space.id))
              .limit(input.pageSize)
              .offset((input.page - 1) * input.pageSize)
            const totals = yield* transaction
              .select({ total: count() })
              .from(Database.Schema.space)
              .leftJoin(SpaceQueries.membership, SpaceQueries.membershipOf(actor))
              .where(where)
            return {
              items: rows.map(toInfo(actor)),
              page: input.page,
              pageSize: input.pageSize,
              total: totals.at(0)?.total ?? 0,
            }
          }),
        )
      }),
      get: Effect.fn("Space.get")(function* (actor: Actor.Info, idOrSlug: string) {
        const where = Schema.is(Space.ID)(idOrSlug)
          ? eq(Database.Schema.space.id, idOrSlug)
          : eq(Database.Schema.space.slug, idOrSlug)
        return yield* database.transaction((transaction) => find(transaction, actor, and(visibleTo(actor), where)))
      }),
      create: Effect.fn("Space.create")(function* (actor: Actor.Info, input: Space.CreateInput) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            if (!access.isAllowed({ actor, action: actions.create, resource: Access.organization })) {
              return yield* new Primitive.Forbidden({ message: "Join the organization to create spaces." })
            }
            const id = Space.ID.create()
            yield* transaction.insert(Database.Schema.space).values({
              id,
              organization_id: actor.organizationId,
              slug: yield* Primitive.slugFor(
                input,
                "space",
                yield* SpaceQueries.slugs(transaction, actor.organizationId),
              ),
              name: input.name,
              description: input.description ?? null,
            })
            yield* transaction
              .insert(Database.Schema.space_member)
              .values({ id: Space.MembershipID.create(), space_id: id, user_id: actor.userId })
            return yield* find(transaction, actor, eq(Database.Schema.space.id, id))
          }),
        )
      }),
      update: Effect.fn("Space.update")(function* (actor: Actor.Info, id: Space.ID, input: Space.UpdateInput) {
        const saved = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const visible = yield* findVisible(transaction, actor, id)
            if (!visible || visible.row.space.archived_at) return yield* notFound
            if (!access.isAllowed({ actor, action: actions.update, resource: visible.resource })) {
              return yield* new Primitive.Forbidden({ message: "You cannot edit this space." })
            }
            if (input.brain)
              yield* checkSameProvider(
                transaction,
                visible.row.space,
                SpaceQueries.brainMachineOf(input.brain),
                SpaceQueries.brainMachine(visible.row.space, deploymentProvider),
              )
            const machines = yield* changedMachines(transaction, actor, visible.row, input)
            if (input.factory) {
              const problem = FactoryCheck.problems(input.factory).at(0)
              if (problem) return yield* new Primitive.Invalid({ message: problem, field: "factory" })
              const ids = input.factory.agents.map((entry) => entry.agentId)
              const usable = yield* transaction
                .select({ id: Database.Schema.agent.id })
                .from(Database.Schema.agent)
                .where(
                  and(
                    inArray(Database.Schema.agent.id, ids.filter(Schema.is(Agent.ID))),
                    AgentQueries.isUsableIn(id, actor.organizationId),
                  ),
                )
              if (usable.length !== ids.length)
                return yield* new Primitive.Invalid({
                  message: "Each agent in the factory must be usable in this space.",
                  field: "factory",
                })
            }
            const updated = yield* transaction
              .update(Database.Schema.space)
              .set({
                name: input.name,
                description: input.description,
                icon: input.icon,
                brain_scope: input.brainScope,
                ...machines,
                factory: input.factory,
                updated_at: sql`now()`,
              })
              .where(eq(Database.Schema.space.id, id))
              .returning()
            if (updated.length === 0) return yield* notFound
            return yield* find(transaction, actor, eq(Database.Schema.space.id, id))
          }),
        )
        if ((input.factory?.agents.length ?? 0) >= 2)
          yield* onboarding.record(
            actor.organizationId,
            Onboarding.steps.organization.factoryCreated,
            Onboarding.actorOf(actor),
          )
        return saved
      }),
      changeSlug: Effect.fn("Space.changeSlug")(function* (actor: Actor.Info, id: Space.ID, slug: string) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const taken = yield* SpaceQueries.slugs(transaction, actor.organizationId)
            const visible = yield* findVisible(transaction, actor, id)
            if (!visible || visible.row.space.archived_at) return yield* notFound
            if (!access.isAllowed({ actor, action: actions.update, resource: visible.resource }))
              return yield* new Primitive.Forbidden({ message: "You cannot edit this space." })
            if (visible.row.space.slug !== slug) {
              if (taken.has(slug))
                return yield* new Primitive.Conflict({ message: `The slug “${slug}” is already taken.` })
              yield* transaction
                .update(Database.Schema.space)
                .set({ slug, updated_at: sql`now()` })
                .where(eq(Database.Schema.space.id, id))
            }
            return yield* find(transaction, actor, eq(Database.Schema.space.id, id))
          }),
        )
      }),
      previewBrain: Effect.fn("Space.previewBrain")(function* (actor: Actor.Info, id: Space.ID) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const visible = yield* findVisible(transaction, actor, id)
            if (!visible || visible.row.space.archived_at) return yield* notFound
            if (!access.isAllowed({ actor, action: actions.update, resource: visible.resource }))
              return yield* new Primitive.Forbidden({ message: "You cannot edit this space." })
            const previews = yield* SpaceQueries.brainChangePreviews(transaction, [id])
            return previews.get(id) ?? (yield* notFound)
          }),
        )
      }),
      // oxlint-disable-next-line ren/no-comments -- Marks the space for a change of its brain under the next epoch; the API then starts its run (SpaceBrain.start). A request during a change replaces it: the last one wins.
      changeBrain: Effect.fn("Space.changeBrain")(function* (
        actor: Actor.Info,
        id: Space.ID,
        input: SpaceChanges.ChangeBrainInput,
      ) {
        const encoded = yield* Schema.encodeEffect(SpaceChanges.ChangeBrainInput)(input).pipe(Effect.orDie)
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const visible = yield* findVisible(transaction, actor, id)
            if (!visible || visible.row.space.archived_at) return yield* notFound
            if (!access.isAllowed({ actor, action: actions.update, resource: visible.resource }))
              return yield* new Primitive.Forbidden({ message: "You cannot edit this space." })
            const space = visible.row.space
            if (space.shutdown_state)
              return yield* new Primitive.Conflict({
                message: "This space is shutting down. Change its brain when that has finished.",
              })
            const current = SpaceQueries.brainMachine(space, deploymentProvider)
            const brain = SpaceQueries.brainMachineOf(input.brain)
            const isNewMachine = current.machineTemplateId !== brain.machineTemplateId
            yield* checkChange(registry, transaction, actor, input, space)
            // oxlint-disable-next-line ren/no-comments -- A brain can name a platform that its space does not. A change to the provider that the space has already brings it back.
            const platforms = BrainPlace.onDemandIds(registry).filter((provider) => provider !== brain.provider)
            const elsewhere = yield* transaction.$count(
              Database.Schema.machine,
              and(
                eq(Database.Schema.machine.space_id, id),
                eq(Database.Schema.machine.kind, "brain"),
                isNull(Database.Schema.machine.binding),
                inArray(Database.Schema.machine.provider, platforms),
              ),
            )
            if (space.brain_change_state || current.provider !== brain.provider || elsewhere > 0) {
              yield* checkChats(transaction, id, input, { isNamed: Boolean(visible.row.membershipId) })
              yield* transaction
                .update(Database.Schema.space)
                .set({
                  brain_change_state: "running",
                  brain_change_epoch: sql`${Database.Schema.space.brain_change_epoch} + 1`,
                  // oxlint-disable-next-line ren/no-comments -- The change that this one replaces can have stopped some brains already.
                  brain_change_step: ["stop", "switch"].includes(space.brain_change_step ?? "") ? "stop" : "files",
                  brain_change_input: encoded,
                  brain_change_started_at: sql`now()`,
                  updated_at: sql`now()`,
                })
                .where(eq(Database.Schema.space.id, id))
            } else if (isNewMachine || input.brainScope)
              yield* transaction
                .update(Database.Schema.space)
                .set({
                  ...SpaceQueries.brainColumns(brain),
                  brain_scope: input.brainScope,
                  compute_revision: sql`${Database.Schema.space.compute_revision} + ${Number(isNewMachine)}`,
                  updated_at: sql`now()`,
                })
                .where(eq(Database.Schema.space.id, id))
            return yield* find(transaction, actor, eq(Database.Schema.space.id, id))
          }),
        )
      }),
      // oxlint-disable-next-line ren/no-comments -- Marks the space for a shutdown under the next epoch; the API then starts its run (SpaceShutdown.start). Anyone who can edit the space can shut it down. A second request while one runs changes nothing.
      shutdown: Effect.fn("Space.shutdown")(function* (actor: Actor.Info, id: Space.ID) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const visible = yield* findVisible(transaction, actor, id)
            if (!visible || visible.row.space.archived_at) return yield* notFound
            if (!access.isAllowed({ actor, action: actions.update, resource: visible.resource }))
              return yield* new Primitive.Forbidden({ message: "You cannot shut down this space." })
            if (visible.row.space.brain_change_state)
              return yield* new Primitive.Conflict({
                message: "The brain of this space is changing. Shut it down when that has finished.",
              })
            if (!visible.row.space.shutdown_state)
              yield* transaction
                .update(Database.Schema.space)
                .set({
                  shutdown_state: "running",
                  shutdown_epoch: sql`${Database.Schema.space.shutdown_epoch} + 1`,
                  updated_at: sql`now()`,
                })
                .where(eq(Database.Schema.space.id, id))
            return yield* find(transaction, actor, eq(Database.Schema.space.id, id))
          }),
        )
      }),
      archive: Effect.fn("Space.archive")(function* (actor: Actor.Info, id: Space.ID) {
        const archived = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* AppQueries.lock(transaction, actor)
            const visible = yield* findVisible(transaction, actor, id)
            if (!visible) return yield* notFound
            if (visible.row.space.archived_at) return { info: toInfo(actor)(visible.row), removed: Option.none() }
            if (!access.isAllowed({ actor, action: actions.archive, resource: visible.resource }))
              return yield* new Primitive.Forbidden({ message: "This space cannot be archived." })
            if (visible.row.space.kind === "private") yield* SpaceQueries.archiveOwned(transaction, id)
            const owned = yield* transaction
              .select({ name: Database.Schema.agent.name })
              .from(Database.Schema.agent)
              .where(and(eq(Database.Schema.agent.owner_space_id, id), isNull(Database.Schema.agent.archived_at)))
              .orderBy(asc(Database.Schema.agent.name))
            if (owned.length > 0)
              return yield* new Primitive.Conflict({
                message: `This space owns ${owned.map((agent) => agent.name).join(", ")}. Move or archive them first.`,
              })
            const ownedApps = yield* transaction
              .select({ slug: Database.Schema.app.slug })
              .from(Database.Schema.app)
              .where(and(eq(Database.Schema.app.owner_space_id, id), isNull(Database.Schema.app.archived_at)))
              .orderBy(asc(Database.Schema.app.slug))
            if (ownedApps.length > 0)
              return yield* new Primitive.Conflict({
                message: `This space owns apps ${ownedApps.map((app) => app.slug).join(", ")}. Move or archive them first.`,
              })
            const archived = yield* transaction
              .update(Database.Schema.space)
              .set({ archived_at: sql`now()`, updated_at: sql`now()` })
              .where(eq(Database.Schema.space.id, id))
              .returning()
            yield* transaction
              .update(Database.Schema.space_pending_member)
              .set({ archived_at: sql`now()` })
              .where(
                and(
                  eq(Database.Schema.space_pending_member.space_id, id),
                  isNull(Database.Schema.space_pending_member.archived_at),
                ),
              )
            yield* SpaceQueries.cancelJoinRequests(transaction, eq(Database.Schema.space_join_request.space_id, id))
            yield* transaction
              .delete(Database.Schema.channel_mapping)
              .where(eq(Database.Schema.channel_mapping.space_id, id))
            yield* DeviceRemoval.unshare(transaction, eq(Database.Schema.device_space.space_id, id))
            yield* transaction
              .update(Database.Schema.schedule)
              .set({ archived_at: sql`now()`, next_run_at: null, updated_at: sql`now()` })
              .where(and(eq(Database.Schema.schedule.space_id, id), isNull(Database.Schema.schedule.archived_at)))
            const space = archived.at(0)
            if (!space) return yield* notFound
            const removed = yield* CredentialOffboarding.forSpace(transaction, id)
            return { info: toInfo(actor)({ ...visible.row, space }), removed: Option.some(removed) }
          }),
        )
        if (Option.isSome(archived.removed))
          yield* CredentialOffboarding.invalidate(archived.removed.value).pipe(
            Effect.provideService(EgressControl.Service, control),
          )
        return archived.info
      }),
    })
  }),
)
