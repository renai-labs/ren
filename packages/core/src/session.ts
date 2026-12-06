export * as Session from "./session.js"

import { BrainSettings } from "@ren/brain/settings"
import { Database } from "@ren/db/database"
import { Channel } from "@ren/schema/channel"
import { Session } from "@ren/schema/session"
import { SessionCapabilities } from "@ren/schema/session/capabilities"
import type { PullRequest as PullRequestSchema } from "@ren/schema/pull-request"
import type { SessionLinks } from "@ren/schema/session/links"
import type { SessionPermissions } from "@ren/schema/session/permissions"
import type { SessionUsage } from "@ren/schema/session/usage"
import type { RelayOrigin } from "@ren/schema/relay-origin"
import { SessionMessage } from "@ren/schema/session/message"
import { SessionModel } from "@ren/schema/session/model"
import { Settings as SettingsSchema } from "@ren/schema/settings"
import { Space } from "@ren/schema/space"
import type { Usage } from "@ren/schema/usage"
import {
  and,
  asc,
  type Column,
  count,
  desc,
  eq,
  type GetColumnData,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm"
import type { NonEmptyReadonlyArray } from "effect/Array"
import { Array, Context, DateTime, Duration, Effect, Layer, Option, Result, Schema, Semaphore, Struct } from "effect"
import { Access } from "./access.js"
import { Actor } from "./actor.js"
import { Billing } from "./billing.js"
import { Brains } from "./brains.js"
import { Models } from "./models.js"
import { Primitive } from "./primitive.js"
import { PullRequest } from "./pull-request.js"
import { Settings } from "./settings.js"
import { SessionRunner } from "./session/runner.js"
import { SessionPolicy } from "./session/policy.js"
import { SpaceQueries } from "./space/queries.js"
import { TaskQueries } from "./task/queries.js"
import { OpenCodeStore } from "./session/opencode-store.js"
import { TranscriptCodec } from "./transcript-codec.js"

export const ID = Session.ID
export type ID = Session.ID

export const MessageID = Session.MessageID
export type MessageID = Session.MessageID

export class Busy extends Schema.TaggedError<Busy>()("Session.Busy", { message: Schema.String }) {}

export class PageTooLarge extends Schema.TaggedError<PageTooLarge>()("Session.PageTooLarge", {
  message: Schema.String,
}) {}

type Create = Primitive.Interface<typeof Session.definition>["create"]

export type Interface = Omit<Primitive.Interface<typeof Session.definition>, "create" | "prompt"> & {
  readonly create: (
    ...args: Parameters<Create>
  ) => Effect.Effect<Effect.Success<ReturnType<Create>>, Effect.Error<ReturnType<Create>> | Models.Unavailable>
  readonly prompt: (
    actor: Actor.Info,
    id: Session.ID,
    input: Session.PromptInput,
  ) => Effect.Effect<
    Session.Prompted,
    Primitive.NotFound | Primitive.Forbidden | Primitive.Conflict | Primitive.Invalid
  >
  readonly permissions: (
    actor: Actor.Info,
    id: Session.ID,
    query: { readonly action?: string | undefined; readonly resource?: string | undefined },
  ) => Effect.Effect<SessionPermissions.Info, Primitive.NotFound | Primitive.Invalid>
  readonly access: (
    actor: Actor.Info,
    id: Session.ID,
    options?: { readonly unreachable?: boolean },
  ) => Effect.Effect<Session.ClientAccess, Primitive.NotFound>
  readonly messages: (
    actor: Actor.Info,
    id: Session.ID,
    query: { readonly limit?: number | undefined; readonly cursor?: string | undefined },
  ) => Effect.Effect<SessionMessage.Page, Primitive.NotFound | Primitive.Invalid | Busy | PageTooLarge>
  readonly models: (
    actor: Actor.Info,
    id: Session.ID,
    options?: { readonly spaceId?: Space.ID | undefined },
  ) => Effect.Effect<SessionModel.Choices, Primitive.NotFound>
  readonly links: (actor: Actor.Info, id: Session.ID) => Effect.Effect<SessionLinks.Info, Primitive.NotFound>
  readonly usage: (actor: Actor.Info, id: Session.ID) => Effect.Effect<SessionUsage.Info, Primitive.NotFound>
  readonly pullRequests: (
    actor: Actor.Info,
    id: Session.ID,
  ) => Effect.Effect<ReadonlyArray<PullRequestSchema.Info>, Primitive.NotFound>
  readonly prepare: (actor: Actor.Info, spaceId: Space.ID) => Effect.Effect<void, Primitive.NotFound>
  readonly retry: (
    actor: Actor.Info,
    id: Session.ID,
    message: Session.FirstMessage | undefined,
  ) => Effect.Effect<void, Primitive.NotFound>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Session") {}

const notFound = new Primitive.NotFound({ message: "Session not found." })

const spaceNotFound = new Primitive.NotFound({ message: "Space not found." })

const updatedAt = sql<Date>`coalesce(to_timestamp(${OpenCodeStore.state.updatedAt} / 1000.0), ${Database.Schema.agent_session.created_at})`

const anyOf = <TColumn extends Column>(
  column: TColumn,
  values: ReadonlyArray<GetColumnData<TColumn, "raw">> | undefined,
) => values && inArray(column, values)

const select = (transaction: Database.Transaction, actor: Actor.Info) =>
  transaction
    .select({
      session: Database.Schema.agent_session,
      opencode: OpenCodeStore.state,
      membershipId: SpaceQueries.membership.id,
    })
    .from(Database.Schema.agent_session)
    .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, Database.Schema.agent_session.space_id))
    .leftJoin(OpenCodeStore.chat, OpenCodeStore.join)
    .leftJoin(SpaceQueries.membership, SpaceQueries.membershipOf(actor))

