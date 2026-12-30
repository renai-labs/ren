export * as SessionRunner from "./runner.js"

import { Observability } from "@ren/schema/observability"
import { Database } from "@ren/db/database"
import type { Agent } from "@ren/schema/agent"
import type { Auth } from "@ren/schema/auth"
import type { Brain } from "@ren/schema/brain"
import { Session } from "@ren/schema/session"
import type { SessionHand } from "@ren/schema/session-hand"
import type { Space } from "@ren/schema/space"
import { and, eq, isNull, sql } from "drizzle-orm"
import { Context, DateTime, Effect, Layer, Schema, Struct } from "effect"
import { AgentQueries } from "../agent/queries.js"
import { BrainHost } from "../brain-host.js"
import { Brains } from "../brains.js"
import { BrainRegistry } from "../brain-registry.js"
import type { Primitive } from "../primitive.js"
import { SessionHands } from "../session-hands.js"
import { OpenCodeStore } from "./opencode-store.js"

export class NotFound extends Schema.TaggedError<NotFound>()("SessionRunner.NotFound", { message: Schema.String }) {}

export class AgentNotFound extends Schema.TaggedError<AgentNotFound>()("SessionRunner.AgentNotFound", {
  message: Schema.String,
}) {}

export class AlreadyExists extends Schema.TaggedError<AlreadyExists>()("SessionRunner.AlreadyExists", {
  message: Schema.String,
}) {}

export interface Owner {
  readonly organizationId: Auth.OrganizationID
  readonly spaceId: Space.ID
  readonly createdBy: Auth.UserID
  readonly origin: Session.Origin
}

export interface Info extends Owner {
  readonly id: Session.ID
  readonly rootId: Session.ID
  readonly brainId: Brain.ID
  readonly parentId: Session.ID | null
  readonly harness: Session.Harness
  readonly title: string | null
  readonly status: "idle" | "busy"
  readonly outcome: string | null
  readonly createdAt: DateTime.Utc
  readonly updatedAt: DateTime.Utc | null
}

type CreateError = AlreadyExists | Primitive.Conflict | NotFound | AgentNotFound | Brains.BrainRejectedError

export interface Interface {
  readonly create: (
    owner: Owner,
    input: Session.StartInput,
    options?: { readonly agentId?: Agent.ID },
  ) => Effect.Effect<void, CreateError>
  // oxlint-disable-next-line ren/no-comments -- A chat that a person starts, on the hand that they picked. Ren refuses a hand that the space cannot use now.
  readonly createOn: (
    owner: Owner,
    input: Session.StartInput,
    options: { readonly agentId?: Agent.ID; readonly hand: SessionHand.Choice },
  ) => Effect.Effect<void, CreateError | Primitive.Forbidden | Primitive.Invalid>
  readonly send: (
    input: Session.SendInput,
  ) => Effect.Effect<Session.Accepted, NotFound | BrainHost.BrainUnavailable | Brains.BrainRejectedError>
  readonly get: (sessionId: Session.ID) => Effect.Effect<Info, NotFound>
  readonly startedWith: (sessionId: Session.ID, messageId: Session.MessageID) => Effect.Effect<boolean>
  // oxlint-disable-next-line ren/no-comments -- A started chat whose start the brain refused later; create returns before the brain starts.
  readonly onStartRejected: (listener: (sessionId: Session.ID) => Effect.Effect<void>) => Effect.Effect<void>
  readonly onInterrupted: Brains.Interface["onInterrupted"]
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SessionRunner") {}

const notFound = new NotFound({ message: "Session not found." })

const alreadyExists = new AlreadyExists({ message: "A session with this ID already exists." })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const brain = yield* Brains.Service
    const registry = yield* BrainRegistry.Service
    const hands = yield* SessionHands.Service

    const create = Effect.fnUntraced(function* (
      owner: Owner,
      input: Session.StartInput,
      options: { readonly agentId?: Agent.ID; readonly hand?: SessionHand.Choice } = {},
    ) {
      const space = yield* database.db
        .select({ id: Database.Schema.space.id })
        .from(Database.Schema.space)
        .where(eq(Database.Schema.space.id, owner.spaceId))
        .pipe(Effect.orDie)
      if (space.length === 0) return yield* new NotFound({ message: "Space not found." })
      const startInput = yield* Schema.encodeEffect(Session.StartInput)(input).pipe(Effect.orDie)
      // oxlint-disable-next-line ren/no-comments -- One transaction, so a chat that is not created leaves no brain and no machine.
      const brainId = yield* database.transaction((transaction) =>
        Effect.gen(function* () {
          const assigned = yield* registry.assign(transaction, { ...owner, sessionId: input.sessionId })
          if (
            options.agentId &&
            (yield* transaction
              .select({ id: Database.Schema.agent.id })
              .from(Database.Schema.agent)
              .where(
                and(
                  eq(Database.Schema.agent.id, options.agentId),
                  eq(Database.Schema.agent.organization_id, owner.organizationId),
                  eq(Database.Schema.agent.is_subagent, false),
                  isNull(Database.Schema.agent.archived_at),
                  AgentQueries.isInSpace(owner.spaceId),
                ),
              )
              .for("share")).length === 0
          )
            return yield* new AgentNotFound({ message: "Agent not found." })
          const made = yield* transaction
            .insert(Database.Schema.agent_session)
            .values({
              id: input.sessionId,
              organization_id: owner.organizationId,
              space_id: owner.spaceId,
              created_by: owner.createdBy,
              origin: owner.origin,
              root_id: input.sessionId,
              brain_id: assigned,
              harness: input.harness,
              agent_id: options.agentId,
              start_input: startInput,
              started_at: null,
            })
            .onConflictDoNothing()
            .returning({ id: Database.Schema.agent_session.id })
          if (made.length === 0) return yield* alreadyExists
          yield* hands.start(transaction, { ...owner, sessionId: input.sessionId }, options.hand)
          return assigned
        }),
      )
      yield* brain.start(input, { ...owner, brainId })
    })

