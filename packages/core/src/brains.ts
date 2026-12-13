export * as Brains from "./brains.js"

import { Observability } from "@ren/schema/observability"
import { Database } from "@ren/db/database"
import type { StartBody, Synced } from "@ren/host-api/brain-api"
import {
  BrainRejectedError,
  EnvironmentNotFoundError,
  EnvironmentStartingError,
  EnvironmentUnavailableError,
  ForbiddenError,
  GenerationRetiredError,
  ModelsNotConfiguredError,
  ModelsUnavailableError,
  type SessionNotStartedError,
  SyncUnavailableError,
  UnauthorizedError,
} from "@ren/host-api/errors"
import type { Host } from "@ren/host-api/host"
import {
  CurrentHost,
  HostAuthentication,
  type PullApps,
  type PullChat,
  type PullReply,
  type PullRequest,
} from "@ren/host-api/ren-host-api"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import type { Hand } from "@ren/schema/hand"
import { Session } from "@ren/schema/session"
import { Space } from "@ren/schema/space"
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm"
import { Cause, Clock, Context, DateTime, Effect, Layer, Option, Redacted, Ref, Schedule, Schema, Struct } from "effect"
import { HttpClientError } from "effect/http"
import { WorkflowEngine } from "effect/workflow"
import { Access } from "./access.js"
import { AppResolve } from "./app/resolve.js"
import { BrainClient } from "./brain-client.js"
import { CredentialEnv } from "./credential-env.js"
import { BrainHost } from "./brain-host.js"
import { BrainRegistry } from "./brain-registry.js"
import { ChannelInstallQueries } from "./channel-install/queries.js"
import { DurableRunner } from "./durable-runner.js"
import { Credentials } from "./credentials.js"
import { Drives } from "./drives.js"
import { Hands } from "./hands.js"
import { Memory } from "./memory.js"
import { Models } from "./models.js"
import { Settings } from "./settings.js"
import { SessionPolicy } from "./session/policy.js"
import { SpaceQueries } from "./space/queries.js"
import { SpaceCompute } from "./space-compute.js"

export {
  BrainRejectedError,
  EnvironmentNotFoundError,
  EnvironmentStartingError,
  EnvironmentUnavailableError,
  ForbiddenError,
  ModelsUnavailableError,
  SessionNotStartedError,
} from "@ren/host-api/errors"

export interface Placement {
  readonly organizationId: Auth.OrganizationID
  readonly spaceId: Space.ID
  readonly brainId: Brain.ID
}

