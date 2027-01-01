export * as Task from "./task.js"

import { OpenCodeStore } from "./session/opencode-store.js"
import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { Label } from "@ren/schema/label"
import type { Space } from "@ren/schema/space"
import { Session } from "@ren/schema/session"
import type { PullRequest as PullRequestSchema } from "@ren/schema/pull-request"
import { Task } from "@ren/schema/task"
import type { TaskEvent } from "@ren/schema/task-event"
import { TaskLink } from "@ren/schema/task-link"
import { and, asc, count, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import { alias } from "drizzle-orm/pg-core"
import { Array, Context, DateTime, Effect, Layer, Option, Predicate, Schema } from "effect"
import { Access } from "./access.js"
import { Actor } from "./actor.js"
import { AgentQueries } from "./agent/queries.js"
import { ChannelNotice } from "./channel-notice.js"
import { Primitive } from "./primitive.js"
import { PullRequest } from "./pull-request.js"
import type { BrainHost } from "./brain-host.js"
import { SessionRunner } from "./session/runner.js"
import { TaskCard } from "./task-card.js"
import { TaskFiles } from "./task/files.js"
import { TaskPolicy } from "./task/policy.js"
import { TaskFactory } from "./task/factory.js"
import { TaskQueries } from "./task/queries.js"
import { TaskStart } from "./task/start.js"
import { TaskTrail } from "./task/trail.js"
import { TurnEnd } from "./turn-end.js"

export interface HandOff {
  readonly task: Task.Info
  readonly start: "none" | "started" | "failed"
}

type AssignError = Primitive.NotFound | Primitive.Forbidden | Primitive.Conflict | Primitive.Invalid

export type Interface = Omit<Primitive.Interface<typeof Task.definition>, "assign" | "finish"> & {
  readonly assign: (actor: Actor.Info, id: Task.ID, input: Task.AssignInput) => Effect.Effect<Task.Info, AssignError>
  readonly finish: (actor: Actor.Info, id: Task.ID, input: Task.FinishInput) => Effect.Effect<Task.Info, AssignError>
  readonly handOff: (actor: Actor.Info, id: Task.ID, input: Task.AssignInput) => Effect.Effect<HandOff, AssignError>
  readonly completeMerged: (
    organizationId: Auth.OrganizationID,
    link: TaskLink.Ref,
    url: string,
  ) => Effect.Effect<ReadonlyArray<Task.ID>>
  readonly linkMentioned: (
    organizationId: Auth.OrganizationID,
    actor: Actor.Info | null,
    url: string,
    text: string,
  ) => Effect.Effect<ReadonlyArray<Task.ID>>
  readonly runEnded: (sessionId: Session.ID) => Effect.Effect<void, BrainHost.BrainUnavailable>
  readonly startOnce: (
    actor: Actor.Info,
    id: Task.ID,
  ) => Effect.Effect<Task.Info, Primitive.NotFound | Primitive.Forbidden | Primitive.Conflict | Primitive.Invalid>
  readonly pullRequests: (
    actor: Actor.Info,
    id: Task.ID,
  ) => Effect.Effect<ReadonlyArray<PullRequestSchema.Info>, Primitive.NotFound>
}

export const reviewStart: "continue" | "none" = "continue"

export class Service extends Context.Service<Service, Interface>()("@ren/core/Task") {}

const actions = {
  list: Primitive.action(Task.definition, "list"),
  create: Primitive.action(Task.definition, "create"),
  update: Primitive.action(Task.definition, "update"),
  archive: Primitive.action(Task.definition, "archive"),
  assign: Primitive.action(Task.definition, "assign"),
  start: Primitive.action(Task.definition, "start"),
  review: Primitive.action(Task.definition, "review"),
  finish: Primitive.action(Task.definition, "finish"),
}

const closed: ReadonlySet<Task.Status> = new Set(["done", "dismissed"])

const notStarted = (status: Task.Status) => status === "backlog" || status === "todo"

const reminder = {
  description: "Reminder: hand off the task",
  source: "task",
  text:
    "Your run ended without a handoff. When your part is complete, hand off with `task_assign` to the agent in your " +
    "brief that fits, or finish with `task_finish` if your brief lets you. When you are blocked and a person must " +
    "decide, use `task_review`. If you still work, continue. The next run that ends without one of these asks a " +
    "person to review.",
}

const refKey = (ref: TaskLink.Ref) => `${ref.kind}\u0000${ref.key}`

const identifier = /^(?<prefix>.+)-(?<number>\d+)$/u

const iso = (date: Date | null) => date && DateTime.formatIso(DateTime.fromDateUnsafe(date))

// oxlint-disable-next-line ren/no-comments -- A new name becomes a space label; a space label wins over an org one.
const setLabels = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  task: TaskTrail.Target & { readonly spaceId: Space.ID },
  names: ReadonlyArray<string>,
  options: { readonly canCreate: boolean },
): Effect.fn.Return<ReadonlyArray<TaskEvent.Data>, Primitive.Invalid | EffectDrizzleQueryError> {
  const unique = Array.dedupeWith(names, (a, b) => a.toLowerCase() === b.toLowerCase())
  const query = transaction
    .select({ id: Database.Schema.label.id, name: Database.Schema.label.name })
    .from(Database.Schema.label)
    .where(
      and(
        or(
          and(eq(Database.Schema.label.organization_id, task.organizationId), isNull(Database.Schema.label.space_id)),
          eq(Database.Schema.label.space_id, task.spaceId),
          isNull(Database.Schema.label.organization_id),
        ),
        isNull(Database.Schema.label.archived_at),
        inArray(
          sql`lower(${Database.Schema.label.name})`,
          unique.map((name) => name.toLowerCase()),
        ),
      ),
    )
    .orderBy(sql`lower(${Database.Schema.label.name})`, sql`${Database.Schema.label.space_id} is null`)
    // oxlint-disable-next-line ren/no-comments -- The lock holds Label.archive off until this commits, so its cleanup also removes the task_label rows written here.
    .for("share")
  const find = query.pipe(
    Effect.map((rows) => Array.dedupeWith(rows, (a, b) => a.name.toLowerCase() === b.name.toLowerCase())),
  )
  const existing = yield* find
  const found = new Set(existing.map((label) => label.name.toLowerCase()))
  const missing = unique.filter((name) => !found.has(name.toLowerCase()))
  if (missing.length > 0 && !options.canCreate)
    return yield* new Primitive.Invalid({ message: `No label is named ${missing.join(", ")}.`, field: "labels" })
  if (missing.length > 0)
    yield* transaction
      .insert(Database.Schema.label)
      .values(
        missing.map((name) => ({
          id: Label.ID.create(),
          organization_id: task.organizationId,
          space_id: task.spaceId,
          name,
        })),
      )
      .onConflictDoNothing()
  const resolved = missing.length > 0 ? yield* find : existing
  const before = yield* transaction
    .select({ id: Database.Schema.label.id, name: Database.Schema.label.name })
    .from(Database.Schema.task_label)
    .innerJoin(Database.Schema.label, eq(Database.Schema.label.id, Database.Schema.task_label.label_id))
    .where(eq(Database.Schema.task_label.task_id, task.id))
    .orderBy(sql`lower(${Database.Schema.label.name})`)
  const resolvedIds = new Set(resolved.map((label) => label.id))
  if (before.length === resolved.length && before.every((label) => resolvedIds.has(label.id))) return []
  yield* transaction.delete(Database.Schema.task_label).where(eq(Database.Schema.task_label.task_id, task.id))
  if (resolved.length > 0)
    yield* transaction
      .insert(Database.Schema.task_label)
      .values(resolved.map((label) => ({ task_id: task.id, label_id: label.id })))
  return [{ _tag: "label", from: before.map((label) => label.name), to: resolved.map((label) => label.name) }]
})

