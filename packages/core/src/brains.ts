export * as Brains from "./brains.js"

import { Observability } from "@ren/schema/observability"
import { Database } from "@ren/db/database"
import type { StartBody, Synced } from "@ren/brain-api/brain-api"
import type { BrainToken } from "@ren/brain-api/brain-token"
import {
  BrainRejectedError,
  HandNotFoundError,
  HandStartingError,
  HandFailedError,
  HandOfflineError,
  ForbiddenError,
  GenerationRetiredError,
  ModelsNotConfiguredError,
  ModelsUnavailableError,
  SessionMovingError,
  type SessionNotStartedError,
  SyncUnavailableError,
  UnauthorizedError,
} from "@ren/brain-api/errors"
import {
  CallingBrain,
  BrainAuthentication,
  Feature,
  type PullApps,
  type PullReply,
  type PullRequest,
} from "@ren/brain-api/ren-api"
import { Auth } from "@ren/schema/auth"
import { Brain } from "@ren/schema/brain"
import type { Hand } from "@ren/schema/hand"
import { Machine } from "@ren/schema/machine"
import { MachineProvider } from "@ren/schema/machine-provider"
import { Session } from "@ren/schema/session"
import type { SessionHand } from "@ren/schema/session-hand"
import { Space } from "@ren/schema/space"
import { and, eq, exists, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm"
import {
  Cause,
  Clock,
  Context,
  DateTime,
  Effect,
  Layer,
  Option,
  Predicate,
  Redacted,
  Ref,
  Schedule,
  Schema,
  Struct,
} from "effect"
import { HttpClientError } from "effect/http"
import { WorkflowEngine } from "effect/workflow"
import { Access } from "./access.js"
import { AppResolve } from "./app/resolve.js"
import { BrainClient } from "./brain-client.js"
import { CredentialEnv } from "./credential-env.js"
import { BrainHost } from "./brain-host.js"
import type { BrainLifecycle } from "./brain-lifecycle.js"
import { ChannelInstallQueries } from "./channel-install/queries.js"
import { DurableRunner } from "./durable-runner.js"
import { Credentials } from "./credentials.js"
import { DeviceDrive } from "./device/drive.js"
import { DeviceWaits } from "./device-waits.js"
import { Drives } from "./drives.js"
import { Hands } from "./hands.js"
import { MachineRows } from "./machine-rows.js"
import { MachineState } from "./machine-state.js"
import { Memory } from "./memory.js"
import { Models } from "./models.js"
import { Settings } from "./settings.js"
import { SessionNotes } from "./session-notes.js"
import { SessionSync } from "./session-sync.js"
import { SessionPolicy } from "./session/policy.js"
import { SpaceQueries } from "./space/queries.js"
import { SpaceCompute } from "./space-compute.js"

export {
  BrainRejectedError,
  HandNotFoundError,
  HandStartingError,
  HandFailedError,
  HandOfflineError,
  ForbiddenError,
  ModelsUnavailableError,
  SessionNotStartedError,
} from "@ren/brain-api/errors"

const refusals: Partial<Record<Hands.NotFound["reason"], string>> = {
  noHand: "This chat has no device.",
  typeRemoved: "This chat’s device type was removed.",
}

export interface Placement {
  readonly organizationId: Auth.OrganizationID
  readonly spaceId: Space.ID
  readonly brainId: Brain.ID
}

interface Member {
  readonly userId: Auth.UserID
  readonly memberId: typeof Auth.MemberID.Type
  readonly name?: string
  readonly byAgent?: true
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
    member: Member,
    options?: { readonly unreachable?: boolean },
  ) => Effect.Effect<Session.ClientAccess>
  readonly prepare: (spaceId: Space.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- A chat of the brain has another hand: an awake brain may reach it, and learns of it now.
  readonly handChanged: (brainId: Brain.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Starts a brain whose chats wait to continue. It gets their notes with its first pull.
  readonly continueChats: (brainId: Brain.ID) => Effect.Effect<void>
  readonly flush: (sessionId: Session.ID) => Effect.Effect<Synced, BrainHost.BrainUnavailable | BrainRejectedError>
  readonly retry: (sessionId: Session.ID) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- What the chat's commands run on, from Ren's rows only: it wakes no brain and no hand.
  readonly handInfo: (sessionId: Session.ID) => Effect.Effect<SessionHand.Info>
  readonly retryHand: (sessionId: Session.ID) => Effect.Effect<void>
  readonly authenticateBrain: (
    brainToken: Redacted.Redacted,
  ) => Effect.Effect<CallingBrain["Service"], UnauthorizedError | ForbiddenError | GenerationRetiredError>
  readonly pull: (
    caller: CallingBrain["Service"],
    request: PullRequest,
  ) => Effect.Effect<PullReply, ForbiddenError | GenerationRetiredError | MachineRows.Contended>
  readonly refreshModels: (caller: CallingBrain["Service"]) => Effect.Effect<Brain.ModelGrant, ModelsUnavailableError>
  readonly refreshBrainToken: (caller: CallingBrain["Service"]) => Effect.Effect<BrainToken.Refreshed>
  readonly accessHand: (
    caller: CallingBrain["Service"],
    sessionId: Session.ID,
    options?: { readonly unreachable?: boolean; readonly features?: ReadonlyArray<string> },
  ) => Effect.Effect<
    Hand.Access,
    | HandNotFoundError
    | HandFailedError
    | HandOfflineError
    | HandStartingError
    | SessionMovingError
    | ForbiddenError
    | GenerationRetiredError
  >
  readonly renewHand: (
    caller: CallingBrain["Service"],
    sessionId: Session.ID,
  ) => Effect.Effect<void, ForbiddenError | MachineRows.Contended>
  readonly directoryOf: (
    caller: CallingBrain["Service"],
    sessionId: Session.ID,
  ) => Effect.Effect<Option.Option<Hand.Directory>, ForbiddenError | MachineRows.Contended>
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
            new BrainRejectedError({ message: "The brain rejected the request because its body is too large" }),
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
    attempt: Schema.optionalKey(Schema.Int),
  },
  idempotencyKey: (payload) =>
    [
      `start:${payload.input.sessionId}:${payload.input.initialMessage?.messageId ?? ""}:${payload.epoch}`,
      ...(payload.attempt ? [payload.attempt] : []),
    ].join(":"),
})