type Row = Effect.Success<ReturnType<typeof select>>[number]

const toInfo = (row: Row): Session.Info => ({
  id: row.session.id,
  spaceId: row.session.space_id,
  createdBy: row.session.created_by,
  agentId: row.session.agent_id,
  origin: row.session.origin,
  harness: row.session.harness,
  title: row.opencode?.title ?? null,
  status: row.opencode?.timeSuspended ? "busy" : "idle",
  capabilities: SessionCapabilities.of(row.session.harness),
  createdAt: DateTime.fromDateUnsafe(row.session.created_at),
  updatedAt: row.opencode
    ? DateTime.makeUnsafe(row.opencode.updatedAt)
    : DateTime.fromDateUnsafe(row.session.created_at),
  archivedAt: row.session.archived_at && DateTime.fromDateUnsafe(row.session.archived_at),
  filesResetAt: row.session.files_reset_at && DateTime.fromDateUnsafe(row.session.files_reset_at),
})

const modelNotFound = new Primitive.NotFound({ message: "Model not found." })

// oxlint-disable-next-line ren/no-comments -- Saved history read limits.
const historyReads = 4

const historyWaiting = 16

const historyWaitsFor = Duration.seconds(2)

const historyReadsWithin = Duration.seconds(5)

const historyMemoryBytes = 48 * 1024 * 1024

const historyPageBytes = 16 * 1024 * 1024

const historyPageSize = 50

const dataUrlChars = 1024

const busy = new Busy({ message: "Ren is reading too much saved history. Ask again in 2 seconds." })

const HistoryCursor = Schema.StringFromBase64Url.pipe(
  Schema.decodeTo(Schema.fromJsonString(Schema.Struct({ seq: Schema.Int, id: Schema.String }))),
)

const cut = (url: string) => (url.startsWith("data:") && url.length > dataUrlChars ? url.slice(0, dataUrlChars) : url)

const cutFiles = (content: NonEmptyReadonlyArray<SessionMessage.ToolContent>) =>
  Array.map(content, (item) => (item.type === "file" ? Struct.evolve(item, { uri: cut }) : item))

const cutTool = (part: SessionMessage.Content): SessionMessage.Content => {
  if (part.type !== "tool") return part
  const state = part.state
  if (state.status === "completed")
    return Struct.evolve(part, { state: () => Struct.evolve(state, { content: cutFiles }) })
  if (state.status !== "error" || !state.content) return part
  const content = state.content
  return Struct.evolve(part, { state: () => Struct.evolve(state, { content: () => cutFiles(content) }) })
}