const editLinks = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  task: TaskTrail.Target,
  add: ReadonlyArray<string>,
  remove: ReadonlyArray<string>,
): Effect.fn.Return<ReadonlyArray<TaskEvent.Data>, Primitive.Invalid | EffectDrizzleQueryError> {
  if (add.length === 0 && remove.length === 0) return []
  const current = yield* transaction
    .select()
    .from(Database.Schema.task_link)
    .where(eq(Database.Schema.task_link.task_id, task.id))
    .orderBy(asc(Database.Schema.task_link.created_at), asc(Database.Schema.task_link.id))
  const removeIds = new Set(remove)
  const removeKeys = new Set(
    remove.filter((value) => !Schema.is(TaskLink.ID)(value)).map((url) => refKey(TaskLink.classify(url))),
  )
  const removed = current.filter((link) => removeIds.has(link.id) || removeKeys.has(refKey(link)))
  const removedIds = new Set(removed.map((link) => link.id))
  const kept = current.filter((link) => !removedIds.has(link.id))
  const keptKeys = new Set(kept.map(refKey))
  const added = Array.dedupeWith(
    add.map((url) => ({ ...TaskLink.classify(url), url })).filter((ref) => !keptKeys.has(refKey(ref))),
    (a, b) => refKey(a) === refKey(b),
  )
  if (kept.length + added.length > Task.maximumLinks)
    return yield* new Primitive.Invalid({ message: `A task has at most ${Task.maximumLinks} links.`, field: "links" })
  if (removed.length === 0 && added.length === 0) return []
  if (removed.length > 0)
    yield* transaction.delete(Database.Schema.task_link).where(
      inArray(
        Database.Schema.task_link.id,
        removed.map((link) => link.id),
      ),
    )
  if (added.length > 0)
    yield* transaction.insert(Database.Schema.task_link).values(
      added.map((ref) => ({
        id: TaskLink.ID.create(),
        task_id: task.id,
        organization_id: task.organizationId,
        kind: ref.kind,
        key: ref.key,
        url: ref.url,
      })),
    )
  return [{ _tag: "link", added: added.map((ref) => ref.url), removed: removed.map((link) => link.url) }]
})