// oxlint-disable-next-line ren/no-comments -- What a chat's `start_input` holds beside the input, once its brain refused it. A refusal ends the run of its key, and the brain's run counter does not move, so each Retry after a refusal counts one more attempt. `refused` is null while that attempt runs.
const StartAttempt = Schema.Struct({
  startAttempt: Schema.Struct({ count: Schema.Int, refused: Schema.NullOr(Schema.String) }),
})

const attemptOf = (startInput: unknown) =>
  Option.match(Schema.decodeUnknownOption(StartAttempt)(startInput), {
    onNone: () => ({ count: 0, refused: null }),
    onSome: (found) => found.startAttempt,
  })

// oxlint-disable-next-line ren/no-comments -- What a brain without the feature `notes` gets for every replace that stopped a chat, forced or planned.
const replacedMachine = {
  description: "Ren replaced the sandbox",
  source: "brain",
  text:
    "Ren replaced your sandbox with a new one. The command that was running did not finish, and its output is lost. " +
    "Files that were only on the old sandbox can be gone. Check what is there before you continue.",
}

const failedAsUnavailable = (cause: BrainHost.BrainFailed) => Effect.fail(new BrainHost.BrainUnavailable({ cause }))

// oxlint-disable-next-line ren/no-comments -- What the app shows for a brain that a person cannot reach yet.
const notReady = (state: Exclude<BrainLifecycle.Access, { readonly _tag: "Ready" }>): Session.ClientAccess => {
  switch (state._tag) {
    case "Starting":
      return { status: "starting", phase: state.phase, since: DateTime.makeUnsafe(state.since) }
    case "Failed":
      return { status: "failed", reason: state.reason, retryAt: state.retryAt && DateTime.makeUnsafe(state.retryAt) }
    case "Stopped":
      return { status: "stopped" }
    case "Capacity":
      return { status: "starting", phase: "waiting for capacity" }
    case "Offline":
      return { status: "starting", phase: "offline" }
  }
}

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
    const hands = yield* Hands.Service
    const compute = yield* SpaceCompute.Service
    const drives = yield* Drives.Service
    const deviceDrive = yield* DeviceDrive.Service
    const brainHost = yield* BrainHost.Service
    const engine = yield* WorkflowEngine.WorkflowEngine
    const prepared = new Map<Brain.ID, number>()
    const rejectedListeners = yield* Ref.make<ReadonlyArray<(sessionId: Session.ID) => Effect.Effect<void>>>([])

    const brainRow = Effect.fnUntraced(function* (brainId: Brain.ID) {
      const row = (yield* database.db
        .select({
          runEpoch: Database.Schema.machine.run_epoch,
          phase: Database.Schema.machine.phase,
          retryAt: Database.Schema.machine.retry_at,
          retries: Database.Schema.machine.retries,
        })
        .from(Database.Schema.brain)
        .innerJoin(Database.Schema.machine, eq(Database.Schema.machine.id, Database.Schema.brain.machine_id))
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
          startInput: Database.Schema.agent_session.start_input,
        })
        .from(Database.Schema.agent_session)
        .where(eq(Database.Schema.agent_session.id, sessionId))
        .pipe(Effect.orDie)).at(0)
      if (!row) return yield* Effect.die(new Error(`Session ${sessionId} does not exist`))
      return row
    })

    // oxlint-disable-next-line ren/no-comments -- The provider that the brain's space changes to, while its old brains stop and its chats get their new ones. No brain of the space gets a message or wakes then.
    const changingTo = Effect.fnUntraced(function* (brainId: Brain.ID) {
      const row = (yield* database.db
        .select({ input: Database.Schema.space.brain_change_input })
        .from(Database.Schema.brain)
        .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, Database.Schema.brain.space_id))
        .where(
          and(
            eq(Database.Schema.brain.id, brainId),
            inArray(Database.Schema.space.brain_change_step, ["stop", "switch"]),
          ),
        )
        .pipe(Effect.orDie)).at(0)
      return Option.map(Option.fromNullishOr(row?.input?.brain.provider), (to) => MachineProvider.ID.make(to))
    })

    const changesOf = Effect.fnUntraced(function* (brainId: Brain.ID) {
      const row = (yield* database.db
        .select({
          epoch: Database.Schema.space.brain_change_epoch,
          state: Database.Schema.space.brain_change_state,
          report: Database.Schema.space.brain_change_report,
          shutdownState: Database.Schema.space.shutdown_state,
          shutdownReport: Database.Schema.space.shutdown_report,
        })
        .from(Database.Schema.brain)
        .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, Database.Schema.brain.space_id))
        .where(eq(Database.Schema.brain.id, brainId))
        .pipe(Effect.orDie)).at(0)
      if (!row) return yield* Effect.die(new Error(`Brain ${brainId} does not exist`))
      const lastShutdown = row.shutdownReport?.finishedAt ?? ""
      // oxlint-disable-next-line ren/no-comments -- A report from before `stoppedAt` existed stopped the brains when the change was made.
      const stoppedAt = row.report?.stoppedAt ?? (row.report?.isChanged ? row.report.finishedAt : "")
      return {
        epoch: row.epoch,
        isRunning: Boolean(row.state),
        // oxlint-disable-next-line ren/no-comments -- Whether the space's brains are stopped because their chats changed the brain, not because someone shut the space down.
        isStoppedByChange: !row.shutdownState && stoppedAt > lastShutdown,
      }
    })

    const isOnBrain = (sessionId: Session.ID, brainId: Brain.ID) =>
      exists(
        database.db
          .select({ id: Database.Schema.agent_session.id })
          .from(Database.Schema.agent_session)
          .where(
            and(eq(Database.Schema.agent_session.id, sessionId), eq(Database.Schema.agent_session.brain_id, brainId)),
          ),
      )

    const targetOf = Effect.fnUntraced(function* (brainId: Brain.ID, sessionId: Session.ID) {
      const to = yield* changingTo(brainId)
      if (Option.isSome(to))
        return yield* new BrainHost.BrainUnavailable({
          cause: new Error(`The space of brain ${brainId} changes to ${to.value}`),
        })
      const target = yield* brainHost.target(brainId)
      // oxlint-disable-next-line ren/no-comments -- The wait for the brain can take minutes. A change that began meanwhile has counted the chats with files already, so no chat may begin on the old brain now.
      const isChanging = Option.isSome(yield* changingTo(brainId))
      // oxlint-disable-next-line ren/no-comments -- A change that has finished gave the chat another brain. The old one can still answer, but what it saves counts for no chat, so a message that it takes is lost.
      const still = yield* database.db
        .select({ id: Database.Schema.brain.id })
        .from(Database.Schema.brain)
        .where(and(eq(Database.Schema.brain.id, brainId), isOnBrain(sessionId, brainId)))
        .pipe(Effect.orDie)
      if (isChanging || still.length === 0)
        return yield* new BrainHost.BrainUnavailable({
          cause: new Error(`The space of brain ${brainId} changed while the brain started`),
        })
      return target
    })

    // oxlint-disable-next-line ren/no-comments -- A change of the space's brain can stop the brain while work waits minutes for its start, or close it just before the work arrives. That work goes on with the chat's new brain, so it is tried again and does not end as for a brain that failed or refused it.
    const throughChange = <A, E, R>(brainId: Brain.ID, work: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const before = yield* changesOf(brainId)
        return yield* work.pipe(
          Effect.tapError(
            Effect.fnUntraced(function* (cause) {
              if (!(cause instanceof BrainHost.BrainFailed) && !(cause instanceof BrainRejectedError)) return
              const after = yield* changesOf(brainId)
              if (before.isRunning || after.isRunning || after.epoch !== before.epoch)
                return yield* new BrainHost.BrainUnavailable({ cause })
            }),
          ),
        )
      })

    // oxlint-disable-next-line ren/no-comments -- New work waits for no shutdown: it is refused while one runs, and it wakes a brain that a finished shutdown stopped. A reconnect or a file poll never comes here. A brain that the chat has left since stays stopped.
    const admit = Effect.fnUntraced(function* (brainId: Brain.ID, sessionId?: Session.ID) {
      if (Option.isSome(yield* changingTo(brainId))) return
      const row = (yield* database.db
        .select({ phase: Database.Schema.machine.phase, shutdown: Database.Schema.space.shutdown_state })
        .from(Database.Schema.brain)
        .innerJoin(Database.Schema.machine, eq(Database.Schema.machine.id, Database.Schema.brain.machine_id))
        .innerJoin(Database.Schema.space, eq(Database.Schema.space.id, Database.Schema.brain.space_id))
        .where(and(eq(Database.Schema.brain.id, brainId), sessionId && isOnBrain(sessionId, brainId)))
        .pipe(Effect.orDie)).at(0)
      if (row?.shutdown)
        return yield* new BrainRejectedError({
          message: "The space is shutting down. Send the message again when it has finished.",
        })
      if (row?.phase !== "stopped") return
      // oxlint-disable-next-line ren/no-comments -- A managed brain applies the settings of its space when its new machine starts.
      if (!(yield* brainHost.isManaged(brainId)))
        yield* compute.applySettings(brainId, { machine: "none" }).pipe(Effect.orDie)
      yield* brainHost.retry(brainId)
    })

    const inBrain = Effect.fnUntraced(function* (caller: CallingBrain["Service"], sessionId: Session.ID) {
      const found = yield* database.db
        .select({ id: Database.Schema.agent_session.id })
        .from(Database.Schema.agent_session)
        .where(
          and(
            eq(Database.Schema.agent_session.id, sessionId),
            eq(Database.Schema.agent_session.brain_id, caller.brainId),
          ),
        )
        .pipe(Effect.orDie)
      if (found.length === 0)
        return yield* new ForbiddenError({ message: `Session ${sessionId} is not on brain ${caller.brainId}` })
      return { sessionId, ...caller }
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

    // oxlint-disable-next-line ren/no-comments -- The brain's own machine as the hand of a chat. An older Ren made some machines that cannot be one: the brain's next wake replaces it.
    const ownHand = Effect.fnUntraced(function* (brainId: Brain.ID) {
      const own = yield* brainHost.hand(brainId)
      if (Option.isSome(own)) return own.value
      if (yield* brainHost.isManaged(brainId))
        return yield* new Hands.Starting({
          message: `Ren must update brain ${brainId} before a chat can use its machine`,
          since: yield* DateTime.now,
        })
      return yield* new Hands.NotFound({ reason: "noHand", message: `Brain ${brainId} has no machine of its own` })
    })

    const handInfo = Effect.fn("Brains.handInfo")(function* (sessionId: Session.ID) {
      const session = yield* brainOf(sessionId)
      yield* compute.giveHands(session.brainId).pipe(Effect.ignore)
      return yield* hands.describe(
        sessionId,
        (yield* brainHost.isManaged(session.brainId)) ? Option.some(Machine.ofBrain(session.brainId)) : Option.none(),
      )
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

    const markStarted = (sessionId: Session.ID) =>
      database.db
        .update(Database.Schema.agent_session)
        .set({ started_at: sql`now()` })
        .where(and(eq(Database.Schema.agent_session.id, sessionId), isNull(Database.Schema.agent_session.started_at)))
        .pipe(Effect.orDie, Effect.asVoid)

    const startNow = Effect.fn("Brains.startNow")(function* (input: Session.StartInput, planned: Placement) {
      // oxlint-disable-next-line ren/no-comments -- The run keeps the brain that the chat had when it was created. A change of the space's brain can give the chat another one before it starts.
      const placement = { ...planned, brainId: (yield* brainOf(input.sessionId)).brainId }
      if (!(yield* creatorSees(input.sessionId, placement)))
        return yield* new BrainRejectedError({
          message: `The creator of ${input.sessionId} can no longer see its space`,
        })
      // oxlint-disable-next-line ren/no-comments -- The chat's brain can be another one than when the run began, and `stopped` after a change of the space's brain.
      yield* admit(placement.brainId, input.sessionId)
      const target = yield* targetOf(placement.brainId, input.sessionId)
      // oxlint-disable-next-line ren/no-comments -- A host with no wake of its own applies the space's settings at each start.
      if (!(yield* brainHost.isManaged(placement.brainId)))
        yield* compute.applySettings(placement.brainId, { machine: "none" })
      yield* compute.giveHands(placement.brainId)
      const hand = (yield* hands.find([input.sessionId], yield* brainHost.hand(placement.brainId))).get(input.sessionId)
      if (hand?.placement === "remote" && !hand.folder)
        return yield* new BrainRejectedError({ message: "This chat’s device type was removed." })
      if (hand?.placement === "remote" || hand?.placement === "standard")
        yield* brainHost.refreshNetwork(placement.brainId)
      const payload: StartBody = Struct.assign(input, hand?.folder ? { directory: hand.folder } : {})
      const api = yield* client.brain(target)
      yield* call(api.brain["brain.start"]({ payload })).pipe(
        Effect.andThen(markStarted(input.sessionId)),
        Effect.catchTag("SyncUnavailableError", (cause) => Effect.fail(new BrainHost.BrainUnavailable({ cause }))),
        Effect.tapErrorTag("BrainUnavailable", () => brainHost.unavailable(placement.brainId)),
      )
    })

    const spaceBrain = (spaceId: Space.ID) =>
      database.db
        .select({ id: Database.Schema.brain.id })
        .from(Database.Schema.brain)
        .where(and(eq(Database.Schema.brain.space_id, spaceId), eq(Database.Schema.brain.scope, "space")))
        .pipe(
          Effect.orDie,
          Effect.map((rows) => Option.fromNullishOr(rows.at(0)?.id)),
        )

    const send = Effect.fn("Brains.send")(function* (input: Session.SendInput) {
      yield* validatePrompt(input.prompt)
      const session = yield* brainOf(input.sessionId)
      yield* admit(session.brainId, input.sessionId)
      return yield* throughChange(
        session.brainId,
        Effect.gen(function* () {
          const target = yield* targetOf(session.brainId, input.sessionId).pipe(
            Effect.catchTag("BrainFailed", failedAsUnavailable),
          )
          const api = yield* client.brain(target)
          return yield* call(
            api.brain["brain.send"]({ params: { id: input.sessionId }, payload: Struct.omit(input, ["sessionId"]) }),
          )
        }),
      ).pipe(
        // oxlint-disable-next-line ren/no-comments -- The brain has the chat, so a start that it refused before says nothing any more.
        Effect.tap(session.startedAt ? Effect.void : markStarted(input.sessionId)),
        Effect.catchTag("SyncUnavailableError", (cause) => Effect.fail(new BrainHost.BrainUnavailable({ cause }))),
        Effect.tapErrorTag("BrainUnavailable", () => brainHost.unavailable(session.brainId)),
      )
    })

    const background = yield* Effect.scope
    const continuing = new Set<Session.ID>()

    // oxlint-disable-next-line ren/no-comments -- A brain that does not know notes gets only what continues a chat, as one synthetic message. It takes a message id once, so a try after a crash sends nothing twice; a failed try goes again at the next pull.
    const sendNotes = Effect.fnUntraced(function* (caller: CallingBrain["Service"]) {
      const waiting = yield* DeviceWaits.notesFor(database, caller)
      yield* SessionNotes.remove(
        database.db,
        waiting.flatMap((note) => (note.continues ? [] : [note.id])),
      ).pipe(Effect.orDie)
      yield* Effect.forEach(
        waiting.filter((note) => note.continues && !continuing.has(note.sessionId)),
        (note) =>
          Effect.sync(() => continuing.add(note.sessionId)).pipe(
            Effect.andThen(
              send({
                sessionId: note.sessionId,
                messageId: Session.MessageID.make(note.id),
                prompt: { text: note.note.type === "brainReplaced" ? replacedMachine.text : note.text },
                // oxlint-disable-next-line ren/no-comments -- A steer is delivered before queued messages, so the model reads that its files may be gone before it acts on a message that waited.
                delivery: "steer",
                sender: { userId: note.senderId },
                synthetic: {
                  description: note.note.type === "brainReplaced" ? replacedMachine.description : note.description,
                  source: replacedMachine.source,
                },
              }),
            ),
            Effect.catchTag(["SessionNotStartedError", "BrainRejectedError"], (error) =>
              Effect.logWarning(`The chat ${note.sessionId} cannot continue after the replace`, error),
            ),
            Effect.andThen(SessionNotes.remove(database.db, [note.id]).pipe(Effect.orDie)),
            Effect.catchCause((cause) =>
              Effect.logWarning(`The chat ${note.sessionId} did not continue; the next pull tries again`, cause),
            ),
            Effect.ensuring(Effect.sync(() => continuing.delete(note.sessionId))),
            Effect.forkIn(background),
          ),
        { discard: true },
      )
    })

    const startPayload = (input: Session.StartInput, placement: Placement, attempt: number) =>
      Effect.map(brainRow(placement.brainId), (row) => ({
        input,
        placement,
        epoch: row.runEpoch,
        ...(attempt > 0 && { attempt }),
      }))

    const startAttemptCount = sql<number>`coalesce((${Database.Schema.agent_session.start_input} #>> '{startAttempt,count}')::int, 0)`

    // oxlint-disable-next-line ren/no-comments -- The run of this attempt ends after this, so it does not end before the refusal is stored and told to who started the chat: Retry counts from it. A refusal that comes after the chat started, or after a newer attempt began, says nothing.
    const refuseStart = (sessionId: Session.ID, attempt: number, refused: string) =>
      database.db
        .update(Database.Schema.agent_session)
        .set({
          start_input: sql`${Database.Schema.agent_session.start_input} || ${JSON.stringify({
            startAttempt: { count: attempt, refused },
          } satisfies typeof StartAttempt.Type)}::jsonb`,
        })
        .where(
          and(
            eq(Database.Schema.agent_session.id, sessionId),
            isNull(Database.Schema.agent_session.started_at),
            lte(startAttemptCount, attempt),
          ),
        )
        .returning({ id: Database.Schema.agent_session.id })
        .pipe(
          Effect.flatMap((refused) => (refused.length > 0 ? Ref.get(rejectedListeners) : Effect.succeed([]))),
          Effect.flatMap((listeners) =>
            Effect.forEach(
              listeners,
              (listener) =>
                listener(sessionId).pipe(
                  Effect.catchCause((cause) => Effect.logError("A start rejection could not be reported", cause)),
                ),
              { discard: true },
            ),
          ),
          (run) => DurableRunner.supervise(`refuse:${sessionId}`, run),
        )

    // oxlint-disable-next-line ren/no-comments -- Two Retries at once make one new attempt: the second one finds no refusal any more. An older server also ended the run of a refused start, but stored no refusal.
    const nextAttempt = Effect.fnUntraced(function* (input: Session.StartInput, placement: Placement) {
      const sessionId = input.sessionId
      const startInput = Database.Schema.agent_session.start_input
      const attempt = attemptOf((yield* brainOf(sessionId)).startInput).count
      const run = yield* StartRun.poll(
        yield* StartRun.executionId(yield* startPayload(input, placement, attempt)),
      ).pipe(Effect.provideService(WorkflowEngine.WorkflowEngine, engine))
      yield* database.db
        .update(Database.Schema.agent_session)
        .set({
          start_input: sql`${startInput} || jsonb_build_object('startAttempt', jsonb_build_object(
            'count', ${startAttemptCount} + 1, 'refused', null))`,
        })
        .where(
          and(
            eq(Database.Schema.agent_session.id, sessionId),
            isNull(Database.Schema.agent_session.started_at),
            Option.exists(run, (result) => result._tag === "Complete")
              ? eq(startAttemptCount, attempt)
              : isNotNull(sql`${startInput} #>> '{startAttempt,refused}'`),
          ),
        )
        .pipe(Effect.orDie)
      return attemptOf((yield* brainOf(sessionId)).startInput).count
    })

    const ensureStart = Effect.fnUntraced(function* (input: Session.StartInput, placement: Placement, attempt: number) {
      yield* DurableRunner.ensure(StartRun, yield* startPayload(input, placement, attempt)).pipe(
        Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
      )
    })

    // oxlint-disable-next-line ren/no-comments -- For a brain that is ready. When the brain fails, the start of the chat ends too. The brain runs again under a new run counter, so this starts the chat once more there; while a start runs, its key is the same.
    const startingChat = Effect.fnUntraced(function* (session: Effect.Success<ReturnType<typeof brainOf>>) {
      const attempt = attemptOf(session.startInput)
      if (attempt.refused)
        return { status: "failed", reason: attempt.refused, retryAt: null } satisfies Session.ClientAccess
      if (session.startInput)
        yield* ensureStart(
          yield* Schema.decodeUnknownEffect(Session.StartInput)(session.startInput).pipe(Effect.orDie),
          { organizationId: session.organizationId, spaceId: session.spaceId, brainId: session.brainId },
          attempt.count,
        )
      return { status: "starting", phase: "starting the chat" } satisfies Session.ClientAccess
    })

    yield* DurableRunner.register(StartRun, (payload) =>
      DurableRunner.finish(
        `start:${payload.input.sessionId}`,
        throughChange(payload.placement.brainId, startNow(payload.input, payload.placement)).pipe(
          Effect.catchTag("MachineRows.Contended", (cause) => Effect.fail(new BrainHost.BrainUnavailable({ cause }))),
          // oxlint-disable-next-line ren/no-comments -- Nobody may look at this chat, so its start waits with the machine: a try after the machine's retry time starts it. After the last planned wait, or when no retry is planned, only a person can help.
          Effect.catchTag("BrainFailed", (error) =>
            Effect.flatMap(brainRow(payload.placement.brainId), (machine) => {
              if (machine.phase === "stopped")
                return Effect.fail(
                  new BrainRejectedError({ message: "The space was shut down before the chat started" }),
                )
              const isFinal =
                machine.phase === "failed" &&
                (!machine.retryAt || machine.retries > MachineState.limitsMs.retries.length)
              return Effect.fail(
                isFinal
                  ? new BrainRejectedError({ message: error.reason })
                  : new BrainHost.BrainUnavailable({ cause: error }),
              )
            }),
          ),
          Effect.catchTag("BrainRejectedError", (error) =>
            Effect.logError("The brain rejected a start").pipe(
              Effect.annotateLogs({ "ren.session.id": payload.input.sessionId, reason: error.message }),
              Effect.andThen(refuseStart(payload.input.sessionId, payload.attempt ?? 0, error.message)),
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
        {
          retryable: Cause.hasFails,
          fail: () => refuseStart(payload.input.sessionId, payload.attempt ?? 0, "Ren could not start the chat"),
        },
      ),
    )

    // oxlint-disable-next-line ren/no-comments -- A change of the space's brain leaves the new brains stopped until a chat needs them. Opening the chat starts its brain, as for one that sleeps.
    const openBrain = Effect.fnUntraced(function* (brainId: Brain.ID) {
      const found = yield* brainHost.access(brainId)
      if (found._tag !== "Stopped" || !(yield* changesOf(brainId)).isStoppedByChange) return found
      yield* admit(brainId).pipe(Effect.ignore)
      return yield* brainHost.access(brainId)
    })

    return Service.of({
      start: Effect.fn("Brains.start")(function* (input: Session.StartInput, placement: Placement) {
        if (input.initialMessage) yield* validatePrompt(input.initialMessage.prompt)
        yield* admit(placement.brainId, input.sessionId)
        yield* ensureStart(input, placement, yield* nextAttempt(input, placement))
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
        member: Member,
        options: { readonly unreachable?: boolean } = {},
      ) {
        yield* Effect.annotateCurrentSpan("ren.session.id", sessionId)
        const session = yield* brainOf(sessionId)
        const to = yield* changingTo(session.brainId)
        if (Option.isSome(to))
          return {
            status: "starting",
            phase: "changing the brain",
            changingTo: to.value,
          } satisfies Session.ClientAccess
        // oxlint-disable-next-line ren/no-comments -- The app could not reach the brain's URL: Ren checks the machine before Ren answers.
        if (options.unreachable) yield* brainHost.unavailable(session.brainId)
        const state = yield* openBrain(session.brainId)
        if (state._tag !== "Ready") return notReady(state)
        if (!session.startedAt) return yield* startingChat(session)
        const signed = yield* client.clientToken(state.target, {
          sid: sessionId,
          sub: member.userId,
          member: member.memberId,
          ...(member.name && { name: member.name }),
          ...(member.byAgent && { byAgent: member.byAgent }),
        })
        return {
          status: "ready",
          url: state.target.url,
          token: signed.token,
          expiresAt: DateTime.makeUnsafe(signed.exp * 1000),
        } satisfies Session.ClientAccess
      }, Observability.Trace.chatOpen),
      prepare: Effect.fn("Brains.prepare")(function* (spaceId: Space.ID) {
        const brain = yield* spaceBrain(spaceId)
        if (Option.isNone(brain) || Option.isSome(yield* changingTo(brain.value))) return
        const now = yield* Clock.currentTimeMillis
        if (now - (prepared.get(brain.value) ?? 0) < 5 * 60_000) return
        prepared.set(brain.value, now)
        yield* brainHost.ensure(brain.value)
      }),
      handChanged: Effect.fn("Brains.handChanged")(function* (brainId: Brain.ID) {
        yield* brainHost.refreshNetwork(brainId)
        yield* brainHost.notify(brainId)
      }),
      continueChats: Effect.fn("Brains.continueChats")(function* (brainId: Brain.ID) {
        yield* admit(brainId).pipe(Effect.ignore)
        yield* brainHost.access(brainId)
      }),
      retry: Effect.fn("Brains.retry")(function* (sessionId: Session.ID) {
        const session = yield* brainOf(sessionId)
        if (Option.isSome(yield* changingTo(session.brainId))) return
        yield* admit(session.brainId).pipe(Effect.andThen(brainHost.retry(session.brainId)), Effect.ignore)
      }),
      handInfo,
      retryHand: Effect.fn("Brains.retryHand")(function* (sessionId: Session.ID) {
        if (yield* hands.retryWork(sessionId)) return
        const info = yield* handInfo(sessionId)
        // oxlint-disable-next-line ren/no-comments -- A device that waits for capacity starts by itself at the time that its provider named. Its run sleeps until then, so a retry could change only what the chat shows.
        if (info.state.status !== "failed") return
        if (info.hand.placement === "remote" || info.hand.placement === "standard") return yield* hands.retry(sessionId)
        yield* brainHost.retry((yield* brainOf(sessionId)).brainId)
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
      authenticateBrain: Effect.fn("Brains.authenticateBrain")(function* (brainToken: Redacted.Redacted) {
        const claims = yield* client.verify(Redacted.value(brainToken))
        if (Option.isNone(claims) || claims.value.scope !== "host")
          return yield* new UnauthorizedError({ message: "The brain token is not valid" })
        const brain = (yield* database.db
          .select({
            organizationId: Database.Schema.brain.organization_id,
            spaceId: Database.Schema.brain.space_id,
            generation: Database.Schema.machine.generation,
          })
          .from(Database.Schema.brain)
          .innerJoin(Database.Schema.machine, eq(Database.Schema.machine.id, Database.Schema.brain.machine_id))
          .where(eq(Database.Schema.brain.id, claims.value.brain))
          .pipe(Effect.orDie)).at(0)
        if (!brain || brain.organizationId !== claims.value.org)
          return yield* new ForbiddenError({ message: "The brain token names no brain of its organization" })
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
      pull: Effect.fn("Brains.pull")(function* (caller: CallingBrain["Service"], request: PullRequest) {
        // oxlint-disable-next-line ren/no-comments -- Before the apps: it decides which of them can sign in.
        const egress = yield* brainHost.egressLogin(caller, request)
        const scope = yield* Credentials.scopeOf(database.db, {
          kind: "brain",
          id: caller.brainId,
          generation: caller.generation,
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
          .pull(caller.brainId, request.chatsNeeded)
          .pipe(
            Effect.catchTag("Settings.NotFound", (error) =>
              Effect.fail(new ForbiddenError({ message: error.message })),
            ),
          )
        const machine = yield* MachineRows.change(database, (transaction) =>
          Effect.gen(function* () {
            const found = (yield* MachineRows.lockBrain(transaction, caller)).at(0)
            if (!found) return Option.none()
            yield* transaction
              .update(Database.Schema.brain)
              .set({ key_ids: [...request.keyIds], features: [...(request.features ?? [])] })
              .where(eq(Database.Schema.brain.id, caller.brainId))
            return Option.some(found.machine)
          }),
        )
        // oxlint-disable-next-line ren/no-comments -- Ren can retire the calling machine after it checked the token. Its report is then not about the machine that the brain has now.
        if (Option.isNone(machine) || !(yield* brainHost.observe(caller, request.sessions)))
          return yield* new GenerationRetiredError({
            message: `Generation ${caller.generation} of brain ${caller.brainId} is retired`,
          })
        // oxlint-disable-next-line ren/no-comments -- Refused means that Ren retired this machine during the pull. What it holds no longer counts.
        yield* SessionSync.recordHeld(
          database,
          caller,
          request.sessions.flatMap((session) =>
            Predicate.isNumber(session.seq) ? [{ id: session.id, seq: session.seq }] : [],
          ),
        ).pipe(Effect.catchTag("ForbiddenError", () => Effect.void))
        // oxlint-disable-next-line ren/no-comments -- A chat in a turn, or whose files or diff a person asked for, keeps its reservation on its hand. A pull alone does not.
        yield* hands.renew(request.sessions.flatMap((session) => (session.busy || session.touched ? [session.id] : [])))
        const roots = request.roots ?? []
        const kept =
          roots.length === 0
            ? []
            : yield* database.db
                .select({ id: Database.Schema.agent_session.id })
                .from(Database.Schema.agent_session)
                .where(inArray(Database.Schema.agent_session.id, [...roots]))
                .pipe(Effect.orDie)
        const registered = yield* Effect.all({
          providers: models.providers(caller.organizationId),
          closed: models.closed(caller.organizationId),
        }).pipe(
          Effect.tapError((error) =>
            Effect.logWarning("Provider registration is unavailable for a pull; the brain keeps its providers", error),
          ),
          Effect.option,
        )
        yield* compute.giveHands(caller.brainId)
        const found = yield* hands.find(
          pulled.chats.map((chat) => chat.id),
          yield* brainHost.hand(caller.brainId),
        )
        const deviceDrives = yield* deviceDrive.drivesOf(pulled.chats.map((chat) => chat.id))
        const channels = yield* database
          .transaction((transaction) =>
            ChannelInstallQueries.servers(transaction, caller.organizationId, caller.spaceId),
          )
          .pipe(Effect.orDie)
        const takesNotes = request.features?.includes(Feature.notes) ?? false
        if (!takesNotes) yield* sendNotes(caller)
        const { env, decryptList } = yield* credentialEnv.of(
          { kind: "brain", id: caller.brainId, generation: caller.generation },
          Option.match(apps, { onNone: () => [], onSome: (catalog) => catalog.catalog.mcps }),
        )
        return {
          publicKeys: client.publicKeys,
          ...Option.match(egress, { onNone: () => ({}), onSome: (found) => ({ egress: found }) }),
          ...Option.getOrElse(registered, () => ({})),
          ...Option.match(apps, {
            onNone: () => ({}),
            onSome: (catalog) => (catalog.fingerprint === request.appsFingerprint ? {} : { apps: catalog }),
          }),
          channels,
          layers: pulled.layers,
          memory: yield* Memory.roots(database.db, caller).pipe(Effect.orDie),
          computeRevision: yield* compute.revision(caller.brainId),
          chats: pulled.chats.map((chat) => {
            const hand = found.get(chat.id)
            const row = { id: chat.id, agent: chat.agent, archived: chat.archived, canMove: true }
            if (!hand) return Object.assign(row, { hasHand: false })
            const capability = Option.getOrUndefined(hand.capability)
            const hasHand = hand.placement === "standard" ? Boolean(hand.folder) : hand.placement !== "none"
            const onDevice = deviceDrives.get(chat.id)
            return Object.assign(
              row,
              {
                hasHand,
                ...(onDevice && { deviceDrives: onDevice }),
                hand: {
                  ...Struct.pick(hand, ["name", "machineId", "generation", "folder", "canGetKeys", "status"]),
                  placement: hasHand ? hand.placement : "none",
                  changedAt: DateTime.fromDateUnsafe(hand.changedAt),
                },
              },
              hand.folder && { directory: hand.folder },
              capability && { drives: drives.availability(caller, capability) },
            )
          }),
          deleted: roots.filter((id) => !kept.some((row) => row.id === id)),
          env: request.features?.includes(Feature.delivered)
            ? env
            : { variables: { ...env.variables, ...env.delivered }, placeholders: env.placeholders },
          decryptList,
          isStopping: Boolean(machine.value.stopping),
          ...(takesNotes && { notes: (yield* DeviceWaits.notesFor(database, caller)).map(SessionNotes.pullNote) }),
        } satisfies PullReply
      }),
      refreshModels: Effect.fn("Brains.refreshModels")(function* (caller: CallingBrain["Service"]) {
        const access = yield* models.brainAccess(caller.brainId, caller.organizationId, caller.spaceId).pipe(
          Effect.tapError((error) => Effect.logWarning("Model access refresh failed", error)),
          Effect.mapError(() => new ModelsUnavailableError({ message: "Model access is unavailable" })),
        )
        return { access, brainToken: Redacted.make(yield* client.brainToken(caller)) } satisfies Brain.ModelGrant
      }),
      refreshBrainToken: Effect.fn("Brains.refreshBrainToken")(function* (caller: CallingBrain["Service"]) {
        return { brainToken: Redacted.make(yield* client.brainToken(caller)) }
      }),
      accessHand: Effect.fn("Brains.accessHand")(function* (
        caller: CallingBrain["Service"],
        sessionId: Session.ID,
        options: { readonly unreachable?: boolean; readonly features?: ReadonlyArray<string> } = {},
      ) {
        const subject = yield* inBrain(caller, sessionId)
        yield* compute
          .giveHands(caller.brainId)
          .pipe(
            Effect.catch((error) =>
              Effect.flatMap(DateTime.now, (since) =>
                Effect.fail(new HandStartingError({ message: error.message, since })),
              ),
            ),
          )
        return yield* hands.access(subject, ownHand(caller.brainId), options).pipe(
          Effect.catchTags({
            "Hands.NotFound": (error) =>
              Effect.fail(
                new HandNotFoundError({
                  message: refusals[error.reason] ?? error.message,
                  reason: error.reason,
                  name: error.deviceName ?? null,
                }),
              ),
            "Hands.Unavailable": (error) =>
              Effect.fail(
                new HandFailedError({ message: error.message, reason: error.reason, retryAt: error.retryAt }),
              ),
            "Hands.Offline": (error) =>
              Effect.fail(new HandOfflineError({ message: error.message, name: error.deviceName, since: error.since })),
            "Hands.Starting": (error) =>
              Effect.fail(new HandStartingError({ message: "The device is still starting.", since: error.since })),
            "Hands.Moving": (error) => Effect.fail(new SessionMovingError({ message: error.message })),
          }),
        )
      }),
      directoryOf: Effect.fn("Brains.directoryOf")(function* (caller: CallingBrain["Service"], sessionId: Session.ID) {
        const subject = yield* inBrain(caller, sessionId)
        yield* compute.giveHands(caller.brainId)
        const found = yield* hands.find([subject.sessionId], yield* brainHost.hand(caller.brainId))
        return Option.fromNullishOr(found.get(subject.sessionId)?.folder)
      }),
      renewHand: Effect.fn("Brains.renewHand")(function* (caller: CallingBrain["Service"], sessionId: Session.ID) {
        // oxlint-disable-next-line ren/no-comments -- A brain calls it at the end of each turn: the turn keeps the chat's reservation on its hand.
        yield* hands.renew([(yield* inBrain(caller, sessionId)).sessionId])
      }),
    })
  }),
).pipe(Layer.provide([Access.layer, AppResolve.layer, SpaceCompute.layer, DeviceDrive.layer]))

export const brainAuthentication = Layer.effect(
  BrainAuthentication,
  Effect.gen(function* () {
    const brain = yield* Service
    return BrainAuthentication.of({
      bearer: Effect.fn("Brains.brainAuthentication")(function* (httpEffect, options) {
        const caller = yield* brain.authenticateBrain(options.credential)
        const attributes = {
          "ren.brain.id": caller.brainId,
          "ren.organization.id": caller.organizationId,
          "ren.space.id": caller.spaceId,
        }
        return yield* httpEffect.pipe(
          Effect.provideService(CallingBrain, caller),
          Effect.annotateLogs(attributes),
          Effect.annotateSpans(attributes),
        )
      }),
    })
  }),
)