const cutDataUrls = (message: SessionMessage.Info): SessionMessage.Info => {
  if (message.type === "assistant") return Struct.evolve(message, { content: (content) => content.map(cutTool) })
  if (message.type !== "user" || !message.files) return message
  const files = message.files
  return Struct.evolve(message, { files: () => files.map((file) => Struct.evolve(file, { data: cut })) })
}

const actions = SessionPolicy.actions

const personOf = (user: { readonly name: string; readonly email: string }) =>
  user.name.trim() ? `${user.name.trim()} (${user.email})` : user.email

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const memberOf = (actor: Actor.Info) =>
      Actor.memberOf(database.db, actor).pipe(Effect.catchTag("Primitive.Forbidden", () => Effect.fail(notFound)))
    const access = yield* Access.Service
    const sessions = yield* SessionRunner.Service
    const brain = yield* Brains.Service
    const catalog = yield* Models.Service
    const codecs = yield* TranscriptCodec.Registry
    const pulls = yield* PullRequest.Service
    const billing = yield* Billing.Service
    const settings = yield* Settings.Service
    const historyAdmitted = yield* Semaphore.make(historyReads + historyWaiting)
    const historyReading = yield* Semaphore.make(historyReads)
    const historyMemory = yield* Semaphore.make(historyMemoryBytes)

    const choices = (actor: Actor.Info) =>
      catalog.catalog(actor.organizationId).pipe(
        Effect.map((found) =>
          found.endpoints.flatMap((endpoint) =>
            endpoint.models
              .filter((model) => model.type === "chat")
              .map((model): SessionModel.Choice => {
                const row = {
                  id: model.id,
                  providerID: endpoint.id,
                  name: model.name ?? model.id,
                  variants: (model.efforts ?? []).map((effort) => ({ id: effort })),
                }
                return Object.assign(row, SessionModel.listed(endpoint, model))
              }),
          ),
        ),
      )

    const visibleTo = (actor: Actor.Info, action: string) =>
      and(
        eq(Database.Schema.space.organization_id, actor.organizationId),
        isNull(Database.Schema.space.archived_at),
        isNull(Database.Schema.agent_session.parent_id),
        Access.where(access.plan(actor, action), SpaceQueries.where),
      )

    const find = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      actor: Actor.Info,
      where: SQL | undefined,
      action: string = actions.get,
    ) {
      const row = (yield* select(transaction, actor).where(and(visibleTo(actor, action), where))).at(0)
      if (!row) return yield* notFound
      return row
    })

    const visibleSpace = Effect.fnUntraced(function* (actor: Actor.Info, spaceId: Space.ID) {
      const space = yield* database.transaction((transaction) =>
        transaction
          .select({ id: Database.Schema.space.id, membershipId: SpaceQueries.membership.id })
          .from(Database.Schema.space)
          .leftJoin(SpaceQueries.membership, SpaceQueries.membershipOf(actor))
          .where(
            and(
              eq(Database.Schema.space.id, spaceId),
              eq(Database.Schema.space.organization_id, actor.organizationId),
              isNull(Database.Schema.space.archived_at),
            ),
          ),
      )
      const found = space.at(0)
      if (
        !found ||
        !access.isAllowed({ actor, action: actions.create, resource: SessionPolicy.resource(found.membershipId) })
      )
        return yield* spaceNotFound
    })

    const read = (actor: Actor.Info, id: Session.ID, action: string = actions.get) =>
      database.transaction((transaction) => find(transaction, actor, eq(Database.Schema.agent_session.id, id), action))

    const history = Effect.fnUntraced(function* (
      actor: Actor.Info,
      id: Session.ID,
      query: { readonly limit?: number | undefined; readonly cursor?: string | undefined },
    ) {
      const row = yield* read(actor, id)
      const before = query.cursor
        ? yield* Schema.decodeUnknownEffect(HistoryCursor)(query.cursor).pipe(
            Effect.mapError(() => new Primitive.Invalid({ message: "The cursor is not valid.", field: "cursor" })),
          )
        : undefined
      const limit = query.limit ?? historyPageSize
      return yield* database
        .transaction((transaction) =>
          Effect.gen(function* () {
            const found = yield* OpenCodeStore.history(transaction, id, {
              before,
              revertMessageId: row.session.revert_message_id,
              limit: limit + 1,
            })
            const page = found.slice(0, limit)
            const bytes = page.reduce((sum, each) => sum + each.bytes, 0)
            if (bytes > historyPageBytes)
              return yield* new PageTooLarge({
                message: `This page of saved history is ${bytes} bytes, over the ${historyPageBytes} byte limit. Ask for fewer messages.`,
              })
            const items = yield* OpenCodeStore.messagesOf(
              transaction,
              id,
              page.map((each) => each.id),
            ).pipe(
              Effect.flatMap((rows) => codecs.get(row.session.harness).messages(rows, row.session.harness_version)),
              historyMemory.withPermitsIfAvailable(bytes),
            )
            if (Option.isNone(items)) return yield* busy
            const last = page.at(-1)
            return {
              items: items.value.map(cutDataUrls),
              cursor: found.length > limit && last ? { next: Schema.encodeSync(HistoryCursor)(last) } : {},
            }
          }),
        )
        .pipe(Effect.timeoutOrElse({ duration: historyReadsWithin, orElse: () => Effect.fail(busy) }))
    })

    // oxlint-disable-next-line ren/no-comments -- The sending chat's title stays in its own space: a chat in another space, such as a personal one, is named by its ID only.
    const relayOf = Effect.fnUntraced(function* (actor: Actor.AgentInfo, targetSpaceId: string) {
      const found = (yield* database.db
        .select({
          title: OpenCodeStore.state.title,
          agent: Database.Schema.agent.name,
          name: Database.Schema.user.name,
          email: Database.Schema.user.email,
        })
        .from(Database.Schema.user)
        .innerJoin(Database.Schema.agent, eq(Database.Schema.agent.id, actor.agent.agentId))
        .leftJoin(OpenCodeStore.chat, eq(OpenCodeStore.chat.session_id, actor.agent.sessionId))
        .where(eq(Database.Schema.user.id, actor.userId))
        .pipe(Effect.orDie)).at(0)
      if (!found)
        return yield* Effect.die(new Error(`The caller of chat ${actor.agent.sessionId} has no user or agent`))
      return {
        fromSessionId: actor.agent.sessionId,
        fromTitle: actor.agent.spaceId === targetSpaceId ? found.title : null,
        agent: found.agent,
        person: personOf(found),
      } satisfies RelayOrigin.Info
    })

    const rootOf = Effect.fnUntraced(function* (actor: Actor.Info, id: Session.ID) {
      const session = (yield* database.db
        .select({ rootId: Database.Schema.agent_session.root_id })
        .from(Database.Schema.agent_session)
        .where(
          and(
            eq(Database.Schema.agent_session.id, id),
            eq(Database.Schema.agent_session.organization_id, actor.organizationId),
          ),
        )
        .pipe(Effect.orDie)).at(0)
      if (!session) return yield* notFound
      yield* read(actor, session.rootId)
      return session.rootId
    })

    const linked = Effect.fnUntraced(function* (actor: Actor.Info, id: Session.ID) {
      yield* rootOf(actor, id)
      return yield* database.transaction((transaction) =>
        Effect.gen(function* () {
          const tasks = yield* TaskQueries.select(transaction, actor)
            .where(
              and(
                TaskQueries.visibleTo(access, actor),
                or(
                  eq(Database.Schema.task.created_by_session_id, id),
                  inArray(
                    Database.Schema.task.id,
                    transaction
                      .select({ id: Database.Schema.task_session.task_id })
                      .from(Database.Schema.task_session)
                      .where(eq(Database.Schema.task_session.session_id, id)),
                  ),
                ),
              ),
            )
            .orderBy(asc(Database.Schema.task.created_at), asc(Database.Schema.task.number))
          const links =
            tasks.length === 0
              ? []
              : yield* transaction
                  .select({
                    kind: Database.Schema.task_link.kind,
                    key: Database.Schema.task_link.key,
                    url: Database.Schema.task_link.url,
                  })
                  .from(Database.Schema.task_link)
                  .innerJoin(Database.Schema.task, eq(Database.Schema.task.id, Database.Schema.task_link.task_id))
                  .where(
                    inArray(
                      Database.Schema.task_link.task_id,
                      tasks.map((row) => row.task.id),
                    ),
                  )
                  .orderBy(
                    asc(Database.Schema.task.created_at),
                    asc(Database.Schema.task.number),
                    asc(Database.Schema.task_link.created_at),
                    asc(Database.Schema.task_link.id),
                  )
          const thread = Database.Schema.intake_thread
          const threads = yield* transaction
            .select({
              origin: thread.origin,
              url: sql<string | null>`${thread.channel_state} ->> 'url'`,
              place: sql<string | null>`${thread.channel_state} ->> 'placeName'`,
            })
            .from(thread)
            .where(and(eq(thread.current_session_id, id), eq(thread.organization_id, actor.organizationId)))
            .orderBy(asc(thread.created_at), asc(thread.id))
          return { tasks, links: Array.dedupeWith(links, (a, b) => a.kind === b.kind && a.key === b.key), threads }
        }),
      )
    })

    return Service.of({
      list: Effect.fn("Session.list")(function* (actor: Actor.Info, input: Session.ListInput) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const time =
              input.orderBy === "created" ? sql<Date>`${Database.Schema.agent_session.created_at}` : updatedAt
            const where = and(
              visibleTo(actor, actions.list),
              anyOf(Database.Schema.agent_session.space_id, input.spaceId),
              anyOf(
                Database.Schema.agent_session.created_by,
                input.createdBy ?? (input.spaceId ? undefined : [actor.userId]),
              ),
              anyOf(Database.Schema.agent_session.agent_id, input.agentId),
              anyOf(Database.Schema.agent_session.origin, input.origin),
              input.status && (input.status === "busy" ? isNotNull : isNull)(OpenCodeStore.state.timeSuspended),
              OpenCodeStore.search(input.search),
              (input.archived ? isNotNull : isNull)(Database.Schema.agent_session.archived_at),
              input.from && gte(time, DateTime.toDateUtc(input.from)),
              input.to && lt(time, DateTime.toDateUtc(input.to)),
            )
            const rows = yield* select(transaction, actor)
              .where(where)
              .orderBy(desc(time), desc(Database.Schema.agent_session.id))
              .limit(input.pageSize)
              .offset((input.page - 1) * input.pageSize)
            const totals = yield* transaction
              .select({ total: count() })
              .from(select(transaction, actor).where(where).as("listed"))
            return {
              items: rows.map(toInfo),
              page: input.page,
              pageSize: input.pageSize,
              total: totals.at(0)?.total ?? 0,
            }
          }),
        )
      }),
      get: Effect.fn("Session.get")(function* (actor: Actor.Info, idOrSlug: string) {
        if (!Schema.is(Session.ID)(idOrSlug)) return yield* notFound
        return toInfo(yield* read(actor, idOrSlug))
      }),
      create: Effect.fn("Session.create")(function* (actor: Actor.Info, input: Session.CreateInput) {
        yield* visibleSpace(actor, input.spaceId)
        const model = input.model
        if (
          model &&
          !(yield* choices(actor)).some(
            (item) =>
              item.id === model.id &&
              item.providerID === model.providerID &&
              (!model.variant || item.variants.some((variant) => variant.id === model.variant)),
          )
        )
          return yield* modelNotFound
        const start: Omit<Session.StartInput, "hand"> = {
          sessionId: input.id,
          harness: "opencode",
          interactive: true,
          ...(input.defaultModels && { defaultModels: input.defaultModels }),
          ...(model && {
            model: {
              endpointId: model.providerID,
              modelId: model.id,
              ...(model.variant && { variant: model.variant }),
            },
          }),
          ...(input.message && {
            initialMessage: {
              messageId: Session.MessageID.make(input.message.id),
              prompt: { text: input.message.text, ...(input.message.files && { files: input.message.files }) },
              sender: { userId: actor.userId, memberId: yield* memberOf(actor) },
            },
          }),
        }
        yield* sessions
          .create(
            { organizationId: actor.organizationId, spaceId: input.spaceId, createdBy: actor.userId, origin: "chat" },
            start,
            input.agentId ? { agentId: input.agentId } : {},
          )
          .pipe(
            Effect.catchTag("SessionRunner.AlreadyExists", () =>
              Effect.gen(function* () {
                const existing = yield* sessions.get(input.id).pipe(Effect.orDie)
                if (existing.createdBy !== actor.userId || existing.spaceId !== input.spaceId)
                  return yield* new Primitive.Conflict({ message: "A session with this ID already exists." })
                const stored = yield* Schema.decodeUnknownEffect(Session.StartInput)(
                  (yield* read(actor, input.id)).session.start_input ?? { sessionId: input.id, harness: "opencode" },
                ).pipe(Effect.orDie)
                return yield* brain.start(
                  { ...start, hand: stored.hand },
                  {
                    organizationId: actor.organizationId,
                    spaceId: input.spaceId,
                    brainId: existing.brainId,
                  },
                )
              }),
            ),
            Effect.catchTags({
              BrainRejectedError: Effect.die,
              "SessionRunner.NotFound": Effect.die,
              "SessionRunner.AgentNotFound": (error) => Effect.fail(new Primitive.NotFound({ message: error.message })),
            }),
          )
        return toInfo(yield* read(actor, input.id))
      }),
      archive: Effect.fn("Session.archive")(function* (actor: Actor.Info, id: Session.ID) {
        return yield* database.transaction((transaction) =>
          Effect.gen(function* () {
            const row = yield* find(transaction, actor, eq(Database.Schema.agent_session.id, id))
            if (
              !access.isAllowed({ actor, action: actions.archive, resource: SessionPolicy.resource(row.membershipId) })
            )
              return yield* new Primitive.Forbidden({ message: "You cannot archive this chat." })
            if (row.session.archived_at) return toInfo(row)
            yield* transaction
              .update(Database.Schema.agent_session)
              .set({ archived_at: sql`now()` })
              .where(eq(Database.Schema.agent_session.id, id))
            return toInfo(yield* find(transaction, actor, eq(Database.Schema.agent_session.id, id)))
          }),
        )
      }),
      messages: Effect.fn("Session.messages")(function* (actor, id, query) {
        const admitted = yield* Effect.uninterruptibleMask((restore) =>
          restore(
            historyReading
              .take(1)
              .pipe(Effect.timeoutOrElse({ duration: historyWaitsFor, orElse: () => Effect.fail(busy) })),
          ).pipe(Effect.andThen(restore(history(actor, id, query)).pipe(Effect.ensuring(historyReading.release(1))))),
        ).pipe(historyAdmitted.withPermitsIfAvailable(1))
        if (Option.isNone(admitted)) return yield* busy
        return admitted.value
      }),
      models: Effect.fn("Session.models")(function* (actor, _id, options) {
        const spaceId = options?.spaceId
        if (spaceId) yield* visibleSpace(actor, spaceId)
        const listed = yield* choices(actor).pipe(Effect.orDie)
        const settings = Database.Schema.settings
        const agent = Database.Schema.agent
        const rows = yield* database.db
          .select({ ownerId: settings.owner_id, settings: settings.settings })
          .from(settings)
          .where(
            inArray(settings.owner_id, [Database.Schema.renOwner, actor.organizationId, ...(spaceId ? [spaceId] : [])]),
          )
          .pipe(Effect.orDie)
        const primary = (yield* database.db
          .select({ name: agent.name, settings: settings.settings })
          .from(agent)
          .leftJoin(settings, eq(settings.owner_id, agent.id))
          .where(and(isNull(agent.organization_id), isNull(agent.archived_at), eq(agent.is_subagent, false)))
          .orderBy(asc(agent.name))
          .limit(1)
          .pipe(Effect.orDie)).at(0)
        const decode = (stored: unknown) => Schema.decodeUnknownEffect(SettingsSchema.Info)(stored).pipe(Effect.orDie)
        const layer = (ownerId: string | undefined) => {
          const row = rows.find((each) => each.ownerId === ownerId)
          return row
            ? Effect.map(decode(row.settings), (decoded) => ({ hash: null, settings: decoded }))
            : Effect.succeed({ hash: null })
        }
        const resolved = BrainSettings.resolve(
          {
            ren: yield* layer(Database.Schema.renOwner),
            organization: yield* layer(actor.organizationId),
            space: yield* layer(spaceId),
            agents: primary
              ? [
                  {
                    name: primary.name,
                    description: null,
                    isSubagent: false,
                    hash: "",
                    settings: yield* decode(primary.settings ?? {}),
                  },
                ]
              : [],
          },
          { agent: null, model: Option.none() },
          (model) =>
            Option.map(
              Option.fromUndefinedOr(
                listed.find((item) => item.providerID === model.endpointId && item.id === model.modelId),
              ),
              (item) => ({ variants: item.variants.map((variant) => variant.id) }),
            ),
        )
        if (Result.isFailure(resolved)) return { models: listed }
        const model = resolved.success.primary.model
        return {
          models: listed,
          default: {
            id: model.modelId,
            providerID: model.endpointId,
            ...(model.variant && { variant: model.variant }),
          },
        }
      }),
      links: Effect.fn("Session.links")(function* (actor: Actor.Info, id: Session.ID) {
        const found = yield* linked(actor, id)
        return {
          tasks: found.tasks.map((row) => ({
            id: row.task.id,
            identifier: `${row.prefix}-${row.task.number}`,
            title: row.task.title,
            status: row.task.status,
          })),
          pullRequests: found.links.flatMap((link) =>
            link.kind === "github_pr"
              ? [{ url: link.url, number: Number(link.key.slice(link.key.lastIndexOf("#") + 1)) }]
              : [],
          ),
          issues: found.links.flatMap((link) =>
            link.kind === "github_issue" || link.kind === "linear_issue" ? [{ kind: link.kind, url: link.url }] : [],
          ),
          threads: found.threads.flatMap((thread) =>
            thread.url && Schema.is(Channel.Provider)(thread.origin)
              ? [{ provider: thread.origin, url: thread.url, place: thread.place }]
              : [],
          ),
        }
      }),
      usage: Effect.fn("Session.usage")(function* (actor: Actor.Info, id: Session.ID) {
        const root = yield* rootOf(actor, id)
        const events = Database.Schema.usage_event
        const rows = yield* database.db
          .select({ type: events.type, cost: sql`coalesce(sum(${events.cost_micro_usd}), 0)`.mapWith(Number) })
          .from(events)
          .where(
            and(eq(events.organization, actor.organizationId), eq(events.root_session, root), eq(events.payer, "ren")),
          )
          .groupBy(events.type)
          .pipe(Effect.orDie)
        const cost = (type: Usage.Event["type"]) => rows.find((row) => row.type === type)?.cost ?? 0
        const priced = yield* billing.price(actor.organizationId, {
          models: cost("model.call"),
          tools: cost("api.call"),
        })
        return {
          total: priced.models + priced.tools,
          models: priced.models,
          tools: priced.tools,
          currency: "usd" as const,
          source: priced.source,
        }
      }),
      pullRequests: Effect.fn("Session.pullRequests")(function* (actor: Actor.Info, id: Session.ID) {
        const found = yield* linked(actor, id)
        return yield* pulls.read(
          actor.organizationId,
          found.links.filter((link) => link.kind === "github_pr").map((link) => link.url),
        )
      }),
      prepare: Effect.fn("Session.prepare")(function* (actor: Actor.Info, spaceId: Space.ID) {
        yield* visibleSpace(actor, spaceId)
        yield* brain.prepare(spaceId)
      }),
      retry: Effect.fn("Session.retry")(function* (
        actor: Actor.Info,
        id: Session.ID,
        message: Session.FirstMessage | undefined,
      ) {
        const row = yield* read(actor, id, actions.retry)
        yield* brain.retry(id)
        // oxlint-disable-next-line ren/no-comments -- A chat that never reached its brain starts again; without a message, with the first message it was created with.
        if (row.opencode) return
        const start = yield* Schema.decodeUnknownEffect(Session.StartInput)(
          row.session.start_input ?? { sessionId: id, harness: row.session.harness },
        ).pipe(Effect.orDie)
        yield* brain
          .start(
            message
              ? {
                  ...start,
                  initialMessage: {
                    messageId: Session.MessageID.make(message.id),
                    prompt: { text: message.text, ...(message.files && { files: message.files }) },
                    sender: { userId: actor.userId, memberId: yield* memberOf(actor) },
                  },
                }
              : start,
            { organizationId: actor.organizationId, spaceId: row.session.space_id, brainId: row.session.brain_id },
          )
          .pipe(Effect.catchTag("BrainRejectedError", Effect.die))
      }),
      access: Effect.fn("Session.access")(function* (
        actor: Actor.Info,
        id: Session.ID,
        options: { readonly unreachable?: boolean } = {},
      ) {
        yield* read(actor, id, actions.access)
        const user = (yield* database.transaction((transaction) =>
          transaction
            .select({ name: Database.Schema.user.name, email: Database.Schema.user.email })
            .from(Database.Schema.user)
            .where(eq(Database.Schema.user.id, actor.userId)),
        )).at(0)
        return yield* brain.access(
          id,
          { userId: actor.userId, memberId: yield* memberOf(actor), ...(user && { name: personOf(user) }) },
          options,
        )
      }),
      prompt: Effect.fn("Session.prompt")(function* (actor: Actor.Info, id: Session.ID, input: Session.PromptInput) {
        if (actor.agent?.sessionId === id)
          return yield* new Primitive.Invalid({
            message: "This is the chat you are in. Send the message to another chat.",
            field: "id",
          })
        const row = yield* read(actor, id)
        if (!access.isAllowed({ actor, action: actions.prompt, resource: SessionPolicy.resource(row.membershipId) }))
          return yield* new Primitive.Forbidden({ message: "You cannot send messages in this chat." })
        if (row.session.archived_at)
          return yield* new Primitive.Conflict({ message: "The chat is archived. Send the message to a chat in use." })
        const relay = actor.agent && (yield* relayOf({ ...actor, agent: actor.agent }, row.session.space_id))
        const messageId = SessionMessage.ID.create()
        yield* sessions
          .send({
            sessionId: id,
            messageId: Session.MessageID.make(messageId),
            prompt: { text: input.text },
            delivery: input.delivery,
            sender: { userId: actor.userId, memberId: yield* memberOf(actor) },
            ...(relay && { relay }),
          })
          .pipe(
            Effect.catchTags({
              "SessionRunner.NotFound": () => Effect.fail(notFound),
              BrainUnavailable: Effect.die,
              BrainRejectedError: (error) => Effect.fail(new Primitive.Conflict({ message: error.message })),
            }),
          )
        return { messageId }
      }),
      permissions: Effect.fn("Session.permissions")(function* (
        actor: Actor.Info,
        id: Session.ID,
        query: { readonly action?: string | undefined; readonly resource?: string | undefined },
      ) {
        if (Boolean(query.action) !== Boolean(query.resource))
          return yield* new Primitive.Invalid({
            message: "Pass both action and resource to check one request, or neither.",
            field: query.action ? "resource" : "action",
          })
        const row = yield* read(actor, id, actions.permissions)
        const pulled = yield* settings.pull(row.session.brain_id).pipe(Effect.orDie)
        const named = pulled.chats.find((chat) => chat.id === id)?.agent
        const primaries = pulled.layers.agents.filter((agent) => !agent.isSubagent)
        const agent = primaries.find((each) => each.name === named) ?? primaries.at(0)
        if (!agent) return yield* new Primitive.NotFound({ message: "The chat has no agent." })
        const rules: ReadonlyArray<SessionPermissions.Rule> = [
          ...(["ren", "organization", "space"] as const).flatMap((level) =>
            (pulled.layers[level].settings?.permissions ?? []).map((rule) => ({ ...rule, level })),
          ),
          ...agent.settings.permissions.map((rule) => ({ ...rule, level: "agent" as const })),
        ]
        const interactive = (yield* Schema.decodeUnknownEffect(Session.StartInput)(
          row.session.start_input ?? { sessionId: id, harness: row.session.harness },
        ).pipe(Effect.orDie)).interactive
        const asked = query.action && query.resource ? { action: query.action, resource: query.resource } : undefined
        return {
          agent: agent.name,
          interactive,
          rules,
          note: [
            "The strictest rule that matches a request wins: deny over ask over allow. A request that no rule matches is allowed. Each level only adds ask and deny rules, so no level loosens another.",
            interactive
              ? "Ask waits until a person in this chat approves; their “Always allow” skips the same ask for the rest of the chat."
              : "Nobody can approve a request in this chat, so ask works like deny here.",
          ].join(" "),
          ...(asked && {
            decision: {
              ...asked,
              effect: BrainSettings.evaluate(
                { permissions: rules },
                { action: asked.action, resources: [asked.resource] },
                { interactive, denied: [] },
              ).effect,
              rules: BrainSettings.matching(rules, { action: asked.action, resources: [asked.resource] }),
            },
          }),
        }
      }),
    })
  }),
).pipe(Layer.provide(Settings.layer))