const editParent = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  row: TaskQueries.Row,
  parent: TaskQueries.Row | undefined,
  parentId: Task.ID | null | undefined,
): Effect.fn.Return<ReadonlyArray<TaskEvent.Data>, Primitive.Invalid | EffectDrizzleQueryError> {
  if (Predicate.isUndefined(parentId) || parentId === row.task.parent_id) return []
  if (parent && parent.task.space_id !== row.task.space_id)
    return yield* new Primitive.Invalid({ message: "A subtask is in its parent’s space.", field: "parentId" })
  if (parentId) {
    const live = yield* transaction
      .select({ id: Database.Schema.task.id })
      .from(Database.Schema.task)
      .where(and(eq(Database.Schema.task.parent_id, row.task.id), isNull(Database.Schema.task.archived_at)))
      .limit(1)
    if (live.length > 0)
      return yield* new Primitive.Invalid({
        message: "A task with subtasks cannot become a subtask.",
        field: "parentId",
      })
    yield* transaction
      .update(Database.Schema.task)
      .set({ parent_id: null })
      .where(eq(Database.Schema.task.parent_id, row.task.id))
  }
  yield* transaction
    .update(Database.Schema.task)
    .set({ parent_id: parentId })
    .where(eq(Database.Schema.task.id, row.task.id))
  return [{ _tag: "parent", from: row.task.parent_id, to: parentId }]
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    const runner = yield* SessionRunner.Service
    const notices = yield* ChannelNotice.Service
    const cards = yield* TaskCard.Service
    const files = yield* TaskFiles.Service
    const pulls = yield* PullRequest.Service
    const reminded = new Map<Session.ID, { readonly run: TaskEvent.ID; readonly idle: number | null }>()

    const reread = Effect.fnUntraced(function* (transaction: Database.Transaction, actor: Actor.Info, id: Task.ID) {
      const rows = yield* TaskQueries.select(transaction, actor).where(eq(Database.Schema.task.id, id))
      const info = (yield* TaskQueries.present(transaction, access, actor, rows)).at(0)
      if (!info) return yield* TaskQueries.notFound
      return info
    })

    const read = (actor: Actor.Info, id: Task.ID) =>
      database.transaction((transaction) => reread(transaction, actor, id))

    // oxlint-disable-next-line ren/no-comments -- A task whose chat could not start asks a person. The refusal can come before the chat is linked to its task, so the link looks for it too.
    const startRefused = Effect.fnUntraced(function* (sessionId: Session.ID) {
      const refused = sql<string | null>`${Database.Schema.agent_session.start_input} #>> '{startAttempt,refused}'`
      const reviews = yield* database.transaction((transaction) =>
        Effect.gen(function* () {
          const rows = yield* transaction
            .select({ task: Database.Schema.task, agent: Database.Schema.agent.name, refused })
            .from(Database.Schema.task)
            .innerJoin(
              Database.Schema.task_session,
              and(
                eq(Database.Schema.task_session.task_id, Database.Schema.task.id),
                eq(Database.Schema.task_session.agent_id, Database.Schema.task.agent_id),
              ),
            )
            .innerJoin(
              Database.Schema.agent_session,
              eq(Database.Schema.agent_session.id, Database.Schema.task_session.session_id),
            )
            .innerJoin(Database.Schema.agent, eq(Database.Schema.agent.id, Database.Schema.task.agent_id))
            .where(
              and(
                eq(Database.Schema.agent_session.id, sessionId),
                isNotNull(refused),
                inArray(Database.Schema.task.status, Task.actionable),
                eq(Database.Schema.task.human_review, false),
                isNull(Database.Schema.task.archived_at),
              ),
            )
            .for("update", { of: Database.Schema.task })
          return yield* Effect.filter(
            rows.map((row) => ({ task: row.task, reason: `${row.agent} could not start: ${row.refused}` })),
            (row) => TaskFactory.requestReview(transaction, row.task, row.reason),
          )
        }),
      )
      yield* Effect.forEach(
        reviews,
        (row) =>
          notices
            .review({ organizationId: row.task.organization_id, taskId: row.task.id, reason: row.reason })
            .pipe(Effect.andThen(cards.refresh(row.task.id))),
        { discard: true },
      )
    })

    const launch = Effect.fnUntraced(function* (
      actor: Actor.Info,
      id: Task.ID,
      mode: Task.StartMode,
      review?: TaskStart.Review,
      options: { readonly once: boolean } = { once: false },
    ) {
      const where = eq(Database.Schema.task.id, id)
      const planned = yield* database.transaction((transaction) =>
        Effect.gen(function* () {
          const row = options.once
            ? yield* TaskQueries.lockForWrite(transaction, access, actor, where, actions.start)
            : yield* TaskQueries.find(transaction, access, actor, where, actions.start)
          if (options.once && !notStarted(row.task.status))
            return yield* new Primitive.Conflict({ message: "This task already started." })
          const factory = yield* TaskFactory.read(transaction, row.task.space_id)
          const history = yield* TaskFactory.history(transaction, row.task.id)
          const runs = row.task.agent_id && TaskFactory.runs(factory, row.task.agent_id, history)
          if (actor.agent && runs && runs.used >= runs.max)
            return yield* new Primitive.Conflict({
              message: `The task’s agent ran ${runs.used} of ${runs.max} times. A person must decide first.`,
            })
          const plan = yield* TaskStart.plan(transaction, row, { mode, review, factory, history })
          if (options.once)
            yield* transaction
              .update(Database.Schema.task)
              .set({ status: "in_progress", updated_at: sql`now()` })
              .where(where)
          return { plan, task: row.task }
        }),
      )
      const release = options.once
        ? database.db
            .update(Database.Schema.task)
            .set({ status: planned.task.status, updated_at: sql`now()` })
            .where(and(where, eq(Database.Schema.task.status, "in_progress")))
            .pipe(Effect.orDie)
        : Effect.void
      const message = {
        messageId: Session.MessageID.create(),
        prompt: { text: planned.plan.text },
        task: planned.plan.task,
        sender: { userId: actor.userId, memberId: yield* Actor.memberOf(database.db, actor) },
      }
      const sessionId = planned.plan.sessionId ?? Session.ID.create()
      yield* planned.plan.sessionId
        ? runner
            .send({ ...message, sessionId, delivery: "queue" })
            .pipe(Effect.catchTag("SessionRunner.NotFound", Effect.die))
        : runner
            .create(
              {
                organizationId: planned.task.organization_id,
                spaceId: planned.task.space_id,
                createdBy: actor.userId,
                origin: "task",
              },
              { sessionId, harness: "opencode", interactive: true, initialMessage: message },
              planned.plan.isGlobal ? {} : { agentId: planned.plan.agentId },
            )
            .pipe(
              Effect.catchTags({
                "SessionRunner.AlreadyExists": Effect.die,
                "SessionRunner.NotFound": () =>
                  Effect.fail(new Primitive.Conflict({ message: "The task’s agent is no longer available." })),
                "SessionRunner.AgentNotFound": () =>
                  Effect.fail(new Primitive.Conflict({ message: "The task’s agent is no longer available." })),
              }),
              Effect.onError(() => release),
            )
      yield* database.transaction((transaction) =>
        Effect.gen(function* () {
          const locked = yield* TaskQueries.lockForWrite(transaction, access, actor, where, actions.start)
          const row = options.once ? { ...locked, task: { ...locked.task, status: planned.task.status } } : locked
          const from = row.task.status
          if (!planned.plan.sessionId)
            yield* transaction
              .insert(Database.Schema.task_session)
              .values({ task_id: id, session_id: sessionId, agent_id: planned.plan.agentId })
          yield* transaction
            .update(Database.Schema.task)
            .set({ updated_at: sql`now()`, ...(notStarted(from) && { status: "in_progress" as const }) })
            .where(eq(Database.Schema.task.id, id))
          yield* TaskTrail.record(transaction, { id, organizationId: row.task.organization_id }, actor, [
            { _tag: "started", agentId: planned.plan.agentId, sessionId, mode },
            ...(notStarted(from) ? [{ _tag: "status", from, to: "in_progress" } as const] : []),
          ])
        }),
      )
      if (!planned.plan.sessionId) yield* startRefused(sessionId)
      return yield* read(actor, id)
    })

    const launchAfterCommit = (actor: Actor.Info, id: Task.ID, mode: Task.StartMode, review?: TaskStart.Review) =>
      launch(actor, id, mode, review).pipe(
        Effect.catch((error) => Effect.logWarning("The task’s agent did not start", error)),
        Effect.andThen(read(actor, id)),
      )

    const decide = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      row: TaskQueries.Row,
      actor: Actor.Info,
      input: Extract<Task.ReviewInput, { readonly humanReview: false }>,
    ) {
      if (!row.task.human_review) return yield* new Primitive.Conflict({ message: "This task has no open review." })
      const requested = transaction
        .select({ at: sql`max(${Database.Schema.task_event.created_at})` })
        .from(Database.Schema.task_event)
        .where(
          and(
            eq(Database.Schema.task_event.task_id, row.task.id),
            eq(Database.Schema.task_event.kind, "review_requested"),
          ),
        )
      const edits = yield* transaction
        .select({ id: Database.Schema.task_event.id })
        .from(Database.Schema.task_event)
        .where(
          and(
            eq(Database.Schema.task_event.task_id, row.task.id),
            eq(Database.Schema.task_event.kind, "field"),
            sql`${Database.Schema.task_event.data} ->> 'field' = 'description'`,
            gt(Database.Schema.task_event.created_at, sql`(${requested})`),
          ),
        )
        .limit(1)
      yield* transaction
        .update(Database.Schema.task)
        .set({ human_review: false, human_review_reason: null, updated_at: sql`now()` })
        .where(eq(Database.Schema.task.id, row.task.id))
      const comment = input.comment ?? null
      yield* TaskTrail.record(transaction, { id: row.task.id, organizationId: row.task.organization_id }, actor, [
        { _tag: "reviewed", decision: input.decision, comment },
      ])
      return { decision: input.decision, comment, descriptionChanged: edits.length > 0 }
    })

    const canCreateLabel = (actor: Actor.Info, space: { readonly id: Space.ID; readonly isMember: boolean }) =>
      access.isAllowed({
        actor,
        action: Primitive.action(Label.definition, "create"),
        resource: TaskPolicy.label({
          organizationId: actor.organizationId,
          spaceId: space.id,
          isMember: space.isMember,
        }),
      })

    const nextAssignment = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      actor: Actor.Info,
      row: TaskQueries.Row,
      input: Pick<Task.AssignInput, "spaceId" | "agentId" | "ownerId">,
    ) {
      const spaceId = input.spaceId ?? row.task.space_id
      const moves = spaceId !== row.task.space_id
      if (moves && row.task.parent_id)
        return yield* new Primitive.Invalid({ message: "A subtask moves only with its parent.", field: "spaceId" })
      if (moves) yield* TaskQueries.writableSpace(transaction, access, actor, spaceId, actions.assign)
      const agentId = Predicate.isUndefined(input.agentId) ? row.task.agent_id : input.agentId
      const owner = row.task.owner_id
      const ownerStays = !moves || !owner || (yield* AgentQueries.isMember(transaction, spaceId, owner))
      const keptOwner = ownerStays ? owner : null
      yield* TaskQueries.checkAssignment(transaction, row.task.organization_id, spaceId, {
        agentId: moves || agentId !== row.task.agent_id ? agentId : null,
        ownerId: input.ownerId,
      })
      return { spaceId, agentId, ownerId: Predicate.isUndefined(input.ownerId) ? keptOwner : input.ownerId }
    })

    const handOff = Effect.fn("Task.handOff")(function* (
      actor: Actor.Info,
      id: Task.ID,
      input: Task.AssignInput,
    ): Effect.fn.Return<HandOff, AssignError> {
      const assigned = yield* database.transaction((transaction) =>
        Effect.gen(function* () {
          const row = yield* TaskQueries.lockForWrite(
            transaction,
            access,
            actor,
            eq(Database.Schema.task.id, id),
            actions.assign,
          )
          const factory = yield* TaskFactory.handOff(transaction, row.task, actor.agent?.agentId, input)
          if (factory._tag === "review") {
            const requested = yield* TaskFactory.requestReview(transaction, row.task, factory.reason)
            return {
              hasAgent: false,
              agentChanged: false,
              start: undefined,
              review: requested ? factory.reason : null,
              subtasks: [],
              fromSpaceId: row.task.space_id,
              spaceId: row.task.space_id,
            }
          }
          const next = yield* nextAssignment(transaction, actor, row, {
            spaceId: input.spaceId,
            agentId: factory.agentId,
            ownerId: input.ownerId,
          })
          const changed =
            next.spaceId !== row.task.space_id ||
            next.agentId !== row.task.agent_id ||
            next.ownerId !== row.task.owner_id
          if (changed || input.note) {
            yield* transaction
              .update(Database.Schema.task)
              .set({
                space_id: next.spaceId,
                agent_id: next.agentId,
                owner_id: next.ownerId,
                updated_at: sql`now()`,
                ...(row.task.agent_id && !next.agentId && { human_review: false, human_review_reason: null }),
              })
              .where(eq(Database.Schema.task.id, id))
            yield* TaskTrail.record(transaction, { id, organizationId: row.task.organization_id }, actor, [
              {
                _tag: "assigned",
                fromAgentId: row.task.agent_id,
                toAgentId: next.agentId,
                fromOwnerId: row.task.owner_id,
                toOwnerId: next.ownerId,
                fromSpaceId: row.task.space_id,
                toSpaceId: next.spaceId,
                note: [factory.note, input.note].filter(Boolean).join("\n\n") || null,
              },
            ])
          }
          const moved: Array<Task.ID> = []
          if (next.spaceId !== row.task.space_id) {
            // oxlint-disable-next-line ren/no-comments -- A moved task drops the labels of the space it leaves.
            yield* transaction.delete(Database.Schema.task_label).where(
              and(
                inArray(
                  Database.Schema.task_label.task_id,
                  transaction
                    .select({ id: Database.Schema.task.id })
                    .from(Database.Schema.task)
                    .where(or(eq(Database.Schema.task.id, id), eq(Database.Schema.task.parent_id, id))),
                ),
                inArray(
                  Database.Schema.task_label.label_id,
                  transaction
                    .select({ id: Database.Schema.label.id })
                    .from(Database.Schema.label)
                    .where(eq(Database.Schema.label.space_id, row.task.space_id)),
                ),
              ),
            )
            const subtasks = yield* transaction
              .select({
                id: Database.Schema.task.id,
                agentId: Database.Schema.task.agent_id,
                ownerId: Database.Schema.task.owner_id,
                toAgentId: Database.Schema.agent.id,
                toOwnerId: Database.Schema.space_member.user_id,
              })
              .from(Database.Schema.task)
              .leftJoin(
                Database.Schema.agent,
                and(
                  eq(Database.Schema.agent.id, Database.Schema.task.agent_id),
                  AgentQueries.isUsableIn(next.spaceId, row.task.organization_id),
                ),
              )
              .leftJoin(
                Database.Schema.space_member,
                and(
                  eq(Database.Schema.space_member.user_id, Database.Schema.task.owner_id),
                  eq(Database.Schema.space_member.space_id, next.spaceId),
                  isNull(Database.Schema.space_member.archived_at),
                ),
              )
              .where(and(eq(Database.Schema.task.parent_id, id), isNull(Database.Schema.task.archived_at)))
              .orderBy(asc(Database.Schema.task.id))
              .for("update", { of: Database.Schema.task })
            moved.push(...subtasks.map((subtask) => subtask.id))
            yield* Effect.forEach(subtasks, (subtask) =>
              Effect.gen(function* () {
                yield* transaction
                  .update(Database.Schema.task)
                  .set({
                    agent_id: subtask.toAgentId,
                    owner_id: subtask.toOwnerId,
                    updated_at: sql`now()`,
                    ...(subtask.agentId && !subtask.toAgentId && { human_review: false, human_review_reason: null }),
                  })
                  .where(eq(Database.Schema.task.id, subtask.id))
                yield* TaskTrail.record(
                  transaction,
                  { id: subtask.id, organizationId: row.task.organization_id },
                  actor,
                  [
                    {
                      _tag: "assigned",
                      fromAgentId: subtask.agentId,
                      toAgentId: subtask.toAgentId,
                      fromOwnerId: subtask.ownerId,
                      toOwnerId: subtask.toOwnerId,
                      fromSpaceId: row.task.space_id,
                      toSpaceId: next.spaceId,
                      note: null,
                    },
                  ],
                )
              }),
            )
          }
          return {
            hasAgent: Boolean(next.agentId),
            agentChanged: next.agentId !== row.task.agent_id,
            start: factory.start,
            review: null,
            subtasks: moved,
            fromSpaceId: row.task.space_id,
            spaceId: next.spaceId,
          }
        }),
      )
      if (assigned.review)
        yield* notices.review({
          organizationId: actor.organizationId,
          taskId: id,
          reason: assigned.review,
          sessionId: actor.agent?.sessionId,
        })
      if (assigned.spaceId !== assigned.fromSpaceId)
        yield* Effect.forEach(
          [id, ...assigned.subtasks],
          (taskId) => files.moved({ organizationId: actor.organizationId, taskId, fromSpaceId: assigned.fromSpaceId }),
          { discard: true },
        )
      const start = input.start ?? assigned.start ?? (assigned.agentChanged ? "continue" : "none")
      if (start === "none" || !assigned.hasAgent) {
        yield* Effect.forEach([id, ...assigned.subtasks], cards.refresh, { discard: true })
        return { task: yield* read(actor, id), start: "none" }
      }
      const started = yield* launch(actor, id, start).pipe(
        Effect.as("started" as const),
        Effect.catch((error) =>
          Effect.logWarning("The task’s agent did not start", error).pipe(Effect.as("failed" as const)),
        ),
      )
      yield* Effect.forEach([id, ...assigned.subtasks], cards.refresh, { discard: true })
      return { task: yield* read(actor, id), start: started }
    })

    const service = Service.of({
      list: Effect.fn("Task.list")(function* (actor: Actor.Info, input: Task.ListInput) {
        const linked = input.linkedTo && TaskLink.classify(input.linkedTo)
        const parent = TaskQueries.byParent(input.parentId)
        const where = and(
          TaskQueries.visibleTo(access, actor),
          input.spaceId ? eq(Database.Schema.task.space_id, input.spaceId) : undefined,
          input.status ? eq(Database.Schema.task.status, input.status) : undefined,
          input.status || input.includeDone ? undefined : inArray(Database.Schema.task.status, Task.actionable),
          input.priority ? eq(Database.Schema.task.priority, input.priority) : undefined,
          input.agentId ? eq(Database.Schema.task.agent_id, input.agentId) : undefined,
          input.ownerId ? eq(Database.Schema.task.owner_id, input.ownerId) : undefined,
          TaskQueries.search(input.search),
          Predicate.isBoolean(input.humanReview) ? eq(Database.Schema.task.human_review, input.humanReview) : undefined,
          input.label
            ? sql`exists (
                select 1 from ${Database.Schema.task_label}
                inner join ${Database.Schema.label} on ${Database.Schema.label.id} = ${Database.Schema.task_label.label_id}
                where ${Database.Schema.task_label.task_id} = ${Database.Schema.task.id}
                  and lower(${Database.Schema.label.name}) = ${input.label.toLowerCase()}
              )`
            : undefined,
          linked
            ? sql`exists (
                select 1 from ${Database.Schema.task_link}
                where ${Database.Schema.task_link.task_id} = ${Database.Schema.task.id}
                  and ${Database.Schema.task_link.kind} = ${linked.kind}
                  and ${Database.Schema.task_link.key} = ${linked.key}
              )`
            : undefined,
          parent.where,
        )
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            if (!access.isAllowed({ actor, action: actions.list, resource: TaskPolicy.organization }))
              return { items: [], page: input.page, pageSize: input.pageSize, total: 0 }
            const rows = yield* TaskQueries.select(transaction, actor)
              .where(where)
              .orderBy(parent.order(Database.Schema.task.created_at), parent.order(Database.Schema.task.number))
              .limit(input.pageSize)
              .offset((input.page - 1) * input.pageSize)
            const totals = yield* transaction
              .select({ total: count() })
              .from(Database.Schema.task)
              .leftJoin(TaskPolicy.membership, TaskQueries.membershipOf(actor))
              .where(where)
            return {
              items: yield* TaskQueries.present(transaction, access, actor, rows),
              page: input.page,
              pageSize: input.pageSize,
              total: totals.at(0)?.total ?? 0,
            }
          }),
        )
      }),
      completeMerged: Effect.fn("Task.completeMerged")(function* (
        organizationId: Auth.OrganizationID,
        link: TaskLink.Ref,
        url: string,
      ) {
        return yield* database
          .transaction((transaction) =>
            Effect.gen(function* () {
              const open = yield* transaction
                .select({ id: Database.Schema.task.id, status: Database.Schema.task.status })
                .from(Database.Schema.task)
                .where(TaskQueries.linking(organizationId, link))
                .orderBy(asc(Database.Schema.task.id))
                .for("update")
              if (open.length === 0) return []
              yield* transaction
                .update(Database.Schema.task)
                .set({ status: "done", human_review: false, human_review_reason: null, updated_at: sql`now()` })
                .where(
                  inArray(
                    Database.Schema.task.id,
                    open.map((task) => task.id),
                  ),
                )
              yield* Effect.forEach(open, (task) =>
                TaskTrail.record(transaction, { id: task.id, organizationId }, null, [
                  {
                    _tag: "status",
                    from: task.status,
                    to: "done",
                    automation: { provider: "github", cause: "pull_request_merged", url },
                  },
                ]),
              )
              return open.map((task) => task.id)
            }),
          )
          .pipe(
            Effect.orDie,
            Effect.tap((done) => Effect.forEach(done, cards.refresh, { discard: true })),
          )
      }),
      linkMentioned: Effect.fn("Task.linkMentioned")(function* (
        organizationId: Auth.OrganizationID,
        actor: Actor.Info | null,
        url: string,
        text: string,
      ) {
        const prefix = (yield* database.db
          .select({ prefix: Database.Schema.task_sequence.prefix })
          .from(Database.Schema.task_sequence)
          .where(eq(Database.Schema.task_sequence.organization_id, organizationId))
          .pipe(Effect.orDie)).at(0)?.prefix
        if (!prefix) return []
        const quoted = prefix.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")
        const named = new RegExp(`(?<![\\p{L}\\p{N}])${quoted}-(\\d{1,9})(?!\\d)`, "giu")
        const numbers = Array.dedupe([...text.matchAll(named)].map((match) => Number(match.at(1))))
        const ids = Array.dedupe(
          [...text.matchAll(/\/tasks\/(tsk_[0-9A-Z]{26})(?![0-9A-Za-z])/gu)].flatMap((match) =>
            Option.match(Option.fromNullishOr(match.at(1)), { onNone: () => [], onSome: (id) => [Task.ID.make(id)] }),
          ),
        )
        if (numbers.length === 0 && ids.length === 0) return []
        const found = yield* database.db
          .select({ id: Database.Schema.task.id })
          .from(Database.Schema.task)
          .where(
            and(
              eq(Database.Schema.task.organization_id, organizationId),
              isNull(Database.Schema.task.archived_at),
              or(
                numbers.length > 0 ? inArray(Database.Schema.task.number, numbers) : undefined,
                ids.length > 0 ? inArray(Database.Schema.task.id, ids) : undefined,
              ),
            ),
          )
          .orderBy(asc(Database.Schema.task.id))
          .pipe(Effect.orDie)
        const linked = yield* Effect.forEach(found, (row) =>
          database
            .transaction((transaction) =>
              Effect.gen(function* () {
                const target = { id: row.id, organizationId }
                const where = eq(Database.Schema.task.id, row.id)
                yield* actor
                  ? TaskQueries.lockForWrite(transaction, access, actor, where, actions.update)
                  : transaction
                      .select({ id: Database.Schema.task.id })
                      .from(Database.Schema.task)
                      .where(where)
                      .for("update")
                const events = yield* editLinks(transaction, target, [url], [])
                if (events.length === 0) return []
                yield* transaction
                  .update(Database.Schema.task)
                  .set({ updated_at: sql`now()` })
                  .where(eq(Database.Schema.task.id, row.id))
                yield* TaskTrail.record(transaction, target, actor, events)
                return [row.id]
              }),
            )
            .pipe(
              Effect.catchTags({
                "Primitive.Invalid": (error) =>
                  Effect.logWarning(`${url} was not linked to ${row.id}: ${error.message}`).pipe(Effect.as([])),
                "Primitive.NotFound": () => Effect.succeed([]),
                "Primitive.Forbidden": () => Effect.succeed([]),
              }),
              Effect.orDie,
            ),
        ).pipe(Effect.map((each) => each.flat()))
        yield* Effect.forEach(linked, cards.refresh, { discard: true })
        return linked
      }),
      // oxlint-disable-next-line ren/no-comments -- A governed agent's run must end with a handoff or a review request. The first quiet end reminds the agent once; the next one, or an error, asks a person. Lock first, then read the trail, so the check sees what committed while it waited. OpenCode keeps a session's last idle, so only an idle after the run's start counts.
      runEnded: Effect.fn("Task.runEnded")(function* (sessionId: Session.ID) {
        const started = alias(Database.Schema.task_event, "started_event")
        const later = alias(Database.Schema.task_event, "later_event")
        yield* database
          .transaction((transaction) =>
            Effect.gen(function* () {
              const ended = yield* transaction
                .select({
                  task: Database.Schema.task,
                  outcome: OpenCodeStore.state.outcome,
                  idle: OpenCodeStore.state.timeIdle,
                  agent: Database.Schema.agent.name,
                  createdBy: Database.Schema.agent_session.created_by,
                  phase: Database.Schema.machine.phase,
                })
                .from(Database.Schema.agent_session)
                .innerJoin(OpenCodeStore.chat, OpenCodeStore.join)
                .innerJoin(Database.Schema.brain, eq(Database.Schema.brain.id, Database.Schema.agent_session.brain_id))
                .innerJoin(Database.Schema.machine, eq(Database.Schema.machine.id, Database.Schema.brain.machine_id))
                .innerJoin(
                  Database.Schema.task_session,
                  eq(Database.Schema.task_session.session_id, Database.Schema.agent_session.id),
                )
                .innerJoin(
                  Database.Schema.task,
                  and(
                    eq(Database.Schema.task.id, Database.Schema.task_session.task_id),
                    eq(Database.Schema.task.agent_id, Database.Schema.task_session.agent_id),
                  ),
                )
                .innerJoin(Database.Schema.agent, eq(Database.Schema.agent.id, Database.Schema.task.agent_id))
                .where(
                  and(
                    eq(Database.Schema.agent_session.id, sessionId),
                    inArray(OpenCodeStore.state.outcome, ["succeeded", "failed"]),
                    isNull(OpenCodeStore.state.timeSuspended),
                    isNull(Database.Schema.agent_session.parent_id),
                    inArray(Database.Schema.task.status, Task.actionable),
                    eq(Database.Schema.task.human_review, false),
                    isNull(Database.Schema.task.archived_at),
                  ),
                )
                .orderBy(asc(Database.Schema.task.id))
                .for("update", { of: Database.Schema.task })
              return yield* Effect.forEach(ended, (row) =>
                Effect.gen(function* () {
                  const factory = yield* TaskFactory.read(transaction, row.task.space_id)
                  if (!row.task.agent_id || !TaskFactory.isGoverned(factory, row.task.agent_id)) return []
                  const quiet = yield* transaction
                    .select({ id: started.id })
                    .from(started)
                    .where(
                      and(
                        eq(started.task_id, row.task.id),
                        eq(started.kind, "started"),
                        sql`${started.data} ->> 'sessionId' = ${sessionId}`,
                        sql`to_timestamp(${row.idle} / 1000.0)::timestamp > ${started.created_at}`,
                        sql`not exists (
                          select 1 from ${Database.Schema.task_event} as ${later}
                          where ${later.task_id} = ${row.task.id}
                            and ${later.kind} in ('assigned', 'review_requested', 'reviewed', 'finished')
                            and (${later.created_at}, ${later.id}) > (${started.created_at}, ${started.id})
                        )`,
                      ),
                    )
                    .limit(1)
                  const run = quiet.at(0)
                  if (!run) return []
                  const last = reminded.get(sessionId)
                  if (row.outcome === "succeeded" && (last?.run !== run.id || last.idle === row.idle)) {
                    // oxlint-disable-next-line ren/no-comments -- A person shut the space down after the turn. A message would start its machine again.
                    if (row.phase === "stopped") return []
                    reminded.set(sessionId, { run: run.id, idle: row.idle })
                    return [{ _tag: "remind" as const, sessionId, createdBy: row.createdBy, idle: row.idle ?? 0 }]
                  }
                  const reason =
                    row.outcome === "failed"
                      ? `${row.agent} stopped with an error.`
                      : `${row.agent} ended its run without a handoff.`
                  const requested = yield* TaskFactory.requestReview(transaction, row.task, reason)
                  return requested
                    ? [
                        {
                          _tag: "review" as const,
                          organizationId: row.task.organization_id,
                          taskId: row.task.id,
                          reason,
                        },
                      ]
                    : []
                }),
              ).pipe(Effect.map((outcomes) => outcomes.flat()))
            }),
          )
          .pipe(
            Effect.flatMap((outcomes) =>
              Effect.forEach(
                outcomes,
                (outcome) =>
                  outcome._tag === "remind"
                    ? runner
                        .send({
                          sessionId: outcome.sessionId,
                          messageId: TurnEnd.reminderId("task", outcome),
                          prompt: { text: reminder.text },
                          delivery: "queue",
                          sender: { userId: outcome.createdBy },
                          synthetic: { description: reminder.description, source: reminder.source },
                        })
                        .pipe(
                          Effect.catchTag(["SessionRunner.NotFound", "BrainRejectedError"], (error) =>
                            Effect.logWarning(`The handoff reminder of ${sessionId} was not sent`, error),
                          ),
                        )
                    : Effect.andThen(notices.review(outcome), cards.refresh(outcome.taskId)),
                { discard: true },
              ),
            ),
          )
      }),
      get: Effect.fn("Task.get")(function* (actor: Actor.Info, idOrSlug: string) {
        const parts = identifier.exec(idOrSlug)?.groups
        const byIdentifier =
          parts?.prefix && parts.number
            ? and(
                eq(Database.Schema.task_sequence.prefix, parts.prefix.toUpperCase()),
                eq(Database.Schema.task.number, Number(parts.number)),
              )
            : undefined
        const where = Schema.is(Task.ID)(idOrSlug) ? eq(Database.Schema.task.id, idOrSlug) : byIdentifier
        if (!where) return yield* TaskQueries.notFound
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const rows = yield* TaskQueries.select(transaction, actor).where(
              and(where, TaskQueries.visibleTo(access, actor)),
            )
            const info = (yield* TaskQueries.present(transaction, access, actor, rows)).at(0)
            if (!info) return yield* TaskQueries.notFound
            return info
          }),
        )
      }),
      pullRequests: Effect.fn("Task.pullRequests")(function* (actor: Actor.Info, id: Task.ID) {
        const links = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const found = yield* TaskQueries.select(transaction, actor).where(
              and(eq(Database.Schema.task.id, id), TaskQueries.visibleTo(access, actor)),
            )
            if (found.length === 0) return yield* TaskQueries.notFound
            return yield* transaction
              .select({ url: Database.Schema.task_link.url })
              .from(Database.Schema.task_link)
              .where(and(eq(Database.Schema.task_link.task_id, id), eq(Database.Schema.task_link.kind, "github_pr")))
              .orderBy(asc(Database.Schema.task_link.created_at), asc(Database.Schema.task_link.id))
          }),
        )
        return yield* pulls.read(
          actor.organizationId,
          links.map((link) => link.url),
        )
      }),
      create: Effect.fn("Task.create")(function* (actor: Actor.Info, input: Task.CreateInput) {
        const created = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            yield* TaskQueries.writableSpace(transaction, access, actor, input.spaceId, actions.create)
            const agentId = yield* TaskFactory.holder(transaction, input.spaceId, actor.agent?.agentId, input.agentId)
            yield* TaskQueries.checkAssignment(transaction, actor.organizationId, input.spaceId, {
              agentId,
              ownerId: input.ownerId,
            })
            const parent = yield* TaskQueries.lockParent(transaction, access, actor, input.parentId)
            if (parent && parent.task.space_id !== input.spaceId)
              return yield* new Primitive.Invalid({ message: "A subtask is in its parent’s space.", field: "parentId" })
            const sequence = (yield* transaction
              .insert(Database.Schema.task_sequence)
              .values({
                organization_id: actor.organizationId,
                prefix: sql`(select upper(${Database.Schema.organization.slug}) from ${Database.Schema.organization}
                  where ${Database.Schema.organization.id} = ${actor.organizationId})`,
                last_number: 1,
              })
              .onConflictDoUpdate({
                target: Database.Schema.task_sequence.organization_id,
                set: { last_number: sql`${Database.Schema.task_sequence.last_number} + 1` },
              })
              .returning({ number: Database.Schema.task_sequence.last_number })).at(0)
            if (!sequence) return yield* Effect.die(new Error("The task sequence returned no number"))
            const by = TaskQueries.actorOf(actor)
            const task = { id: Task.ID.create(), organizationId: actor.organizationId }
            yield* transaction.insert(Database.Schema.task).values({
              id: task.id,
              organization_id: actor.organizationId,
              space_id: input.spaceId,
              parent_id: input.parentId,
              number: sequence.number,
              title: input.title,
              description: input.description,
              status: input.status,
              priority: input.priority,
              due_at: input.dueAt && DateTime.toDateUtc(input.dueAt),
              agent_id: agentId,
              owner_id: input.ownerId,
              created_by_user_id: by.userId,
              created_by_agent_id: by.agentId,
              created_by_session_id: by.sessionId,
            })
            if (actor.agent)
              yield* transaction
                .insert(Database.Schema.task_session)
                .values({ task_id: task.id, session_id: actor.agent.sessionId, agent_id: actor.agent.agentId })
            const labels = input.labels
              ? yield* setLabels(transaction, { ...task, spaceId: input.spaceId }, input.labels, {
                  canCreate: canCreateLabel(actor, { id: input.spaceId, isMember: true }),
                })
              : []
            const threads = actor.agent
              ? yield* transaction
                  .select({ url: sql<string>`${Database.Schema.intake_thread.channel_state} ->> 'url'` })
                  .from(Database.Schema.intake_thread)
                  .where(
                    and(
                      eq(Database.Schema.intake_thread.current_session_id, actor.agent.sessionId),
                      sql`${Database.Schema.intake_thread.channel_state} ? 'url'`,
                    ),
                  )
                  .orderBy(asc(Database.Schema.intake_thread.created_at))
                  .limit(Task.maximumLinks - (input.links?.length ?? 0))
              : []
            const links = yield* editLinks(
              transaction,
              task,
              [...(input.links ?? []), ...threads.flatMap((thread) => (thread.url ? [thread.url] : []))],
              [],
            )
            yield* TaskTrail.record(transaction, task, actor, [{ _tag: "created" }, ...labels, ...links])
            return yield* reread(transaction, actor, task.id)
          }),
        )
        yield* cards.refresh(created.id)
        return created
      }),
      update: Effect.fn("Task.update")(function* (actor: Actor.Info, id: Task.ID, input: Task.UpdateInput) {
        if (input.parentId === id)
          return yield* new Primitive.Invalid({ message: "A task cannot be its own parent.", field: "parentId" })
        const updated = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            // oxlint-disable-next-line ren/no-comments -- Reparents in one organization take turns, so two tasks made each other's parent cannot lock their rows in opposite orders.
            if (input.parentId)
              yield* transaction.execute(
                sql`select pg_advisory_xact_lock(hashtext('task.parent'), hashtext(${actor.organizationId}))`,
              )
            const parent = yield* TaskQueries.lockParent(transaction, access, actor, input.parentId)
            const row = yield* TaskQueries.lockForWrite(
              transaction,
              access,
              actor,
              eq(Database.Schema.task.id, id),
              actions.update,
            )
            const task = { id, organizationId: row.task.organization_id }
            const status = input.status !== row.task.status ? input.status : undefined
            const dueAt = input.dueAt && DateTime.toDateUtc(input.dueAt)
            const changed = [
              { field: "title", from: row.task.title, to: input.title },
              { field: "description", from: row.task.description, to: input.description },
              { field: "priority", from: row.task.priority, to: input.priority },
              { field: "dueAt", from: iso(row.task.due_at), to: input.dueAt && DateTime.formatIso(input.dueAt) },
            ].filter(
              (change): change is { field: TaskEvent.Field; from: string | null; to: string | null } =>
                Predicate.isNotUndefined(change.to) && change.to !== change.from,
            )
            const content: ReadonlyArray<TaskEvent.Data> = [
              ...(status ? [{ _tag: "status", from: row.task.status, to: status } as const] : []),
              ...changed.map(
                (change) => ({ _tag: "field", field: change.field, from: change.from, to: change.to }) as const,
              ),
            ]
            const labels = input.labels
              ? yield* setLabels(transaction, { ...task, spaceId: row.task.space_id }, input.labels, {
                  canCreate: canCreateLabel(actor, { id: row.task.space_id, isMember: Boolean(row.membershipId) }),
                })
              : []
            const links = yield* editLinks(transaction, task, input.addLinks ?? [], input.removeLinks ?? [])
            const reparented = yield* editParent(transaction, row, parent, input.parentId)
            const events = [...content, ...labels, ...links, ...reparented]
            const fields = new Set(changed.map((change) => change.field))
            const ifChanged = <A>(field: TaskEvent.Field, value: A) => (fields.has(field) ? value : undefined)
            if (events.length > 0)
              yield* transaction
                .update(Database.Schema.task)
                .set({
                  status,
                  title: ifChanged("title", input.title),
                  description: ifChanged("description", input.description),
                  priority: ifChanged("priority", input.priority),
                  due_at: ifChanged("dueAt", dueAt),
                  updated_at: sql`now()`,
                  ...(status && closed.has(status) && { human_review: false, human_review_reason: null }),
                })
                .where(eq(Database.Schema.task.id, id))
            yield* TaskTrail.record(transaction, task, actor, events)
            return { task: yield* reread(transaction, actor, id), changed: events.length > 0 }
          }),
        )
        if (updated.changed) yield* cards.refresh(id)
        return updated.task
      }),
      archive: Effect.fn("Task.archive")(function* (actor: Actor.Info, id: Task.ID) {
        const archived = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const row = yield* TaskQueries.lockForWrite(
              transaction,
              access,
              actor,
              eq(Database.Schema.task.id, id),
              actions.archive,
            )
            const subtasks = yield* transaction
              .select({ id: Database.Schema.task.id })
              .from(Database.Schema.task)
              .where(and(eq(Database.Schema.task.parent_id, id), isNull(Database.Schema.task.archived_at)))
              .orderBy(asc(Database.Schema.task.id))
              .for("update")
            yield* transaction
              .update(Database.Schema.task)
              .set({ archived_at: sql`now()`, updated_at: sql`now()` })
              .where(inArray(Database.Schema.task.id, [id, ...subtasks.map((subtask) => subtask.id)]))
            yield* Effect.forEach([{ id }, ...subtasks], (archived) =>
              TaskTrail.record(transaction, { id: archived.id, organizationId: row.task.organization_id }, actor, [
                { _tag: "archived" },
              ]),
            )
            return {
              task: yield* reread(transaction, actor, id),
              archived: [id, ...subtasks.map((subtask) => subtask.id)],
            }
          }),
        )
        yield* Effect.forEach(archived.archived, cards.refresh, { discard: true })
        return archived.task
      }),
      assign: Effect.fn("Task.assign")(function* (actor: Actor.Info, id: Task.ID, input: Task.AssignInput) {
        return (yield* handOff(actor, id, input)).task
      }),
      handOff,
      start: Effect.fn("Task.start")(function* (actor: Actor.Info, id: Task.ID, input: Task.StartInput) {
        const started = yield* launch(actor, id, input.mode).pipe(
          Effect.catchTags({ BrainUnavailable: Effect.die, BrainRejectedError: Effect.die }),
        )
        yield* cards.refresh(id)
        return started
      }),
      startOnce: Effect.fn("Task.startOnce")(function* (actor: Actor.Info, id: Task.ID) {
        const started = yield* launch(actor, id, "new", undefined, { once: true }).pipe(
          Effect.catchTags({ BrainUnavailable: Effect.die, BrainRejectedError: Effect.die }),
        )
        yield* cards.refresh(id)
        return started
      }),
      review: Effect.fn("Task.review")(function* (actor: Actor.Info, id: Task.ID, input: Task.ReviewInput) {
        const decided = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const row = yield* TaskQueries.lockForWrite(
              transaction,
              access,
              actor,
              eq(Database.Schema.task.id, id),
              actions.review,
            )
            if (!input.humanReview) {
              const review = yield* decide(transaction, row, actor, input)
              return { requested: false, decided: row.task.agent_id ? Option.some(review) : Option.none() }
            }
            if (closed.has(row.task.status))
              return yield* new Primitive.Conflict({ message: "A done or dismissed task needs no review." })
            if (row.task.human_review && row.task.human_review_reason === input.reason)
              return { requested: false, decided: Option.none() }
            yield* transaction
              .update(Database.Schema.task)
              .set({ human_review: true, human_review_reason: input.reason, updated_at: sql`now()` })
              .where(eq(Database.Schema.task.id, id))
            yield* TaskTrail.record(transaction, { id, organizationId: row.task.organization_id }, actor, [
              { _tag: "review_requested", reason: input.reason },
            ])
            return { requested: true, decided: Option.none() }
          }),
        )
        if (input.humanReview && decided.requested)
          yield* notices.review({
            organizationId: actor.organizationId,
            taskId: id,
            reason: input.reason,
            sessionId: actor.agent?.sessionId,
          })
        const start = input.humanReview ? "none" : (input.start ?? reviewStart)
        if (Option.isNone(decided.decided) || start === "none") {
          if (decided.requested || !input.humanReview) yield* cards.refresh(id)
          return yield* read(actor, id)
        }
        const started = yield* launchAfterCommit(actor, id, "continue", decided.decided.value)
        yield* cards.refresh(id)
        return started
      }),
      finish: Effect.fn("Task.finish")(function* (actor: Actor.Info, id: Task.ID, input: Task.FinishInput) {
        const finished = yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const row = yield* TaskQueries.lockForWrite(
              transaction,
              access,
              actor,
              eq(Database.Schema.task.id, id),
              actions.finish,
            )
            if (closed.has(row.task.status))
              return yield* new Primitive.Conflict({ message: "A done or dismissed task cannot finish." })
            if (actor.agent) {
              const factory = yield* TaskFactory.read(transaction, row.task.space_id)
              const named = yield* TaskFactory.agents(transaction, [
                actor.agent.agentId,
                ...factory.agents.map((entry) => entry.agentId),
              ])
              const decided = TaskFactory.finish(factory, {
                from: actor.agent.agentId,
                holder: row.task.agent_id,
                names: new Map([...named.values()].map((agent) => [agent.id, agent.name])),
              })
              if (decided._tag === "conflict") return yield* new Primitive.Conflict({ message: decided.message })
              if (decided._tag === "refuse") return yield* new Primitive.Invalid({ message: decided.message })
            }
            yield* transaction
              .update(Database.Schema.task)
              .set({ agent_id: null, human_review: false, human_review_reason: null, updated_at: sql`now()` })
              .where(eq(Database.Schema.task.id, id))
            yield* TaskTrail.record(transaction, { id, organizationId: row.task.organization_id }, actor, [
              { _tag: "finished", agentId: row.task.agent_id, note: input.note ?? null },
            ])
            return yield* reread(transaction, actor, id)
          }),
        )
        yield* cards.refresh(id)
        return finished
      }),
    })

    // oxlint-disable-next-line ren/no-comments -- A brain that lost its machine twice within half an hour fails its busy chats; for a task run that ends the run, so a person is asked as after an error.
    yield* runner.onInterrupted((interrupted) =>
      interrupted.repeated
        ? Effect.forEach(
            interrupted.sessionIds,
            (sessionId) =>
              service
                .runEnded(sessionId)
                .pipe(
                  Effect.catchCause((cause) =>
                    Effect.logError(`The task run of ${sessionId} could not be checked`, cause),
                  ),
                ),
            { discard: true },
          )
        : Effect.void,
    )
    yield* runner.onStartRejected((sessionId) =>
      startRefused(sessionId).pipe(
        Effect.catchCause((cause) => Effect.logError(`The task of ${sessionId} got no review`, cause)),
      ),
    )
    return service
  }),
)