export interface Interface {
  readonly start: (input: Session.StartInput, placement: Placement) => Effect.Effect<void, BrainRejectedError>
  readonly onStartRejected: (listener: (sessionId: Session.ID) => Effect.Effect<void>) => Effect.Effect<void>
  readonly onInterrupted: BrainHost.Interface["onInterrupted"]
  readonly send: (
    input: Session.SendInput,
  ) => Effect.Effect<Session.Accepted, BrainHost.BrainUnavailable | BrainRejectedError | SessionNotStartedError>
  readonly access: (
    sessionId: Session.ID,
    member: { readonly userId: Auth.UserID; readonly memberId: typeof Auth.MemberID.Type; readonly name?: string },
    options?: { readonly unreachable?: boolean },
  ) => Effect.Effect<Session.ClientAccess>
  readonly prepare: (spaceId: Space.ID) => Effect.Effect<void>
  readonly flush: (sessionId: Session.ID) => Effect.Effect<Synced, BrainHost.BrainUnavailable | BrainRejectedError>
  readonly retry: (sessionId: Session.ID) => Effect.Effect<void>
  readonly authenticateHost: (
    hostToken: Redacted.Redacted,
  ) => Effect.Effect<CurrentHost["Service"], UnauthorizedError | ForbiddenError | GenerationRetiredError>
  readonly pull: (host: CurrentHost["Service"], request: PullRequest) => Effect.Effect<PullReply, ForbiddenError>
  readonly refreshModels: (host: CurrentHost["Service"]) => Effect.Effect<Brain.ModelGrant, ModelsUnavailableError>
  readonly refreshHostToken: (host: CurrentHost["Service"]) => Effect.Effect<Host.Refreshed>
  readonly accessEnvironment: (
    host: CurrentHost["Service"],
    sessionId: Session.ID,
    options?: { readonly unreachable?: boolean },
  ) => Effect.Effect<
    Hand.Access,
    EnvironmentNotFoundError | EnvironmentUnavailableError | EnvironmentStartingError | ForbiddenError
  >
  readonly releaseEnvironment: (
    host: CurrentHost["Service"],
    sessionId: Session.ID,
  ) => Effect.Effect<void, ForbiddenError>
  readonly directoryOf: (
    host: CurrentHost["Service"],
    sessionId: Session.ID,
  ) => Effect.Effect<Option.Option<Hand.Directory>, ForbiddenError>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/Brains") {}

const limit = "30 seconds"
const transient = new Set([408, 429, 500, 502, 503, 504])

const unavailable = (error: HttpClientError.HttpClientError) =>
  error.reason._tag === "TransportError" || ("response" in error.reason && transient.has(error.reason.response.status))

type Failure = Cause.TimeoutError | HttpClientError.HttpClientError | Schema.SchemaError | ForbiddenError

const call = <A, E>(
  effect: Effect.Effect<
    A,
    E | HttpClientError.HttpClientError | Schema.SchemaError | ForbiddenError | ModelsNotConfiguredError
  >,
) =>
  effect.pipe(
    Effect.retry({
      while: (error) =>
        error instanceof SyncUnavailableError ||
        error instanceof ModelsNotConfiguredError ||
        (HttpClientError.isHttpClientError(error) && unavailable(error)),
      schedule: Schedule.exponential("500 millis"),
      times: 4,
    }),
    Effect.timeout(limit),
    Effect.catchIf(
      (error): error is ModelsNotConfiguredError => error instanceof ModelsNotConfiguredError,
      (cause) => Effect.fail(new BrainHost.BrainUnavailable({ cause })),
    ),
    Effect.catchIf(
      (error): error is Failure =>
        Cause.isTimeoutError(error) ||
        HttpClientError.isHttpClientError(error) ||
        Schema.isSchemaError(error) ||
        error instanceof ForbiddenError,
      (error): Effect.Effect<never, BrainRejectedError | BrainHost.BrainUnavailable> => {
        if (
          HttpClientError.isHttpClientError(error) &&
          "response" in error.reason &&
          error.reason.response.status === 413
        )
          return Effect.fail(
            new BrainRejectedError({ message: "The host rejected the request because its body is too large" }),
          )
        return Cause.isTimeoutError(error) || (HttpClientError.isHttpClientError(error) && unavailable(error))
          ? Effect.fail(new BrainHost.BrainUnavailable({ cause: error }))
          : Effect.die(error)
      },
    ),
  )

// oxlint-disable-next-line ren/no-comments -- The brain's run counter is in the key: a start that gave up on a failed brain runs again after a Retry, because the failed brain run ended and the counter moved on.
export const StartRun = DurableRunner.make("StartRun", {
  payload: {
    input: Session.StartInput,
    placement: Schema.Struct({ organizationId: Auth.OrganizationID, spaceId: Space.ID, brainId: Brain.ID }),
    epoch: Schema.Int,
  },
  idempotencyKey: (payload) =>
    `start:${payload.input.sessionId}:${payload.input.initialMessage?.messageId ?? ""}:${payload.epoch}`,
})

// oxlint-disable-next-line ren/no-comments -- One note for every replace that stopped a chat, forced or planned (a template change at a wake): what the model lost, not why.
const replacedSandbox = {
  description: "Ren replaced the sandbox",
  source: "brain",
  text:
    "Ren replaced your sandbox with a new one. The command that was running did not finish, and its output is lost. " +
    "Files that were only on the old sandbox can be gone. Check what is there before you continue.",
}

const failedAsUnavailable = (cause: BrainHost.BrainFailed) => Effect.fail(new BrainHost.BrainUnavailable({ cause }))

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const access = yield* Access.Service
    const appResolve = yield* AppResolve.Service
    const client = yield* BrainClient.Service
    const models = yield* Models.Service
    const credentialEnv = yield* CredentialEnv.Service
    const settings = yield* Settings.Service
    const environments = yield* Hands.Service
    const compute = yield* SpaceCompute.Service
    const drives = yield* Drives.Service
    const brainHost = yield* BrainHost.Service
    const engine = yield* WorkflowEngine.WorkflowEngine
    const prepared = new Map<Brain.ID, number>()
    const rejectedListeners = yield* Ref.make<ReadonlyArray<(sessionId: Session.ID) => Effect.Effect<void>>>([])

    const brainRow = Effect.fnUntraced(function* (brainId: Brain.ID) {
      const row = (yield* database.db
        .select({ runEpoch: Database.Schema.brain.run_epoch })
        .from(Database.Schema.brain)
        .where(eq(Database.Schema.brain.id, brainId))
        .pipe(Effect.orDie)).at(0)
      if (!row) return yield* Effect.die(new Error(`Brain ${brainId} does not exist`))
      return row
    })