    return Service.of({
      create: Effect.fn("SessionRunner.create")((owner, input, options = {}) =>
        create(owner, input, options).pipe(Effect.catchTag(["Primitive.Forbidden", "Primitive.Invalid"], Effect.die)),
      ),
      createOn: Effect.fn("SessionRunner.createOn")((owner, input, options) => create(owner, input, options)),
      send: Effect.fn("SessionRunner.send")(function* (input: Session.SendInput) {
        yield* Effect.annotateCurrentSpan("ren.session.id", input.sessionId)
        const row = (yield* database.transaction((transaction) =>
          transaction
            .select({
              organizationId: Database.Schema.agent_session.organization_id,
              spaceId: Database.Schema.agent_session.space_id,
              brainId: Database.Schema.agent_session.brain_id,
              startInput: Database.Schema.agent_session.start_input,
            })
            .from(Database.Schema.agent_session)
            .where(eq(Database.Schema.agent_session.id, input.sessionId)),
        )).at(0)
        if (!row) return yield* notFound
        return yield* brain.send(input).pipe(
          Effect.catchTag("SessionNotStartedError", (error) =>
            Effect.gen(function* () {
              if (!row.startInput)
                return yield* Effect.die(
                  new Error(`Session ${input.sessionId} is not started on its host and has no start input`, {
                    cause: error,
                  }),
                )
              const start = yield* Schema.decodeEffect(Session.StartInput)(row.startInput).pipe(Effect.orDie)
              yield* brain.start(
                {
                  ...start,
                  initialMessage: Struct.omit(input, ["sessionId", "delivery"]),
                },
                row,
              )
              return { messageId: input.messageId }
            }),
          ),
        )
      }, Observability.Trace.chatSend),
      onStartRejected: brain.onStartRejected,
      onInterrupted: brain.onInterrupted,
      startedWith: Effect.fn("SessionRunner.startedWith")(function* (
        sessionId: Session.ID,
        messageId: Session.MessageID,
      ) {
        const found = yield* database.db
          .select({ id: Database.Schema.agent_session.id })
          .from(Database.Schema.agent_session)
          .where(
            and(
              eq(Database.Schema.agent_session.id, sessionId),
              sql`${Database.Schema.agent_session.start_input} -> 'initialMessage' ->> 'messageId' = ${messageId}`,
            ),
          )
          .pipe(Effect.orDie)
        return found.length > 0
      }),
      get: Effect.fn("SessionRunner.get")(function* (sessionId: Session.ID) {
        const row = (yield* database.transaction((transaction) =>
          transaction
            .select({ session: Database.Schema.agent_session, opencode: OpenCodeStore.state })
            .from(Database.Schema.agent_session)
            .innerJoin(
              Database.Schema.brain,
              and(
                eq(Database.Schema.brain.id, Database.Schema.agent_session.brain_id),
                eq(Database.Schema.brain.organization_id, Database.Schema.agent_session.organization_id),
                eq(Database.Schema.brain.space_id, Database.Schema.agent_session.space_id),
              ),
            )
            .leftJoin(OpenCodeStore.chat, OpenCodeStore.join)
            .where(eq(Database.Schema.agent_session.id, sessionId)),
        )).at(0)
        if (!row) return yield* notFound
        return {
          id: row.session.id,
          organizationId: row.session.organization_id,
          spaceId: row.session.space_id,
          createdBy: row.session.created_by,
          origin: row.session.origin,
          rootId: row.session.root_id,
          brainId: row.session.brain_id,
          harness: row.session.harness,
          parentId: row.session.parent_id,
          title: row.opencode?.title ?? null,
          status: row.opencode?.timeSuspended ? "busy" : "idle",
          outcome: row.opencode?.outcome ?? null,
          createdAt: DateTime.fromDateUnsafe(row.session.created_at),
          updatedAt: row.opencode ? DateTime.makeUnsafe(row.opencode.updatedAt) : null,
        } satisfies Info
      }),
    })
  }),
).pipe(Layer.provide(SessionHands.layer))