    const brainOf = Effect.fnUntraced(function* (sessionId: Session.ID) {
      const row = (yield* database.db
        .select({
          brainId: Database.Schema.agent_session.brain_id,
          organizationId: Database.Schema.agent_session.organization_id,
          spaceId: Database.Schema.agent_session.space_id,
          startedAt: Database.Schema.agent_session.started_at,
        })
        .from(Database.Schema.agent_session)
        .where(eq(Database.Schema.agent_session.id, sessionId))
        .pipe(Effect.orDie)).at(0)
      if (!row) return yield* Effect.die(new Error(`Session ${sessionId} does not exist`))
      return row
    })

    // oxlint-disable-next-line ren/no-comments -- New work waits for no shutdown: it is refused while one runs, and it wakes a brain that a finished shutdown stopped. A reconnect or a file poll never comes here.
    const admit = Effect.fnUntraced(function* (brainId: Brain.ID) {
      const row = (yield* database.db
        .select({ phase: Database.Schema.brain.phase, shutdown: Database.Schema.space.shutdown_state })
        .from(Database.Schema.brain)
        .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, Database.Schema.brain.space_id))
        .where(eq(Database.Schema.brain.id, brainId))
        .pipe(Effect.orDie)).at(0)
      if (row?.shutdown)
        return yield* new BrainRejectedError({
          message: "The space is shutting down. Send the message again when it has finished.",
        })
      if (row?.phase === "stopped") yield* brainHost.retry(brainId)
    })

    const inBrain = Effect.fnUntraced(function* (host: CurrentHost["Service"], sessionId: Session.ID) {
      const found = yield* database.db
        .select({ id: Database.Schema.agent_session.id })
        .from(Database.Schema.agent_session)
        .where(
          and(
            eq(Database.Schema.agent_session.id, sessionId),
            eq(Database.Schema.agent_session.brain_id, host.brainId),
          ),
        )
        .pipe(Effect.orDie)
      if (found.length === 0)
        return yield* new ForbiddenError({ message: `Session ${sessionId} is not on brain ${host.brainId}` })
      return { sessionId, organizationId: host.organizationId }
    })

    const validatePrompt = Effect.fn("Brains.validatePrompt")(function* (prompt: Session.Prompt) {
      const inline = [...(prompt.files ?? []).filter(Session.isInline), ...(prompt.fallback ?? [])]
      const large = inline.find((file) => Session.fileBytes(file.url) > Session.inlineLimitOf(Session.mimeOf(file.url)))
      if (large)
        return yield* new BrainRejectedError({
          message: `${large.name ?? "A file"} is over the inline limit (${Session.inlineLimits})`,
        })
      if (
        [prompt.files ?? [], prompt.fallback ?? []].some((files) => Session.inlineBytes(files) > Session.maxInlineBytes)
      )
        return yield* new BrainRejectedError({ message: "A message’s inline files total more than 20 MiB" })
    })

    // oxlint-disable-next-line ren/no-comments -- Where the chats of a brain run their tools, from the hand it applied: its own machine, a remote hand or none.
    const appliedOf = (brainId: Brain.ID, hand: Space.AppliedHand) => {
      if (hand.placement === "colocated")
        return Effect.map(brainHost.hand(brainId), (own): Hands.Applied => ({ _tag: "Own", hand: own }))
      return Effect.succeed<Hands.Applied>(hand.placement === "remote" ? { _tag: "Remote" } : { _tag: "None" })
    }

    // oxlint-disable-next-line ren/no-comments -- Each chat as the brain reads it: at a pull for all its chats, and at a start for the one it starts.
    const chatEntries = Effect.fnUntraced(function* (
      owner: { readonly organizationId: Auth.OrganizationID; readonly spaceId: Space.ID },
      chats: ReadonlyArray<{ readonly id: Session.ID; readonly agent: string | null; readonly archived: boolean }>,
      hand: Space.AppliedHand,
      tools: Hands.Applied,
    ) {
      const capabilities = yield* environments.capabilities(
        owner.organizationId,
        chats.map((chat) => chat.id),
        tools,
      )
      const hasHand = hand.placement !== "none"
      return chats.map((chat): PullChat => {
        const capability = capabilities.get(chat.id)
        return {
          id: chat.id,
          agent: chat.agent,
          archived: chat.archived,
          hasHand,
          ...(capability && { directory: capability.directory, drives: drives.availability(owner, capability) }),
        }
      })
    })

    const creatorSees = Effect.fnUntraced(function* (sessionId: Session.ID, placement: Placement) {
      return yield* database.transaction((transaction) =>
        Effect.gen(function* () {
          const createdBy = (yield* transaction
            .select({ userId: Database.Schema.agent_session.created_by })
            .from(Database.Schema.agent_session)
            .where(eq(Database.Schema.agent_session.id, sessionId))).at(0)?.userId
          if (!createdBy) return false
          const member = yield* SpaceQueries.organizationMember(transaction, placement.organizationId, createdBy)
          if (!member) return false
          const actor = { userId: createdBy, organizationId: placement.organizationId, roles: Auth.roles(member.role) }
          const visible = yield* transaction
            .select({ id: Database.Schema.space.id })
            .from(Database.Schema.space)
            .leftJoin(SpaceQueries.membership, SpaceQueries.membershipOf(actor))
            .where(
              and(
                eq(Database.Schema.space.id, placement.spaceId),
                eq(Database.Schema.space.organization_id, placement.organizationId),
                isNull(Database.Schema.space.archived_at),
                Access.where(access.plan(actor, SessionPolicy.actions.get), SpaceQueries.where),
              ),
            )
          return visible.length > 0
        }),
      )
    })

    const startNow = Effect.fn("Brains.startNow")(function* (input: Session.StartInput, placement: Placement) {
      const subject = { sessionId: input.sessionId, organizationId: placement.organizationId }
      if (!(yield* creatorSees(input.sessionId, placement)))
        return yield* new BrainRejectedError({
          message: `The creator of ${input.sessionId} can no longer see its space`,
        })
      // oxlint-disable-next-line ren/no-comments -- The start carries what the brain would pull for this chat, and whether Ren holds anything of it, so the brain starts it without a round trip to Ren. Settings that cannot be read leave the start to pull them.
      const [target, applied, pulled, isNew] = yield* Effect.all(
        [
          brainHost.target(placement.brainId),
          // oxlint-disable-next-line ren/no-comments -- A chat starts with its brain's applied hand, not the space's newer setting: a brain that is awake keeps one coherent setup until its next wake. A host with no wake of its own applies the space's setting at each start.
          brainHost.isManaged
            ? compute.appliedOrApply(placement.brainId)
            : compute
                .applySettings(placement.brainId, { machine: "none" })
                .pipe(Effect.andThen(compute.appliedOrApply(placement.brainId))),
          settings.pull(placement.brainId).pipe(Effect.option),
          database.db
            .select({ id: Database.Schema.agent_session.id })
            .from(Database.Schema.agent_session)
            .where(
              and(
                eq(Database.Schema.agent_session.id, input.sessionId),
                isNull(Database.Schema.agent_session.started_at),
                isNull(Database.Schema.agent_session.sync_seq),
              ),
            )
            .pipe(
              Effect.orDie,
              Effect.map((rows) => rows.length > 0),
            ),
        ],
        { concurrency: 4 },
      )
      const hand = applied.hand
      const tools = yield* appliedOf(placement.brainId, hand)
      const colocated =
        hand.placement === "colocated" ? yield* environments.findDirectory(subject, tools) : Option.none()
      const binding =
        hand.placement === "remote"
          ? Option.some(
              yield* environments
                .bind({ ...subject, spaceId: placement.spaceId }, hand.version)
                .pipe(Effect.mapError((error) => new BrainRejectedError({ message: error.message }))),
            )
          : Option.map(colocated, (directory) => ({ directory, isNew: false }))
      const chat = Option.flatMap(pulled, (found) =>
        Option.fromUndefinedOr(found.chats.find((each) => each.id === input.sessionId)),
      )
      const settled = yield* Effect.forEach(Option.toArray(chat), (found) =>
        chatEntries(placement, [found], hand, tools),
      ).pipe(
        Effect.map((entries) =>
          Option.flatMap(Option.fromUndefinedOr(entries.flat().at(0)), (entry) =>
            Option.map(pulled, (found) => ({ layers: found.layers, chat: entry })),
          ),
        ),
        Effect.orElseSucceed(() => Option.none()),
      )
      const payload = {
        ...Struct.omit(input, ["hand"]),
        ...Option.match(binding, { onNone: () => ({}), onSome: (found) => ({ directory: found.directory }) }),
        ...Option.match(settled, { onNone: () => ({}), onSome: (found) => ({ settings: found }) }),
        ...(isNew && { isNew }),
      } satisfies StartBody
      const api = yield* client.brain(target)
      yield* call(api.brain["brain.start"]({ payload })).pipe(
        Effect.andThen(
          database.db
            .update(Database.Schema.agent_session)
            .set({ started_at: sql`now()` })
            .where(
              and(
                eq(Database.Schema.agent_session.id, input.sessionId),
                isNull(Database.Schema.agent_session.started_at),
              ),
            )
            .pipe(Effect.orDie),
        ),
        Effect.catchTag("SyncUnavailableError", (cause) => Effect.fail(new BrainHost.BrainUnavailable({ cause }))),
        Effect.tapErrorTag("BrainUnavailable", () => brainHost.unavailable(placement.brainId)),
        Effect.tapErrorTag("BrainRejectedError", () =>
          Option.exists(binding, (found) => found.isNew) ? environments.unbind(subject) : Effect.void,
        ),
      )
    })

    const send = Effect.fn("Brains.send")(function* (input: Session.SendInput) {
      yield* validatePrompt(input.prompt)
      const session = yield* brainOf(input.sessionId)
      yield* admit(session.brainId)
      const target = yield* brainHost.target(session.brainId).pipe(Effect.catchTag("BrainFailed", failedAsUnavailable))
      const api = yield* client.brain(target)
      return yield* call(
        api.brain["brain.send"]({ params: { id: input.sessionId }, payload: Struct.omit(input, ["sessionId"]) }),
      ).pipe(
        Effect.catchTag("SyncUnavailableError", (cause) => Effect.fail(new BrainHost.BrainUnavailable({ cause }))),
        Effect.tapErrorTag("BrainUnavailable", () => brainHost.unavailable(session.brainId)),
      )
    })

    const chats = Database.Schema.agent_session

    const background = yield* Effect.scope
    const continuing = new Set<Session.ID>()

    // oxlint-disable-next-line ren/no-comments -- One message continues each chat that a replace marked. The brain sends a message id once, so a try after a crash sends nothing twice; a failed try stays marked for the next pull.
    const continueMarked = Effect.fnUntraced(function* (brainId: Brain.ID) {
      const marked = yield* database.db
        .select({ sessionId: chats.id, messageId: chats.continue_message_id, createdBy: chats.created_by })
        .from(chats)
        .where(and(eq(chats.brain_id, brainId), isNotNull(chats.continue_message_id)))
        .pipe(Effect.orDie)
      yield* Effect.forEach(
        marked.flatMap((each) =>
          each.messageId && !continuing.has(each.sessionId) ? [{ ...each, messageId: each.messageId }] : [],
        ),
        (each) =>
          Effect.sync(() => continuing.add(each.sessionId)).pipe(
            Effect.andThen(
              send({
                sessionId: each.sessionId,
                messageId: each.messageId,
                prompt: { text: replacedSandbox.text },
                // oxlint-disable-next-line ren/no-comments -- A steer is delivered before queued messages, so the model reads that its files may be gone before it acts on a message that waited.
                delivery: "steer",
                sender: { userId: each.createdBy },
                synthetic: { description: replacedSandbox.description, source: replacedSandbox.source },
              }),
            ),
            Effect.catchTag(["SessionNotStartedError", "BrainRejectedError"], (error) =>
              Effect.logWarning(`The chat ${each.sessionId} cannot continue after the replace`, error),
            ),
            Effect.andThen(
              database.db
                .update(chats)
                .set({ continue_message_id: null })
                .where(and(eq(chats.id, each.sessionId), eq(chats.continue_message_id, each.messageId)))
                .pipe(Effect.orDie),
            ),
            Effect.catchCause((cause) =>
              Effect.logWarning(`The chat ${each.sessionId} did not continue; the next pull tries again`, cause),
            ),
            Effect.ensuring(Effect.sync(() => continuing.delete(each.sessionId))),
            Effect.forkIn(background),
          ),
        { discard: true },
      )
    })

    // oxlint-disable-next-line ren/no-comments -- A chat that a lost sandbox stopped continues at once, with no person or call needed: the note starts the replace and tells the model what it lost. A repeated loss fails the chats instead, and marks none. A pull from the new machine sends what is still marked, also after a Ren restart.
    yield* brainHost.onInterrupted((interrupted) =>
      interrupted.repeated ? Effect.void : continueMarked(interrupted.brainId),
    )

    yield* DurableRunner.register(StartRun, (payload) =>
      DurableRunner.supervise(
        `start:${payload.input.sessionId}`,
        startNow(payload.input, payload.placement).pipe(
          Effect.catchTag("BrainFailed", (error) =>
            Effect.logWarning(
              `The brain of ${payload.input.sessionId} failed; the start waits for a Retry: ${error.reason}`,
            ),
          ),
          Effect.catchTag("BrainRejectedError", (error) =>
            Effect.logError("The brain rejected a start").pipe(
              Effect.annotateLogs({ "ren.session.id": payload.input.sessionId, reason: error.message }),
              Effect.andThen(Ref.get(rejectedListeners)),
              Effect.flatMap((listeners) =>
                Effect.forEach(
                  listeners,
                  (listener) =>
                    listener(payload.input.sessionId).pipe(
                      Effect.catchCause((cause) => Effect.logError("A start rejection could not be reported", cause)),
                    ),
                  { discard: true },
                ),
              ),
            ),
          ),
          Effect.catchTag("BrainUnavailable", (error) =>
            Effect.logWarning(`The brain of ${payload.input.sessionId} is unavailable; the start retries`).pipe(
              Effect.andThen(Effect.fail(error)),
            ),
          ),
          Observability.Trace.sessionStart,
          Effect.annotateSpans({
            "ren.session.id": payload.input.sessionId,
            "ren.organization.id": payload.placement.organizationId,
            "ren.space.id": payload.placement.spaceId,
            "ren.brain.id": payload.placement.brainId,
          }),
        ),
      ),
    )

    return Service.of({
      start: Effect.fn("Brains.start")(function* (input: Session.StartInput, placement: Placement) {
        if (input.initialMessage) yield* validatePrompt(input.initialMessage.prompt)
        yield* admit(placement.brainId)
        const row = yield* brainRow(placement.brainId)
        yield* DurableRunner.ensure(StartRun, { input, placement, epoch: row.runEpoch }).pipe(
          Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        )
      }),
      onInterrupted: brainHost.onInterrupted,
      onStartRejected: Effect.fn("Brains.onStartRejected")(function* (
        listener: (sessionId: Session.ID) => Effect.Effect<void>,
      ) {
        yield* Ref.update(rejectedListeners, (listeners) => [...listeners, listener])
      }),
      send,
      access: Effect.fn("Brains.access")(function* (
        sessionId: Session.ID,
        member: { readonly userId: Auth.UserID; readonly memberId: typeof Auth.MemberID.Type; readonly name?: string },
        options: { readonly unreachable?: boolean } = {},
      ) {
        yield* Effect.annotateCurrentSpan("ren.session.id", sessionId)
        const session = yield* brainOf(sessionId)
        // oxlint-disable-next-line ren/no-comments -- The app could not reach the brain's URL: the host checks the sandbox before Ren answers.
        if (options.unreachable) yield* brainHost.unavailable(session.brainId)
        const state = yield* brainHost.access(session.brainId)
        if (state._tag === "Starting") return { status: "starting", phase: state.phase } satisfies Session.ClientAccess
        if (state._tag === "Failed") return { status: "failed", reason: state.reason } satisfies Session.ClientAccess
        if (state._tag === "Stopped") return { status: "stopped" } satisfies Session.ClientAccess
        if (!session.startedAt) return { status: "starting", phase: "starting the chat" } satisfies Session.ClientAccess
        const signed = yield* client.clientToken(state.target, {
          sid: sessionId,
          sub: member.userId,
          member: member.memberId,
          ...(member.name && { name: member.name }),
        })
        return {
          status: "ready",
          url: state.target.url,
          token: signed.token,
          expiresAt: DateTime.makeUnsafe(signed.exp * 1000),
        } satisfies Session.ClientAccess
      }, Observability.Trace.chatOpen),
      prepare: Effect.fn("Brains.prepare")(function* (spaceId: Space.ID) {
        const spaces = Database.Schema.space
        const brains = Database.Schema.brain
        const found = (yield* database.db
          .select({
            organizationId: spaces.organization_id,
            brain: { id: brains.id, phase: brains.phase, keepAliveUntil: brains.keep_alive_until },
          })
          .from(spaces)
          .leftJoin(brains, and(eq(brains.space_id, spaces.id), eq(brains.scope, "space")))
          .where(
            and(
              eq(spaces.id, spaceId),
              eq(spaces.brain_scope, "space"),
              isNull(spaces.shutdown_state),
              isNull(spaces.archived_at),
            ),
          )
          .pipe(Effect.orDie)).at(0)
        if (!found || (!found.brain && !brainHost.isManaged)) return
        // oxlint-disable-next-line ren/no-comments -- Get a head start even on the space's first chat. A concurrent send claims the same unique row.
        const brain =
          found.brain ??
          (yield* database.transaction((transaction) =>
            BrainRegistry.shared(transaction, { spaceId, organizationId: found.organizationId }),
          ))
        if (brain.phase === "stopped") return
        const now = yield* Clock.currentTimeMillis
        const awake = brain.phase === "ready" && (brain.keepAliveUntil?.getTime() ?? 0) > now
        if (now - (prepared.get(brain.id) ?? 0) < 20_000) return
        prepared.set(brain.id, now)
        // oxlint-disable-next-line ren/no-comments -- An awake brain is asked to pull: it opens its connections to Ren and its model endpoints before the message arrives. Any other brain is woken.
        if (awake) yield* brainHost.notify(brain.id)
        else yield* brainHost.ensure(brain.id)
      }),
      retry: Effect.fn("Brains.retry")(function* (sessionId: Session.ID) {
        const session = yield* brainOf(sessionId)
        yield* admit(session.brainId).pipe(Effect.ignore)
        yield* brainHost.retry(session.brainId)
      }),
      flush: Effect.fn("Brains.flush")(function* (sessionId: Session.ID) {
        const session = yield* brainOf(sessionId)
        const target = yield* brainHost
          .target(session.brainId)
          .pipe(Effect.catchTag("BrainFailed", failedAsUnavailable))
        const api = yield* client.brain(target)
        return yield* call(api.brain["brain.sync"]()).pipe(
          Effect.tapErrorTag("BrainUnavailable", () => brainHost.unavailable(session.brainId)),
        )
      }),
      authenticateHost: Effect.fn("Brains.authenticateHost")(function* (hostToken: Redacted.Redacted) {
        const claims = yield* client.verify(Redacted.value(hostToken))
        if (Option.isNone(claims) || claims.value.scope !== "host")
          return yield* new UnauthorizedError({ message: "The host token is not valid" })
        const brain = (yield* database.db
          .select({
            organizationId: Database.Schema.brain.organization_id,
            spaceId: Database.Schema.brain.space_id,
            generation: Database.Schema.brain.generation,
          })
          .from(Database.Schema.brain)
          .where(eq(Database.Schema.brain.id, claims.value.brain))
          .pipe(Effect.orDie)).at(0)
        if (!brain || brain.organizationId !== claims.value.org)
          return yield* new ForbiddenError({ message: "The host token names no brain of its organization" })
        if (brain.generation !== claims.value.gen)
          return yield* new GenerationRetiredError({
            message: `Generation ${claims.value.gen} of brain ${claims.value.brain} is retired`,
          })
        return {
          brainId: claims.value.brain,
          organizationId: claims.value.org,
          spaceId: brain.spaceId,
          generation: claims.value.gen,
        }
      }),
      pull: Effect.fn("Brains.pull")(function* (host: CurrentHost["Service"], request: PullRequest) {
        const scope = yield* Credentials.scopeOf(database.db, {
          kind: "brain",
          id: host.brainId,
          generation: host.generation,
        }).pipe(Effect.orDie)
        const apps = Option.isNone(scope)
          ? Option.none<PullApps>()
          : yield* appResolve.forScope(scope.value).pipe(
              Effect.map(Option.some),
              Effect.catchCause((cause) =>
                Effect.logWarning("App catalog is unavailable for a pull; the brain keeps its catalog", cause).pipe(
                  Effect.as(Option.none<PullApps>()),
                ),
              ),
            )
        const pulled = yield* settings
          .pull(host.brainId)
          .pipe(
            Effect.catchTag("Settings.NotFound", (error) =>
              Effect.fail(new ForbiddenError({ message: error.message })),
            ),
          )
        yield* database.db
          .update(Database.Schema.brain)
          .set({ key_ids: [...request.keyIds] })
          .where(eq(Database.Schema.brain.id, host.brainId))
          .pipe(Effect.orDie)
        yield* brainHost.observe(host.brainId, request.sessions)
        // oxlint-disable-next-line ren/no-comments -- A chat in a turn, or whose files or diff a person asked for, keeps its place on its hand. A pull alone does not.
        yield* environments.renew(
          request.sessions.flatMap((session) => (session.busy || session.touched ? [session.id] : [])),
        )
        const roots = request.roots ?? []
        const kept =
          roots.length === 0
            ? []
            : yield* database.db
                .select({ id: Database.Schema.agent_session.id })
                .from(Database.Schema.agent_session)
                .where(inArray(Database.Schema.agent_session.id, [...roots]))
                .pipe(Effect.orDie)
        const providers = yield* models.providers(host.organizationId).pipe(
          Effect.tapError((error) =>
            Effect.logWarning("Provider registration is unavailable for a pull; the brain keeps its providers", error),
          ),
          Effect.option,
        )
        // oxlint-disable-next-line ren/no-comments -- Every answer comes from the hand the brain applied at its start or wake, never from a newer space setting: tools, folders and drives change together at the next wake.
        const applied = yield* compute.appliedOrApply(host.brainId)
        const tools = yield* appliedOf(host.brainId, applied.hand)
        const chats = yield* chatEntries(host, pulled.chats, applied.hand, tools)
        const channels = yield* database
          .transaction((transaction) => ChannelInstallQueries.servers(transaction, host.organizationId, host.spaceId))
          .pipe(Effect.orDie)
        return {
          publicKeys: client.publicKeys,
          ...Option.match(providers, { onNone: () => ({}), onSome: (found) => ({ providers: found }) }),
          ...Option.match(apps, { onNone: () => ({}), onSome: (catalog) => ({ apps: catalog }) }),
          channels,
          layers: pulled.layers,
          memory: yield* Memory.roots(database.db, host).pipe(Effect.orDie),
          computeRevision: applied.revision,
          chats,
          deleted: roots.filter((id) => !kept.some((row) => row.id === id)),
          env: yield* credentialEnv.of({ kind: "brain", id: host.brainId, generation: host.generation }),
        } satisfies PullReply
      }),
      refreshModels: Effect.fn("Brains.refreshModels")(function* (host: CurrentHost["Service"]) {
        const access = yield* models.brainAccess(host.brainId, host.organizationId, host.spaceId).pipe(
          Effect.tapError((error) => Effect.logWarning("Model access refresh failed", error)),
          Effect.mapError(() => new ModelsUnavailableError({ message: "Model access is unavailable" })),
        )
        return { access, hostToken: Redacted.make(yield* client.hostToken(host)) } satisfies Brain.ModelGrant
      }),
      refreshHostToken: Effect.fn("Brains.refreshHostToken")(function* (host: CurrentHost["Service"]) {
        return { hostToken: Redacted.make(yield* client.hostToken(host)) }
      }),
      accessEnvironment: Effect.fn("Brains.accessEnvironment")(function* (
        host: CurrentHost["Service"],
        sessionId: Session.ID,
        options: { readonly unreachable?: boolean } = {},
      ) {
        const subject = yield* inBrain(host, sessionId)
        const tools = yield* appliedOf(host.brainId, (yield* compute.appliedOrApply(host.brainId)).hand)
        return yield* environments.access(subject, tools, options).pipe(
          Effect.catchTags({
            "Hands.NotFound": (error) => Effect.fail(new EnvironmentNotFoundError({ message: error.message })),
            "Hands.Unavailable": (error) => Effect.fail(new EnvironmentUnavailableError({ message: error.message })),
            "Hands.Starting": (error) => Effect.fail(new EnvironmentStartingError({ message: error.message })),
          }),
        )
      }),
      directoryOf: Effect.fn("Brains.directoryOf")(function* (host: CurrentHost["Service"], sessionId: Session.ID) {
        const subject = yield* inBrain(host, sessionId)
        return yield* environments.findDirectory(
          subject,
          yield* appliedOf(host.brainId, (yield* compute.appliedOrApply(host.brainId)).hand),
        )
      }),
      releaseEnvironment: Effect.fn("Brains.releaseEnvironment")(function* (
        host: CurrentHost["Service"],
        sessionId: Session.ID,
      ) {
        // oxlint-disable-next-line ren/no-comments -- A brain calls it at the end of each turn: the turn keeps the chat's place on its hand.
        yield* environments.renew([(yield* inBrain(host, sessionId)).sessionId])
      }),
    })
  }),
).pipe(Layer.provide([Access.layer, AppResolve.layer, SpaceCompute.layer]))

export const hostAuthentication = Layer.effect(
  HostAuthentication,
  Effect.gen(function* () {
    const brain = yield* Service
    return HostAuthentication.of({
      bearer: Effect.fn("Brains.hostAuthentication")(function* (httpEffect, options) {
        const host = yield* brain.authenticateHost(options.credential)
        const caller = {
          "ren.brain.id": host.brainId,
          "ren.organization.id": host.organizationId,
          "ren.space.id": host.spaceId,
        }
        return yield* httpEffect.pipe(
          Effect.provideService(CurrentHost, host),
          Effect.annotateLogs(caller),
          Effect.annotateSpans(caller),
        )
      }),
    })
  }),
)
