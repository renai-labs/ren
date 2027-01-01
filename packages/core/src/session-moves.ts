export * as SessionMoves from "./session-moves.js"

import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { MoveRefusedError } from "@ren/brain-api/errors"
import { HandClient } from "@ren/hand-api/hand-client"
import type { SessionFilesApi } from "@ren/hand-api/session-files-api"
import { Database } from "@ren/db/database"
import { Credential } from "@ren/schema/credential"
import type { Device } from "@ren/schema/device"
import { Machine } from "@ren/schema/machine"
import { Session } from "@ren/schema/session"
import { SessionFiles } from "@ren/schema/session-files"
import { SessionHand } from "@ren/schema/session-hand"
import type { Space } from "@ren/schema/space"
import { SessionNote } from "@ren/schema/session-note"
import type { SessionMessage } from "@ren/schema/session/message"
import { and, eq, gt, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm"
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import { alias } from "drizzle-orm/pg-core"
import {
  Cause,
  Clock,
  Context,
  DateTime,
  Duration,
  Effect,
  Equal,
  Layer,
  Option,
  Record,
  Schedule,
  Schema,
  Stream,
  Struct,
} from "effect"
import { HttpClientError } from "effect/http"
import { WorkflowEngine } from "effect/workflow"
import { BrainClient } from "./brain-client.js"
import { BrainHost } from "./brain-host.js"
import { Checkpoints } from "./checkpoints.js"
import { CredentialEnv } from "./credential-env.js"
import { DurableRunner } from "./durable-runner.js"
import { HandChoices } from "./hand-choices.js"
import { Hands } from "./hands.js"
import { MachineLifecycle } from "./machine-lifecycle.js"
import { MachineRows } from "./machine-rows.js"
import { MoveProgress } from "./move-progress.js"
import { ObjectStorage } from "./object-storage.js"
import { SessionHands } from "./session-hands.js"
import { SessionNotes } from "./session-notes.js"
import { OpenCodeStore } from "./session/opencode-store.js"
import { SpaceCompute } from "./space-compute.js"

const moves = Database.Schema.session_move
const spaces = Database.Schema.space
const hands = Database.Schema.session_hand
const chats = Database.Schema.agent_session
const brains = Database.Schema.brain
const machines = Database.Schema.machine
const devices = Database.Schema.device
const copies = Database.Schema.session_checkpoint
const notes = Database.Schema.session_note
const messages = Database.Schema.opencode_message
const users = Database.Schema.user

const maxBytes = 500_000_000

// oxlint-disable-next-line ren/no-comments -- The size before compression that no pack brings under the limit. Between the two, the hand stops the pack itself.
const surelyTooLarge = 4 * maxBytes

export const timing = {
  start: Duration.minutes(3),
  files: Duration.minutes(5),
  stop: Duration.seconds(60),
  hold: Duration.minutes(15),
  link: Duration.minutes(15),
  // oxlint-disable-next-line ren/no-comments -- A brain token of the old hand lives at most 15 minutes. A refusal until then still finds the hand that the chat left.
  leaving: Duration.minutes(16),
  failed: Duration.hours(24),
  // oxlint-disable-next-line ren/no-comments -- All steps before the switch together. The limits of the single steps are inside it.
  total: Duration.minutes(60),
  // oxlint-disable-next-line ren/no-comments -- The note of a chat that left its files says that they are still there, so the old machine stays for a while.
  leftFiles: Duration.days(7),
  unneededPack: Duration.hours(2),
}

const maxRestarts = 2

// oxlint-disable-next-line ren/no-comments -- How long a move waits for a person's computer whose line dropped, as a command there does.
export const OfflineWait = Context.Reference<Duration.Input>("@ren/core/SessionMoves/OfflineWait", {
  defaultValue: () => Duration.seconds(30),
})

export class Refused extends Schema.TaggedError<Refused>()("SessionMoves.Refused", {
  message: Schema.String,
  // oxlint-disable-next-line ren/no-comments -- `running`: another move of the chat goes on. `ended`: the move that the caller names does not. `noDevice`: the chat has none that it can leave.
  reason: Schema.Literals(["running", "ended", "noDevice"]),
}) {}

export class NotFound extends Schema.TaggedError<NotFound>()("SessionMoves.NotFound", { message: Schema.String }) {}

export class Unavailable extends Schema.TaggedError<Unavailable>()("SessionMoves.Unavailable", {
  message: Schema.String,
}) {}

// oxlint-disable-next-line ren/no-comments -- The move ends here, and the chat stays where it was. `reason` is a sentence for a person.
class Failed extends Schema.TaggedError<Failed>()("SessionMoves.Failed", {
  reason: Schema.String,
  // oxlint-disable-next-line ren/no-comments -- The line of a person's computer dropped. It is often back within seconds.
  isOffline: Schema.optionalKey(Schema.Boolean),
  // oxlint-disable-next-line ren/no-comments -- The device that the chat leaves or its files are the reason, so a move without the files can work.
  isOfFiles: Schema.optionalKey(Schema.Boolean),
}) {}

type Side = "old" | "new"

type Row = typeof moves.$inferSelect

export type Claim = (
  transaction: Database.Transaction,
  fromHandId: SessionHand.ID,
) => Effect.Effect<void, MoveRefusedError | EffectDrizzleQueryError>

export interface Interface {
  readonly start: (input: {
    readonly sessionId: Session.ID
    readonly to: SessionHand.Choice
    // oxlint-disable-next-line ren/no-comments -- Without it: the last copy if the chat's computer is offline and Ren has one, else the files as they are.
    readonly files?: SessionHand.Files | undefined
    readonly asker: SessionHand.Asker
    // oxlint-disable-next-line ren/no-comments -- In the transaction that accepts a new move, with the hand that the chat has then: what must still be true, and what the move uses up.
    readonly claim?: Claim
  }) => Effect.Effect<Option.Option<SessionFiles.MoveID>, Refused | NotFound | MoveRefusedError>
  readonly cancel: (sessionId: Session.ID, moveId: SessionFiles.MoveID) => Effect.Effect<void, Refused>
  readonly preview: (
    sessionId: Session.ID,
    to: SessionHand.Choice,
  ) => Effect.Effect<SessionHand.Preview, NotFound | Refused | Unavailable>
  // oxlint-disable-next-line ren/no-comments -- Continues each move that has no run, and removes what ended moves left.
  readonly sweep: Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- Deletes the packs of moves that are gone. A pack that is younger than this stays, because its move can be on its way.
  readonly removePacks: (olderThan: Duration.Duration) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/SessionMoves") {}

export const MoveRun = DurableRunner.make("SessionMoveRun", {
  payload: { moveId: SessionFiles.MoveID, sessionId: Session.ID, epoch: Schema.Int },
  idempotencyKey: (payload) => `move:${payload.moveId}:${payload.epoch}`,
})

const logged = (what: string) => (cause: Cause.Cause<unknown>) =>
  Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logError(what, cause)

// oxlint-disable-next-line ren/no-comments -- Work that Ren does again and again. A round that breaks, such as when the database or the storage is away, ends only itself.
export const rounds = <E, R>(name: string, round: Effect.Effect<void, E, R>, every: Duration.Input) =>
  round.pipe(Effect.catchCause(logged(`${name} failed; it runs again later`)), Effect.repeat(Schedule.spaced(every)))

const failedOn = (side: Side, reason: string) => new Failed({ reason, isOfFiles: side === "old" })

const wentOffline = (side: Side, name: string) =>
  new Failed({ reason: `${name} went offline.`, isOffline: true, isOfFiles: side === "old" })

// oxlint-disable-next-line ren/no-comments -- A step can run again, so it does while the computer comes back. The time counts from the drop: a step that ran for longer than the wait itself had a line, so its drop is a new one.
const whileAway = <A, E, R>(step: Effect.Effect<A, E | Failed, R>, wait: Duration.Input) =>
  Effect.gen(function* () {
    const longest = Duration.toMillis(wait)
    const drop = { since: Number.NEGATIVE_INFINITY }
    const attempt = Effect.gen(function* () {
      const startedAt = yield* Clock.currentTimeMillis
      return yield* step.pipe(
        Effect.tapError(() =>
          Effect.map(Clock.currentTimeMillis, (at) => {
            if (at - startedAt > longest || drop.since === Number.NEGATIVE_INFINITY) drop.since = at
          }),
        ),
      )
    })
    return yield* attempt.pipe(
      Effect.retry({
        while: (error) =>
          error instanceof Failed && error.isOffline
            ? Effect.map(Clock.currentTimeMillis, (at) => at - drop.since < longest)
            : false,
        schedule: Schedule.spaced("1 second"),
      }),
    )
  })

const encodeChoice = Schema.encodeSync(SessionHand.Choice)
const encodeAsker = Schema.encodeSync(SessionHand.Asker)
const decodeAsker = Schema.decodeUnknownSync(SessionHand.Asker)

// oxlint-disable-next-line ren/no-comments -- The note names these folders and files, and the machine that has them stays for a while.
const olderFolder = "an older folder of this chat, which can have work of it: "
const onlyThere = "work that Ren cannot copy: "

const isStillThere = (entry: string) => entry.startsWith(olderFolder) || entry.startsWith(onlyThere)

const olderFoldersOf = (found: { readonly olderFolders?: ReadonlyArray<string> }) =>
  (found.olderFolders ?? []).map((folder) => `${olderFolder}${folder}`)

const packFolder = "moves/"

// oxlint-disable-next-line ren/no-comments -- A move that takes the last copy has a key in this folder from its start. Its `files` say `move`: an older Ren that runs beside this one then asks the computer for the files, and never reports a copy that it did not take.
const copyFolder = "checkpoints/"

const isCopy = (row: { readonly files: SessionHand.Files; readonly pack_key: string | null }) =>
  row.files === "move" && Boolean(row.pack_key?.startsWith(copyFolder))

const stored = (files: SessionHand.Files) =>
  files === "checkpoint" ? ({ files: "move", pack_key: copyFolder } as const) : { files, pack_key: null }

const packKeyOf = (moveId: SessionFiles.MoveID) => `${packFolder}${moveId}.tar.gz`

const sizeText = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`

const packReason = (error: SessionFilesApi.PackFailedError) => {
  if (error.reason === "tooLarge")
    return `The work that is not on GitHub is ${error.sizeBytes ? `${sizeText(error.sizeBytes)}, ` : ""}more than the limit of ${sizeText(maxBytes)}.`
  if (error.reason === "tooSlow") return "Copying the files took longer than 5 minutes."
  return error.message
}

// oxlint-disable-next-line ren/no-comments -- The same choice again. An agent whose answer was lost calls again with the same message.
const isSameMove = (
  running: Pick<Row, "files" | "pack_key" | "step"> & { readonly to: unknown; readonly asker: unknown },
  next: Pick<Row, "files" | "pack_key"> & { readonly to: SessionHand.Choice; readonly asker: SessionHand.Asker },
) => {
  if (running.step === "continue" || !Equal.equals(MoveProgress.decodeChoice(running.to), next.to)) return false
  if (next.asker.type !== "agent") return running.files === next.files && isCopy(running) === isCopy(next)
  const asker = decodeAsker(running.asker)
  return asker.type === "agent" && asker.messageId === next.asker.messageId
}

const folderIsGone = (hand: { readonly name: string; readonly folder: string }) =>
  `The folder of this chat is not on ${hand.name} any more: ${hand.folder}. Move it back there, or move the chat without its files.`

const unpackReason = (error: SessionFilesApi.UnpackFailedError) => {
  const paths = (error.paths ?? []).join(" and ")
  if (error.reason === "sameName") return `${paths || "Two files"} are one file on the new device.`
  if (error.reason === "noSpace") return "The new device has no space for the files."
  if (error.reason === "tooSlow") return "Copying the files took longer than 5 minutes."
  if (error.reason === "newerFormat") return "The new device has older code. Try again when Ren has updated it."
  return error.message
}

const hasWorkedSince = (row: Row, heldSince: Date | null) =>
  Boolean(row.pack_key && heldSince && heldSince.getTime() !== row.held_since?.getTime())

const byOf = (asker: SessionHand.Asker) => {
  if (asker.type === "agent") return asker.reason === "asked" ? "agentAsked" : "agentOffline"
  return asker.type
}

// oxlint-disable-next-line ren/no-comments -- Ren reserves a place on a machine for the chat, of a template or its own standard one.
const isOnNewMachine = (
  to: SessionHand.Choice,
): to is Extract<SessionHand.Choice, { readonly placement: "remote" | "standard" }> =>
  to.placement === "remote" || to.placement === "standard"

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const handService = yield* Hands.Service
    const brainHost = yield* BrainHost.Service
    const client = yield* BrainClient.Service
    const compute = yield* SpaceCompute.Service
    const checkpoints = yield* Checkpoints.Service
    const credentialEnv = yield* CredentialEnv.Service
    const storage = yield* ObjectStorage.Service
    // oxlint-disable-next-line ren/no-comments -- By default the client signs the checksum of an empty body into an upload link, and the store then refuses every file.
    const signer = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new S3Client({
            ...storage.client,
            forcePathStyle: Option.isSome(storage.endpoint),
            requestChecksumCalculation: "WHEN_REQUIRED",
          }),
      ),
      (s3) => Effect.sync(() => s3.destroy()),
    )
    const engine = yield* WorkflowEngine.WorkflowEngine
    const offlineWait = yield* OfflineWait

    const now = Effect.map(Clock.currentTimeMillis, (at) => new Date(at))

    const find = (moveId: SessionFiles.MoveID) =>
      database.db
        .select()
        .from(moves)
        .where(eq(moves.id, moveId))
        .pipe(
          Effect.orDie,
          Effect.map((rows) => Option.fromNullishOr(rows.at(0))),
        )

    const chatOf = Effect.fnUntraced(function* (sessionId: Session.ID) {
      const row = (yield* database.db
        .select({
          sessionId: chats.id,
          brainId: chats.brain_id,
          spaceId: chats.space_id,
          organizationId: chats.organization_id,
          createdBy: chats.created_by,
          parentId: chats.parent_id,
          generation: machines.generation,
        })
        .from(chats)
        .innerJoin(brains, eq(brains.id, chats.brain_id))
        .innerJoin(machines, eq(machines.id, brains.machine_id))
        .where(eq(chats.id, sessionId))
        .pipe(Effect.orDie)).at(0)
      if (!row) return yield* new NotFound({ message: `Session ${sessionId} does not exist` })
      return row
    })
    type Chat = Effect.Success<ReturnType<typeof chatOf>>

    // oxlint-disable-next-line ren/no-comments -- Every write of a step holds only while the move is still at that step. A move that a person ended in between changes nothing.
    const isAt = (row: Row) => and(eq(moves.id, row.id), eq(moves.step, row.step), isNull(moves.failed_at))
    const advance = (row: Row, values: Partial<typeof moves.$inferInsert>) =>
      database.db
        .update(moves)
        .set({ ...values, step_since: sql`now()` })
        .where(isAt(row))
        .pipe(Effect.orDie, Effect.asVoid)

    // oxlint-disable-next-line ren/no-comments -- The hand that the chat uses now. A null machine: it never had one, so it has no files there.
    const handOf = Effect.fnUntraced(function* (sessionId: Session.ID) {
      const row = (yield* database.db
        .select({
          id: hands.id,
          placement: hands.placement,
          templateId: hands.template_id,
          deviceId: hands.device_id,
          machineId: hands.machine_id,
        })
        .from(hands)
        .where(and(eq(hands.session_id, sessionId), eq(hands.state, "current")))
        .pipe(Effect.orDie)).at(0)
      if (!row) return yield* new NotFound({ message: `Session ${sessionId} has no hand` })
      return row
    })

    const choiceOf = (hand: Effect.Success<ReturnType<typeof handOf>>) =>
      SessionHands.choiceOf(hand) ?? { placement: "none" as const }

    const hasFiles = (hand: Effect.Success<ReturnType<typeof handOf>>) =>
      hand.placement === "colocated" || (hand.placement !== "none" && Boolean(hand.machineId))

    const isStarting = (error: { readonly _tag: string }) =>
      error._tag === "Hands.Starting" || error._tag === "BrainUnavailable" || error._tag === "HandStarting"

    // oxlint-disable-next-line ren/no-comments -- A machine that sleeps or that does not exist yet starts here.
    const reach = Effect.fnUntraced(function* (
      chat: Chat,
      place: Exclude<Hands.Place, { readonly own: Hands.Hand }> | "own",
      name: string,
      side: Side,
    ) {
      const own = Effect.gen(function* () {
        yield* brainHost.target(chat.brainId)
        const found = yield* brainHost.hand(chat.brainId)
        return yield* Option.match(found, {
          onNone: () =>
            Effect.fail(new Hands.NotFound({ reason: "noHand", message: "The space has no device of its own." })),
          onSome: Effect.succeed,
        })
      })
      const once = Effect.gen(function* () {
        return yield* handService.reach(chat, place === "own" ? { own: yield* own } : place)
      })
      return yield* once.pipe(
        Effect.retry({ while: isStarting, schedule: Schedule.spaced("1 second") }),
        Effect.timeoutOrElse({
          duration: timing.start,
          orElse: () => Effect.fail(failedOn(side, `${name} did not start in 3 minutes.`)),
        }),
        Effect.catchTags({
          "Hands.NotFound": (error) =>
            Effect.fail(
              failedOn(
                side,
                error.reason === "deviceRemoved" || error.reason === "spaceRemoved"
                  ? error.message
                  : `${name} is gone.`,
              ),
            ),
          "Hands.Offline": () => Effect.fail(wentOffline(side, name)),
          "Hands.Unavailable": (error) => Effect.fail(failedOn(side, error.message)),
          "Hands.Starting": () => Effect.fail(failedOn(side, `${name} did not start in 3 minutes.`)),
          BrainUnavailable: () => Effect.fail(failedOn(side, `${name} did not start in 3 minutes.`)),
          BrainFailed: (error) => Effect.fail(failedOn(side, error.reason)),
        }),
      )
    })

    const noAnswer = (hand: { readonly name: string; readonly side: Side }) => (error: unknown) => {
      const because = HandClient.refusalOf(error)?.reason
      return Effect.fail(
        because === "deviceOffline" || because === "lineDropped"
          ? wentOffline(hand.side, hand.name)
          : failedOn(hand.side, `${hand.name} does not answer.`),
      )
    }

    // oxlint-disable-next-line ren/no-comments -- A placement `colocated`, or a machine that is gone: the brain's own machine answers for both.
    const placeOf = (choice: SessionHand.Choice, machineId: Machine.ID | null) => {
      if (choice.placement === "device") return { deviceId: choice.deviceId }
      return choice.placement === "colocated" || !machineId ? "own" : { machineId }
    }

    const reachOld = Effect.fnUntraced(function* (chat: Chat) {
      const hand = yield* handOf(chat.sessionId)
      const choice = choiceOf(hand)
      const name = yield* MoveProgress.nameOf(database, choice)
      const found = yield* reach(chat, placeOf(choice, hand.machineId), name, "old")
      return { ...found, name, side: "old" as const }
    })

    const reachNew = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      const to = MoveProgress.decodeChoice(row.to_hand)
      const name = yield* MoveProgress.nameOf(database, to)
      if (isOnNewMachine(to) && !row.to_machine_id) return yield* new Failed({ reason: `${name} is gone.` })
      const found = yield* reach(chat, placeOf(to, row.to_machine_id), name, "new")
      return { ...found, name, side: "new" as const }
    })

    const upload = (key: string) =>
      Effect.promise(() =>
        getSignedUrl(signer, new PutObjectCommand({ Bucket: storage.bucket, Key: key }), {
          expiresIn: Duration.toSeconds(timing.link),
        }),
      )
    const download = (key: string) =>
      Effect.promise(() =>
        getSignedUrl(signer, new GetObjectCommand({ Bucket: storage.bucket, Key: key }), {
          expiresIn: Duration.toSeconds(timing.link),
        }),
      )
    // oxlint-disable-next-line ren/no-comments -- Once, and the end of a move does not depend on it: the clean-up deletes what stays.
    const deletePack = (moveId: SessionFiles.MoveID) =>
      Effect.tryPromise((signal) =>
        storage.s3.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: packKeyOf(moveId) }), {
          abortSignal: signal,
        }),
      ).pipe(
        Effect.timeout("10 seconds"),
        Effect.catch((error) =>
          Effect.logWarning(`The pack of the move ${moveId} stays until the next clean-up of packs`, error),
        ),
      )

    const envOf = (chat: Chat) =>
      Effect.map(
        credentialEnv.of({ kind: "brain", id: chat.brainId, generation: chat.generation }, []),
        (pulled) => pulled.env,
      )

    // oxlint-disable-next-line ren/no-comments -- The names only, never a value. They work on a machine of Ren and not on a person's own computer.
    const keysMissingOn = (chat: Chat, to: SessionHand.Choice) =>
      to.placement === "device"
        ? Effect.map(envOf(chat), (env) =>
            [
              ...Object.keys(env.delivered),
              ...Object.keys(Record.filter(env.placeholders, (value, name) => value === Credential.placeholder(name))),
            ].toSorted(),
          )
        : Effect.succeed([])

    const prepareOn = Effect.fnUntraced(function* (
      row: Row,
      chat: Chat,
      target: Effect.Success<ReturnType<typeof reachNew>>,
    ) {
      const env = yield* envOf(chat)
      yield* target.client["sessionFiles.prepare"]({
        folder: target.folder,
        moveId: row.id,
        repositories: (row.repositories ?? []).map(target.canGetKeys ? SessionFiles.forCloud : SessionFiles.forOwner),
        variables: target.canGetKeys ? { ...env.variables, ...(target.egress && env.placeholders) } : {},
      }).pipe(
        Effect.catchTag("RepositoryFailedError", (error) =>
          Effect.fail(
            new Failed({
              reason: `${target.name} can't download ${error.url}: ${error.message}`,
              isOfFiles: true,
            }),
          ),
        ),
        Effect.catchTag("SessionFilesError", (error) =>
          Effect.fail(new Failed({ reason: error.message, isOfFiles: true })),
        ),
        Effect.catchTag(["RpcClientError", "UnauthorizedError", "TokenExpiredError"], noAnswer(target)),
      )
    })

    // oxlint-disable-next-line ren/no-comments -- An executor from before moves answers these calls with a defect.
    const checkCode = Effect.fnUntraced(function* (
      hand: Effect.Success<ReturnType<typeof reachOld | typeof reachNew>>,
    ) {
      const hello = yield* hand.client["executor.hello"]().pipe(
        Effect.catchTag(["RpcClientError", "UnauthorizedError", "TokenExpiredError"], noAnswer(hand)),
      )
      if (!hello.abilities?.includes(Machine.Ability.sessionFiles))
        return yield* failedOn(hand.side, `${hand.name} has older code. Try again when Ren has updated it.`)
    })

    const inspect = Effect.fnUntraced(function* (chat: Chat) {
      const old = yield* reachOld(chat)
      yield* checkCode(old)
      const found = yield* old.client["sessionFiles.inspect"]({ folder: old.folder }).pipe(
        Effect.catchTag("SessionFilesError", (error) => Effect.fail(failedOn("old", error.message))),
        Effect.catchTag(["RpcClientError", "UnauthorizedError", "TokenExpiredError"], noAnswer(old)),
      )
      if (found.isMissing && old.mustExist) return yield* failedOn("old", folderIsGone(old))
      return found
    })

    const arrive = Effect.fnUntraced(function* (row: Row, chat: Chat, to: SessionHand.Choice) {
      const name = yield* MoveProgress.nameOf(database, to)
      if (to.placement === "none") return yield* new Failed({ reason: `This Ren cannot move a chat to ${name} yet.` })
      const machineId = isOnNewMachine(to)
        ? yield* handService
            .reserve(row.id, to.placement === "remote" ? to.machineTemplateId : null)
            .pipe(Effect.catchTag("Hands.NotFound", (error) => Effect.fail(new Failed({ reason: error.message }))))
        : Option.some(null)
      if (Option.isNone(machineId)) return Option.none()
      const target = yield* reachNew({ ...row, to_machine_id: machineId.value }, chat)
      yield* checkCode(target)
      return Option.some(target)
    })

    // oxlint-disable-next-line ren/no-comments -- Ren replaced a machine of the chat, and its files are still on their way to the new one. A pack made now would be empty, and the work would be lost.
    const isWorkPending = (sessionId: Session.ID) =>
      database.db
        .select({ id: hands.id })
        .from(hands)
        .where(and(eq(hands.session_id, sessionId), hands.is_work_pending))
        .limit(1)
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows.length > 0),
        )

    const workArrived = (sessionId: Session.ID) =>
      isWorkPending(sessionId).pipe(
        Effect.repeat({ while: (isPending) => isPending, schedule: Schedule.spaced("1 second") }),
      )

    const isOffline = (hand: Effect.Success<ReturnType<typeof handOf>>) =>
      hand.placement === "device" && hand.machineId
        ? database.db
            .select({ phase: machines.phase })
            .from(machines)
            .where(eq(machines.id, hand.machineId))
            .pipe(
              Effect.orDie,
              Effect.map((rows) => rows.at(0)?.phase === "offline"),
            )
        : Effect.succeed(false)

    // oxlint-disable-next-line ren/no-comments -- The last copy that the chat's computer sent. The pin keeps it while the move reads it, also when a newer one replaces it.
    const takeCopy = Effect.fnUntraced(function* (row: Row) {
      const name = yield* MoveProgress.nameOf(database, choiceOf(yield* handOf(row.session_id)))
      const isUsable = Option.isSome(yield* checkpoints.find(row.session_id))
      const pinned = isUsable ? yield* checkpoints.pin(row.session_id) : Option.none()
      if (Option.isNone(pinned))
        return yield* failedOn(
          "old",
          `Ren has no copy of the files on ${name}. Move the chat without its files, or when ${name} is back.`,
        )
      return {
        pack_key: pinned.value.key,
        repositories: pinned.value.repositories,
        left_behind: pinned.value.takenAt
          ? [SessionNote.changedAfterCopy(name, DateTime.fromDateUnsafe(pinned.value.takenAt))]
          : [],
      }
    })

    const isBack = (row: Row) =>
      isCopy(row)
        ? Effect.map(Effect.flatMap(handOf(row.session_id), isOffline), (isAway) => !isAway)
        : Effect.succeed(false)

    // oxlint-disable-next-line ren/no-comments -- The computer is back, so its files move and not the older copy. A computer that comes and goes ends the move, because the chat stands still meanwhile.
    const useFiles = Effect.fnUntraced(function* (row: Row, values: Partial<typeof moves.$inferInsert>) {
      if (row.restarts >= maxRestarts) {
        const name = yield* MoveProgress.nameOf(database, choiceOf(yield* handOf(row.session_id)))
        return yield* failedOn("old", `${name} goes offline again and again. Try again when it stays online.`)
      }
      yield* advance(row, { ...values, restarts: row.restarts + 1, pack_key: null, left_behind: [] })
    })

    const check = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      yield* workArrived(row.session_id)
      const to = MoveProgress.decodeChoice(row.to_hand)
      if (to.placement === "none") return yield* advance(row, { step: "stop", files: "leave" })
      const arrived = yield* arrive(row, chat, to)
      if (Option.isNone(arrived)) return
      const target = arrived.value
      const old = yield* handOf(row.session_id)
      if (yield* isBack(row)) return yield* useFiles(row, { step: "check" })
      if (isCopy(row))
        return yield* advance(row, { ...(yield* takeCopy(row)), step: "prepare", to_folder: target.folder })
      if (row.files !== "move" || !hasFiles(old)) return yield* advance(row, { step: "stop", to_folder: target.folder })
      const found = yield* inspect(chat)
      if (found.sizeBytes > surelyTooLarge)
        return yield* failedOn(
          "old",
          `The work that is not on GitHub is ${sizeText(found.sizeBytes)}, more than the limit of ${sizeText(maxBytes)}.`,
        )
      yield* advance(row, {
        step: "prepare",
        to_folder: target.folder,
        found_files: found.repositories.length + found.otherFiles,
        repositories: found.repositories.map((each) =>
          Struct.omit(each, ["unpushedCommits", "changedFiles", "isWorktree"]),
        ),
      })
    })

    const prepare = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      yield* prepareOn(row, chat, yield* reachNew(row, chat))
      yield* advance(row, { step: "stop" })
    })

    // oxlint-disable-next-line ren/no-comments -- Ren takes a brain past its keep-alive for asleep, but its machine can still run. One that pulled since the move began does.
    const brainThatRuns = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      const awake = yield* brainHost.awake(chat.brainId)
      if (Option.isSome(awake)) return awake
      const pulled = yield* database.db
        .select({ id: brains.id })
        .from(brains)
        .where(and(eq(brains.id, chat.brainId), gt(brains.last_pulled_at, row.created_at)))
        .pipe(Effect.orDie)
      if (pulled.length === 0) return Option.none()
      return yield* brainHost.target(chat.brainId).pipe(
        Effect.map(Option.some),
        Effect.catch(() => Effect.fail(new Failed({ reason: "The chat did not stop in time." }))),
      )
    })

    // oxlint-disable-next-line ren/no-comments -- A brain that sleeps runs nothing. It is not woken: until the switch it gets no access to a hand of this chat.
    const hold = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      const awake = yield* brainThatRuns(row, chat)
      if (Option.isNone(awake)) return Option.none()
      const api = yield* client.brain(awake.value)
      return yield* api.brain["brain.holdSession"]({
        params: { id: chat.sessionId },
        payload: { moveId: row.id, forMs: Duration.toMillis(timing.hold) },
      }).pipe(
        Effect.retry({
          while: (error) => HttpClientError.isHttpClientError(error) && !isTooOld(error),
          schedule: Schedule.spaced("1 second"),
        }),
        Effect.timeout(timing.stop),
        Effect.map(Option.some),
        Effect.catch((error) =>
          Effect.logWarning(`The brain of chat ${chat.sessionId} did not stop it for its move`, error).pipe(
            Effect.andThen(
              Effect.fail(
                new Failed({
                  reason: isTooOld(error)
                    ? "Ren must update this chat first. Try again when its work is done."
                    : "The chat did not stop in time.",
                }),
              ),
            ),
          ),
        ),
      )
    })

    const stop = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      const held = Option.getOrUndefined(yield* hold(row, chat))
      const old = yield* handOf(row.session_id)
      const stopped = {
        held_since: held ? DateTime.toDateUtc(held.heldSince) : null,
        // oxlint-disable-next-line ren/no-comments -- Also what an earlier stop of this move found: the brain can sleep by now.
        was_running: row.was_running || (held?.wasRunning ?? false),
      }
      if (yield* isBack(row)) return yield* useFiles(row, { ...stopped, step: "pack" })
      const isCopied = isCopy(row)
      const withFiles = isCopied ? ("unpack" as const) : ("pack" as const)
      yield* advance(row, {
        ...stopped,
        // oxlint-disable-next-line ren/no-comments -- The chat stopped. A newer copy can still be on its way, and the switch looks for it.
        ...(isCopied && (yield* takeCopy(row))),
        step: row.files !== "leave" && hasFiles(old) ? withFiles : "switch",
      })
    })

    const pack = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      yield* workArrived(row.session_id)
      const old = yield* reachOld(chat)
      // oxlint-disable-next-line ren/no-comments -- To reach the machine can replace it. The look after the pack is too late for this: the files can have arrived by then.
      if (yield* isWorkPending(row.session_id)) return
      const key = packKeyOf(row.id)
      const packed = yield* old.client["sessionFiles.pack"]({
        folder: old.folder,
        mustExist: old.mustExist,
        link: { url: yield* upload(key) },
        maxBytes,
        withinMs: Duration.toMillis(timing.files),
      }).pipe(
        Effect.catchTag("PackFailedError", (error) =>
          Effect.fail(failedOn("old", error.reason === "noFolder" ? folderIsGone(old) : packReason(error))),
        ),
        Effect.catchTag(["RpcClientError", "UnauthorizedError", "TokenExpiredError"], noAnswer(old)),
      )
      // oxlint-disable-next-line ren/no-comments -- The machine was replaced meanwhile, so this pack can be of the empty new one. The step runs again.
      if (yield* isWorkPending(row.session_id)) return
      const onlyHere = new Set(packed.onlyHere)
      const isGone = row.found_files > 0 && packed.repositories.length === 0 && (yield* inspect(chat)).otherFiles === 0
      yield* advance(row, {
        step: "unpack",
        pack_key: key,
        repositories: packed.repositories,
        left_behind: [
          // oxlint-disable-next-line ren/no-comments -- First, because the note lists only so many names.
          ...olderFoldersOf(packed),
          ...[...onlyHere].map((entry) => `${onlyThere}${entry}`),
          ...packed.leftBehind.filter((entry) => !onlyHere.has(entry)),
          ...(isGone ? [`the files of the chat: they were gone from ${old.name} when Ren came to copy them`] : []),
        ],
      })
    })

    // oxlint-disable-next-line ren/no-comments -- Again for the same move: a hand that has the files answers at once, and an empty one gets them.
    const unpackOn = Effect.fnUntraced(function* (
      row: Row,
      target: Effect.Success<ReturnType<typeof reachNew>>,
      options: { readonly staysAside: boolean },
    ) {
      return yield* target.client["sessionFiles.unpack"]({
        folder: target.folder,
        moveId: row.id,
        link: { url: yield* download(row.pack_key ?? packKeyOf(row.id)) },
        withinMs: Duration.toMillis(timing.files),
        ...(options.staysAside && { staysAside: true }),
      }).pipe(
        Effect.catchTag("UnpackFailedError", (error) =>
          Effect.fail(new Failed({ reason: unpackReason(error), isOfFiles: true })),
        ),
        Effect.catchTag(["RpcClientError", "UnauthorizedError", "TokenExpiredError"], (error) =>
          Effect.catchTag(noAnswer(target)(error), "SessionMoves.Failed", ({ reason, isOffline }) =>
            Effect.fail(new Failed({ reason, isOffline: isOffline || !options.staysAside })),
          ),
        ),
      )
    })

    // oxlint-disable-next-line ren/no-comments -- Beside the chat's folder on the new device, where a person can already have files. A move that ends before its switch changes nothing there.
    const unpack = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      const target = yield* reachNew(row, chat)
      // oxlint-disable-next-line ren/no-comments -- Again, with the repositories of the pack: the chat may have pushed or cloned after the first time.
      yield* prepareOn(row, chat, target)
      yield* unpackOn(row, target, { staysAside: true })
      yield* advance(row, { step: "switch" })
    })

    // oxlint-disable-next-line ren/no-comments -- The folder is the one where the files are now: a computer can have come back with another one for its chats. A call without an answer can have done its work, so it is made again: a hand that has the files in their place tells what it renamed. If no answer comes, nobody knows: the reason says where to look, and the move ends, because the wait for the computer was here.
    const putInPlace = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      const unanswered = { folder: "" }
      const attempt = Effect.gen(function* () {
        const target = yield* reachNew(row, chat)
        const at = { machineId: target.machineId, generation: target.generation, folder: target.folder }
        if (!row.pack_key) return { at, unpacked: undefined }
        yield* prepareOn(row, chat, target)
        const unpacked = yield* unpackOn(row, target, { staysAside: false }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (error.isOffline) unanswered.folder = target.folder
            }),
          ),
        )
        return { at, unpacked }
      })
      return yield* whileAway(attempt.pipe(Effect.scoped), offlineWait).pipe(
        Effect.mapError((error) => {
          if (!(error instanceof Failed)) return error
          const renamed = ` If this chat had a folder there before, its name can now start with ${unanswered.folder}.before-.`
          return new Failed({
            reason: `${error.reason}${unanswered.folder && renamed}`,
            isOfFiles: error.isOfFiles ?? false,
          })
        }),
      )
    })

    const place = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      const { at, unpacked } = yield* putInPlace(row, chat)
      if (!unpacked) return { ...at, renamedFolder: null, leftBehind: row.left_behind }
      // oxlint-disable-next-line ren/no-comments -- A move that Ren did not end can have renamed the person's own folder and told nobody. That one comes first: the newer ones are copies that Ren made.
      const told = new Set(
        (yield* database.db
          .select({ folder: hands.folder })
          .from(hands)
          .where(eq(hands.session_id, row.session_id))
          .pipe(Effect.orDie)).map((hand) => hand.folder),
      )
      const older = (unpacked.olderFolders ?? (unpacked.renamedFolder ? [unpacked.renamedFolder] : [])).filter(
        (folder) => !told.has(folder),
      )
      const renamedFolder = row.renamed_folder ?? older.at(0) ?? null
      // oxlint-disable-next-line ren/no-comments -- If the switch fails after this, the chat is told where the folder is.
      if (renamedFolder !== row.renamed_folder) yield* advance(row, { renamed_folder: renamedFolder })
      // oxlint-disable-next-line ren/no-comments -- A copy says itself what it does not have, because its computer is away. A pack of now said it when it was made.
      const missing = isCopy(row) ? (unpacked.leftBehind ?? []) : []
      const copies = older
        .filter((folder) => folder !== renamedFolder)
        .map((folder) => `an older copy of this chat's files, in ${folder}`)
      return { ...at, renamedFolder, leftBehind: [...new Set([...copies, ...missing, ...row.left_behind])] }
    })
    type Placed = Effect.Success<ReturnType<typeof place>>

    // oxlint-disable-next-line ren/no-comments -- The chat may have worked after its files were packed. A new move with a new id packs them again: a hand that unpacked one id does not unpack it a second time.
    const restart = Effect.fnUntraced(function* (row: Row) {
      if (row.restarts >= maxRestarts)
        return yield* new Failed({
          reason: "The files of the chat changed again and again while Ren copied them. Try again.",
        })
      const moveId = SessionFiles.MoveID.create()
      const isRestarted = yield* database
        .transaction((transaction) =>
          Effect.gen(function* () {
            const gone = yield* transaction.delete(moves).where(isAt(row)).returning({ id: moves.id })
            if (gone.length === 0) return false
            yield* transaction.insert(moves).values({
              ...Struct.pick(row, [
                "session_id",
                "from_hand_id",
                "to_hand",
                "to_machine_id",
                "to_folder",
                "files",
                "repositories",
                "renamed_folder",
                "found_files",
                "created_at",
                "asker",
              ]),
              id: moveId,
              step: "prepare",
              restarts: row.restarts + 1,
              pack_key: isCopy(row) ? copyFolder : null,
            })
            return true
          }),
        )
        .pipe(Effect.orDie)
      if (isRestarted) yield* ensure({ id: moveId, session_id: row.session_id, run_epoch: 0 })
    })

    const noteOf = Effect.fnUntraced(function* (
      row: Row,
      chat: Chat,
      name: string,
      asker: SessionHand.Asker,
      placed: Placed | undefined,
    ) {
      const from = yield* handOf(row.session_id)
      const person =
        asker.type === "ren"
          ? undefined
          : (yield* database.db
              .select({ name: users.name })
              .from(users)
              .where(eq(users.id, asker.userId))
              .pipe(Effect.orDie)).at(0)
      return {
        type: "handChanged",
        name,
        folder: placed?.folder ?? null,
        work: row.files === "leave" && hasFiles(from) ? "leftBehind" : "moved",
        from: yield* MoveProgress.nameOf(database, choiceOf(from)),
        renamedFolder: placed?.renamedFolder ?? null,
        leftBehind: placed?.leftBehind ?? row.left_behind,
        keysNotAvailable: yield* keysMissingOn(chat, MoveProgress.decodeChoice(row.to_hand)),
        appsNotAvailable: [],
        by: byOf(asker),
        person: person?.name ?? null,
      } satisfies SessionNote.Info
    })

    // oxlint-disable-next-line ren/no-comments -- What the new row of the chat says about its hand. The machine or the permission of the person's computer can be gone since the check.
    const arrivalOf = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      row: Row,
      chat: Chat,
      to: SessionHand.Choice,
      name: string,
    ) {
      if (to.placement === "device") {
        const device = yield* HandChoices.deviceIn(transaction, chat.spaceId, to.deviceId)
        if (Option.isNone(device)) return yield* new Failed({ reason: `This space can no longer use ${name}.` })
        // oxlint-disable-next-line ren/no-comments -- It fell asleep since the last call.
        if (device.value.phase === "offline") return yield* wentOffline("new", name)
        return { placement: to.placement, device_id: to.deviceId, machine_id: device.value.machineId }
      }
      if (!isOnNewMachine(to)) return { placement: to.placement }
      const machine = row.to_machine_id
        ? (yield* transaction
            .select({ target: machines.target })
            .from(machines)
            .where(eq(machines.id, row.to_machine_id))
            .for("key share")).at(0)
        : undefined
      if (!machine) return yield* new Failed({ reason: `${name} is gone.` })
      return {
        placement: to.placement,
        template_id: to.placement === "remote" ? to.machineTemplateId : null,
        machine_id: row.to_machine_id,
        target: machine.target,
      }
    })

    // oxlint-disable-next-line ren/no-comments -- A chat that was on this computer before: its old folder has a new name now, or it was empty and the chat has it again. Two rows of a device cannot name one folder.
    const freeFolder = (transaction: Database.Transaction, row: Row, deviceId: Device.ID, placed: Placed) => {
      const earlier = and(
        eq(hands.session_id, row.session_id),
        eq(hands.state, "leaving"),
        eq(hands.device_id, deviceId),
        or(isNull(hands.folder), eq(sql`lower(${hands.folder})`, placed.folder.toLowerCase())),
      )
      return placed.renamedFolder
        ? transaction.update(hands).set({ folder: placed.renamedFolder }).where(earlier)
        : transaction.delete(hands).where(earlier)
    }

    // oxlint-disable-next-line ren/no-comments -- A copy that was on its way when the chat stopped has arrived.
    const hasNewerCopy = Effect.fnUntraced(function* (client: Pick<Database.Transaction, "select">, row: Row) {
      if (!isCopy(row)) return false
      const found = yield* client
        .select({ key: copies.storage_key })
        .from(copies)
        .where(and(eq(copies.session_id, row.session_id), ne(copies.storage_key, row.pack_key ?? "")))
      return found.length > 0
    })

    // oxlint-disable-next-line ren/no-comments -- Whether what was placed is still what the chat must find: the newest copy, on this build of the machine, in the folder that the computer has for its chats. The locks keep all three until the switch is written. Their order is the one of the others: a computer that connects takes the device and then the machine, a save takes the machine and then the chat, and a copy that arrives takes the hand.
    const isStillRight = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      row: Row,
      to: SessionHand.Choice,
      placed: Placed | undefined,
    ) {
      if (to.placement === "device" && placed) {
        const root = (yield* transaction
          .select({ path: devices.root })
          .from(devices)
          .where(eq(devices.id, to.deviceId))
          .for("share")).at(0)?.path
        if (root && placed.folder !== `${root}/${row.session_id}`) return false
      }
      if (placed) {
        const build = yield* transaction
          .select({ generation: machines.generation })
          .from(machines)
          .where(eq(machines.id, placed.machineId))
          .for("share")
        if (build.at(0)?.generation !== placed.generation) return false
      }
      yield* MachineRows.lockHands(transaction, [row.session_id], { noWait: false })
      yield* transaction
        .select({ id: hands.id })
        .from(hands)
        .where(and(eq(hands.session_id, row.session_id), eq(hands.state, "current")))
        .for("no key update")
      return !(yield* hasNewerCopy(transaction, row))
    })

    // oxlint-disable-next-line ren/no-comments -- An agent ends its turn after the call that moves its chat, so that turn is often over before the chat is held. It goes on all the same, but not after a person pressed Stop or wrote again.
    const goesOn = Effect.fnUntraced(function* (sessionId: Session.ID, messageId: SessionMessage.ID) {
      const saved = yield* database.db
        .select({ outcome: OpenCodeStore.state.outcome })
        .from(OpenCodeStore.chat)
        .where(eq(OpenCodeStore.chat.session_id, sessionId))
        .pipe(Effect.orDie)
      const isOfChat = and(eq(messages.session_id, sessionId), eq(messages.type, "user"), isNull(messages.removed_at))
      const asked = database.db
        .select({ seq: messages.seq })
        .from(messages)
        .where(and(isOfChat, eq(messages.id, messageId)))
      const later = yield* database.db
        .select({ id: messages.id })
        .from(messages)
        .where(and(isOfChat, gt(messages.seq, asked)))
        .limit(1)
        .pipe(Effect.orDie)
      return saved.at(0)?.outcome !== "interrupted" && later.length === 0
    })

    const change = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      const held = Option.getOrUndefined(yield* hold(row, chat))
      const heldSince = held ? DateTime.toDateUtc(held.heldSince) : null
      // oxlint-disable-next-line ren/no-comments -- Also when the brain slept at the stop and runs now: it may have written after the files were packed.
      if (hasWorkedSince(row, heldSince)) return yield* restart(row)
      if (yield* hasNewerCopy(database.db, row).pipe(Effect.orDie)) return yield* restart(row)
      const to = MoveProgress.decodeChoice(row.to_hand)
      const asker = decodeAsker(row.asker)
      const wasRunning =
        row.was_running ||
        held?.wasRunning ||
        (asker.type === "agent" && (yield* goesOn(row.session_id, asker.messageId)))
      const name = yield* MoveProgress.nameOf(database, to)
      // oxlint-disable-next-line ren/no-comments -- Also without files: a computer must be there when the chat arrives.
      const placed = to.placement === "none" ? undefined : yield* place(row, chat)
      const note = yield* noteOf(row, chat, name, asker, placed)
      const hasLeftWork = note.work === "leftBehind" || row.left_behind.some(isStillThere)
      const at = yield* now
      const isDone = yield* database
        .transaction((transaction) =>
          Effect.gen(function* () {
            if (!(yield* isStillRight(transaction, row, to, placed))) return false
            const still = yield* transaction.select({ id: moves.id }).from(moves).where(isAt(row)).for("update")
            if (still.length === 0) return true
            const arrival = yield* arrivalOf(transaction, row, chat, to, name)
            yield* transaction
              .update(hands)
              .set({
                state: "leaving",
                reserved_until: hasLeftWork ? MachineLifecycle.later(at, timing.leftFiles) : null,
              })
              .where(and(eq(hands.session_id, row.session_id), eq(hands.state, "current")))
            if (to.placement === "device" && placed) yield* freeFolder(transaction, row, to.deviceId, placed)
            yield* transaction.insert(hands).values({
              id: SessionHand.ID.create(),
              session_id: row.session_id,
              ...arrival,
              // oxlint-disable-next-line ren/no-comments -- A computer that got no files has no folder of the chat until its first command.
              folder: to.placement === "device" && !row.pack_key ? null : (placed?.folder ?? null),
              reserved_until: isOnNewMachine(to) ? MachineLifecycle.later(at, Hands.reservation) : null,
              created_at: at,
            })
            yield* SessionNotes.noteHand(transaction, {
              sessionId: row.session_id,
              senderId: asker.type === "ren" ? chat.createdBy : asker.userId,
              continues: wasRunning,
              note,
            })
            yield* transaction
              .update(moves)
              .set({ step: "continue", step_since: at, was_running: wasRunning, held_since: heldSince })
              .where(eq(moves.id, row.id))
            return true
          }),
        )
        .pipe(Effect.catchIf((error) => !(error instanceof Failed), Effect.die))
      // oxlint-disable-next-line ren/no-comments -- The step runs again.
      if (!isDone) return
      // oxlint-disable-next-line ren/no-comments -- A brain with a list of hosts must reach the new machine.
      if (isOnNewMachine(to)) yield* brainHost.refreshNetwork(chat.brainId)
      yield* brainHost.notify(chat.brainId)
    })

    // oxlint-disable-next-line ren/no-comments -- Gives the chat back. `wakes`: the chat was in a turn, so its brain wakes to continue it. A brain that Ren cannot start keeps the chat’s note, and the hold ends by itself.
    const release = Effect.fnUntraced(function* (
      chat: Pick<Chat, "sessionId" | "brainId">,
      moveId: SessionFiles.MoveID,
      options: { readonly wakes: boolean; readonly note?: typeof SessionNote.Pending.Type },
    ) {
      const target = options.wakes
        ? yield* brainHost.target(chat.brainId).pipe(
            Effect.map(Option.some),
            Effect.catchTag("BrainFailed", () => Effect.succeedNone),
          )
        : yield* brainHost.awake(chat.brainId)
      if (Option.isNone(target)) return
      const api = yield* client.brain(target.value)
      yield* api.brain["brain.releaseSession"]({
        params: { id: chat.sessionId },
        payload: { moveId, note: options.note ?? null },
      }).pipe(
        Effect.timeout(timing.stop),
        Effect.catchIf(isTooOld, () => Effect.void),
        Effect.catchTag("BrainRejectedError", (error) =>
          Effect.logWarning(`The brain refused to give chat ${chat.sessionId} back: ${error.message}`),
        ),
      )
    })

    // oxlint-disable-next-line ren/no-comments -- By then the hold ended by itself, and the chat's next pull brings its note.
    const isLate = (since: Date) =>
      Effect.map(now, (at) => at.getTime() - since.getTime() > Duration.toMillis(timing.hold))

    const lastNote = Effect.fnUntraced(function* (sessionId: Session.ID, type: SessionNote.Info["type"]) {
      const note = (yield* database.db
        .select({ id: notes.id, note: notes.note, continues: notes.continues })
        .from(notes)
        .where(and(eq(notes.session_id, sessionId), sql`${notes.note} ->> 'type' = ${type}`))
        .orderBy(sql`${notes.created_at} desc`)
        .limit(1)
        .pipe(Effect.orDie)).at(0)
      const pending = note && SessionNotes.pendingOf(note)
      return pending ? { note: pending } : {}
    })

    const finish = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      if (!(yield* isLate(row.step_since)))
        yield* release(chat, row.id, {
          wakes: row.was_running,
          ...(yield* lastNote(row.session_id, "handChanged")),
        })
      yield* database.db.delete(moves).where(eq(moves.id, row.id)).pipe(Effect.orDie)
      yield* deletePack(row.id)
    })

    const giveBack = Effect.fnUntraced(function* (row: Row, chat: Chat) {
      if (row.failed_at && !(yield* isLate(row.failed_at)))
        yield* release(chat, row.id, { wakes: row.was_running, ...(yield* lastNote(row.session_id, "moveEnded")) })
      yield* database.db
        .update(moves)
        .set({ held_since: null, was_running: false, to_machine_id: null, pack_key: null })
        .where(eq(moves.id, row.id))
        .pipe(Effect.orDie)
      yield* deletePack(row.id)
    })

    // oxlint-disable-next-line ren/no-comments -- The chat stays where it was, and it hears why in the same write. An agent that ended its turn for this move goes on: nobody else tells it that the work still waits for it.
    const fail = Effect.fnUntraced(function* (row: Row, chat: Chat, error: Failed) {
      const asker = decodeAsker(row.asker)
      const continues = row.was_running || (asker.type === "agent" && (yield* goesOn(row.session_id, asker.messageId)))
      const name = yield* MoveProgress.nameOf(database, MoveProgress.decodeChoice(row.to_hand))
      const from = yield* MoveProgress.nameOf(database, choiceOf(yield* handOf(row.session_id).pipe(Effect.orDie)))
      const at = yield* now
      yield* database
        .transaction((transaction) =>
          Effect.gen(function* () {
            const still = (yield* transaction
              .select({ renamedFolder: moves.renamed_folder })
              .from(moves)
              .where(isAt(row))
              .for("update")).at(0)
            if (!still) return
            const reason = still.renamedFolder
              ? `${error.reason} An older folder of this chat on ${name} is now ${still.renamedFolder}.`
              : error.reason
            yield* transaction
              .update(moves)
              .set({
                failure: reason,
                failed_at: at,
                step_since: at,
                was_running: continues,
                to_folder: error.isOfFiles ? (row.to_folder ?? "") : null,
              })
              .where(eq(moves.id, row.id))
            yield* SessionNotes.noteHand(transaction, {
              sessionId: row.session_id,
              senderId: asker.type === "ren" ? chat.createdBy : asker.userId,
              continues,
              note: { type: "moveEnded", name, from, reason },
            })
          }),
        )
        .pipe(Effect.orDie)
      yield* Effect.logInfo(`The move ${row.id} ended at ${row.step}: ${error.reason}`)
    })

    const gone = (row: Row) =>
      find(row.id).pipe(Effect.repeat({ until: Option.isNone, schedule: Schedule.spaced("1 second") }), Effect.asVoid)

    const leftOf = (row: Row) =>
      Effect.map(now, (at) =>
        Duration.millis(Math.max(0, row.created_at.getTime() + Duration.toMillis(timing.total) - at.getTime())),
      )

    // oxlint-disable-next-line ren/no-comments -- For a call to the computer that the chat leaves, when that one stays away. A pack that arrived is newer than the copy.
    const canTakeCopy = Effect.fnUntraced(function* (row: Row) {
      if (row.files !== "move" || row.pack_key || !(yield* isOffline(yield* handOf(row.session_id)))) return false
      return Option.isSome(yield* checkpoints.find(row.session_id))
    })

    const steps = { check, prepare, stop, pack, unpack, switch: change, continue: finish }

    const run = (moveId: SessionFiles.MoveID, sessionId: Session.ID): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const chat = yield* chatOf(sessionId).pipe(Effect.option)
        if (Option.isNone(chat)) return yield* deletePack(moveId)
        const found = yield* find(moveId)
        if (Option.isNone(found)) {
          yield* release(chat.value, moveId, { wakes: false })
          return yield* deletePack(moveId)
        }
        const row = found.value
        if (row.failed_at) return yield* giveBack(row, chat.value)
        if (row.step === "continue") return yield* finish(row, chat.value)
        yield* whileAway(steps[row.step](row, chat.value).pipe(Effect.scoped), offlineWait).pipe(
          Effect.timeoutOrElse({
            duration: yield* leftOf(row),
            orElse: () => Effect.fail(new Failed({ reason: "The move took longer than an hour.", isOfFiles: true })),
          }),
          Effect.raceFirst(gone(row)),
          Effect.catchDefect((defect) =>
            Effect.logError(`The move ${row.id} broke at ${row.step}`, defect).pipe(
              Effect.andThen(
                Effect.fail(
                  new Failed({
                    reason: "Ren could not do this step. Try again.",
                    isOfFiles: row.step === "pack" || row.step === "unpack",
                  }),
                ),
              ),
            ),
          ),
          Effect.catchTag("SessionMoves.NotFound", (error) => Effect.fail(new Failed({ reason: error.message }))),
          Effect.catchTag("SessionMoves.Failed", (error) =>
            Effect.gen(function* () {
              if (error.isOffline && error.isOfFiles && (yield* canTakeCopy(row)))
                return yield* advance(row, { step: "check", pack_key: copyFolder })
              yield* fail(row, chat.value, error)
            }),
          ),
          Effect.withSpan(`SessionMoves.${row.step}`),
        )
        yield* run(moveId, sessionId)
      })

    const ensure = (row: Pick<Row, "id" | "session_id" | "run_epoch">) =>
      DurableRunner.ensure(MoveRun, { moveId: row.id, sessionId: row.session_id, epoch: row.run_epoch }).pipe(
        Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
      )

    yield* DurableRunner.register(MoveRun, (payload) =>
      Effect.gen(function* () {
        yield* DurableRunner.supervise(MoveRun.idempotencyKey(payload), run(payload.moveId, payload.sessionId))
        // oxlint-disable-next-line ren/no-comments -- A key runs once, so without this write the sweep could never start the move again.
        yield* DurableRunner.supervise(
          `${MoveRun.idempotencyKey(payload)}:end`,
          database.db
            .update(moves)
            .set({ run_epoch: payload.epoch + 1 })
            .where(and(eq(moves.id, payload.moveId), eq(moves.run_epoch, payload.epoch)))
            .pipe(Effect.asVoid),
        )
      }),
    )

    const sweep = Effect.gen(function* () {
      const at = yield* now
      const before = (duration: Duration.Duration) =>
        DateTime.toDateUtc(DateTime.subtractDuration(DateTime.fromDateUnsafe(at), duration))
      const open = yield* database.db
        .select(Struct.pick(moves, ["id", "session_id", "run_epoch"]))
        .from(moves)
        .where(or(isNull(moves.failed_at), isNotNull(moves.held_since)))
        .pipe(Effect.orDie)
      yield* Effect.forEach(
        open,
        (row) =>
          Effect.suspend(() => ensure(row)).pipe(Effect.catchCause(logged(`The move ${row.id} did not start again`))),
        { discard: true },
      )
      yield* database.db
        .delete(moves)
        .where(and(lt(moves.failed_at, before(timing.failed)), isNull(moves.held_since)))
        .pipe(Effect.orDie)
      const next = alias(hands, "next")
      yield* database.db
        .delete(hands)
        .where(
          and(
            eq(hands.state, "leaving"),
            ne(hands.placement, "device"),
            or(isNull(hands.reserved_until), lt(hands.reserved_until, at)),
            inArray(
              hands.session_id,
              database.db
                .select({ id: next.session_id })
                .from(next)
                .where(and(eq(next.state, "current"), lt(next.created_at, before(timing.leaving)))),
            ),
            sql`not exists (select 1 from ${moves} where ${moves.from_hand_id} = ${hands.id})`,
          ),
        )
        .pipe(Effect.orDie)
    }).pipe(Effect.withSpan("SessionMoves.sweep"))

    const removePacks = Effect.fn("SessionMoves.removePacks")(function* (olderThan: Duration.Duration) {
      const before = DateTime.subtractDuration(yield* DateTime.now, olderThan)
      const old = yield* Stream.paginate("", (cursor) =>
        Effect.tryPromise(() =>
          storage.s3.send(
            new ListObjectsV2Command({
              Bucket: storage.bucket,
              Prefix: packFolder,
              ...(cursor && { ContinuationToken: cursor }),
            }),
          ),
        ).pipe(
          Effect.map((listed) => [listed.Contents ?? [], Option.fromNullishOr(listed.NextContinuationToken)] as const),
        ),
      ).pipe(
        Stream.runCollect,
        Effect.map((objects) =>
          objects.flatMap((object) =>
            object.Key &&
            object.LastModified &&
            DateTime.isLessThanOrEqualTo(DateTime.fromDateUnsafe(object.LastModified), before)
              ? [object.Key]
              : [],
          ),
        ),
      )
      if (old.length === 0) return
      const kept = new Set(
        (yield* database.db.select({ id: moves.id }).from(moves).where(isNull(moves.failed_at))).map((row) =>
          packKeyOf(row.id),
        ),
      )
      yield* Effect.forEach(
        old.filter((key) => !kept.has(key)),
        (key) =>
          Effect.tryPromise(() => storage.s3.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: key }))).pipe(
            Effect.catchCause(logged(`The pack ${key} was not deleted`)),
          ),
        { concurrency: 8, discard: true },
      )
    }, Effect.orDie)

    yield* rounds("The clean-up of packs", removePacks(timing.unneededPack), "1 hour").pipe(
      Effect.withErrorReporting,
      Effect.forkScoped,
    )
    yield* rounds("The sweep of moves", sweep, "1 minute").pipe(Effect.withErrorReporting, Effect.forkScoped)

    // oxlint-disable-next-line ren/no-comments -- A chat from before each chat had a hand of its own gets its row here.
    const giveHand = (chat: Chat) =>
      compute
        .giveHands(chat.brainId)
        .pipe(Effect.mapError((error) => new Refused({ message: error.message, reason: "running" })))

    const rootOf = Effect.fnUntraced(function* (sessionId: Session.ID) {
      const chat = yield* chatOf(sessionId)
      if (chat.parentId) return yield* new NotFound({ message: "Only a chat has a device of its own, not a subagent." })
      return chat
    })

    // oxlint-disable-next-line ren/no-comments -- A person ended the move of an agent. The agent hears it at its next turn, and does not go on by itself.
    const tellAgent = Effect.fnUntraced(function* (
      transaction: Database.Transaction,
      move: Pick<Row, "session_id" | "to_hand" | "asker">,
      from: SessionHand.Choice,
    ) {
      const asker = decodeAsker(move.asker)
      if (asker.type !== "agent") return
      yield* SessionNotes.noteHand(transaction, {
        sessionId: move.session_id,
        senderId: asker.userId,
        continues: false,
        note: {
          type: "moveEnded",
          name: yield* MoveProgress.nameOf({ db: transaction }, MoveProgress.decodeChoice(move.to_hand)),
          from: yield* MoveProgress.nameOf({ db: transaction }, from),
          reason: null,
        },
      })
    })

    const cancel = Effect.fn("SessionMoves.cancel")(function* (sessionId: Session.ID, moveId: SessionFiles.MoveID) {
      const from = choiceOf(yield* handOf(sessionId).pipe(Effect.orDie))
      const isEnded = yield* database
        .transaction((transaction) =>
          Effect.gen(function* () {
            const ended = (yield* transaction
              .delete(moves)
              .where(
                and(
                  eq(moves.id, moveId),
                  eq(moves.session_id, sessionId),
                  or(isNotNull(moves.failed_at), inArray(moves.step, [...MoveProgress.cancelable])),
                ),
              )
              .returning()).at(0)
            if (ended && !ended.failed_at) yield* tellAgent(transaction, ended, from)
            return Boolean(ended)
          }),
        )
        .pipe(Effect.orDie)
      if (!isEnded)
        return yield* new Refused({
          message: "This move has ended, or the chat is on its new device already.",
          reason: "ended",
        })
    })

    // oxlint-disable-next-line ren/no-comments -- A change of the space's brain replaces hands. It locks the space first too, so either it sees this move or this move sees it.
    const refuseDuringBrainChange = Effect.fnUntraced(function* (transaction: Database.Transaction, spaceId: Space.ID) {
      const space = (yield* transaction
        .select({ changes: spaces.brain_change_state })
        .from(spaces)
        .where(eq(spaces.id, spaceId))
        .for("share")).at(0)
      if (space?.changes)
        return yield* new Refused({
          message: "Ren is changing where the brain of this space runs. Move the chat when that has finished.",
          reason: "running",
        })
    })

    return Service.of({
      cancel,
      sweep,
      removePacks,
      start: Effect.fn("SessionMoves.start")(function* (input) {
        const chat = yield* rootOf(input.sessionId)
        yield* giveHand(chat)
        const moveId = SessionFiles.MoveID.create()
        const isAway = yield* isOffline(yield* handOf(chat.sessionId))
        const hasCopy = isAway && Option.isSome(yield* checkpoints.find(chat.sessionId))
        const files = stored(input.files ?? (hasCopy ? "checkpoint" : "move"))
        const started = yield* database
          .transaction((transaction) =>
            Effect.gen(function* () {
              yield* refuseDuringBrainChange(transaction, chat.spaceId)
              yield* MachineRows.lockHands(transaction, [chat.sessionId], { noWait: false })
              const from = (yield* transaction
                .select({
                  id: hands.id,
                  placement: hands.placement,
                  templateId: hands.template_id,
                  deviceId: hands.device_id,
                })
                .from(hands)
                .where(and(eq(hands.session_id, chat.sessionId), eq(hands.state, "current")))
                .for("update")).at(0)
              if (!from)
                return yield* new Refused({ message: "This chat has no device that it can leave.", reason: "noDevice" })
              const running = (yield* transaction
                .select({
                  id: moves.id,
                  step: moves.step,
                  to: moves.to_hand,
                  files: moves.files,
                  pack_key: moves.pack_key,
                  asker: moves.asker,
                  failedAt: moves.failed_at,
                })
                .from(moves)
                .where(eq(moves.session_id, chat.sessionId))
                .for("update")).at(0)
              const isRunning = running && !running.failedAt
              if (isRunning && isSameMove(running, { ...input, ...files }))
                return Option.some({ id: running.id, session_id: chat.sessionId, run_epoch: 0, isNew: false })
              if (isRunning && !MoveProgress.canCancel(running.step))
                return yield* new Refused({
                  message: "The chat is arriving on its new device. Try again in a moment.",
                  reason: "running",
                })
              // oxlint-disable-next-line ren/no-comments -- A person changes their mind, and the last choice wins. An agent does not end the move that a person or an earlier call started.
              if (isRunning && input.asker.type === "agent")
                return yield* new Refused({ message: "This chat is moving already.", reason: "running" })
              const current = choiceOf({ ...from, machineId: null })
              if (isRunning)
                yield* tellAgent(
                  transaction,
                  { session_id: chat.sessionId, to_hand: running.to, asker: running.asker },
                  current,
                )
              if (Equal.equals(current, input.to)) {
                yield* transaction.delete(moves).where(eq(moves.session_id, chat.sessionId))
                return Option.none()
              }
              if (input.claim) yield* input.claim(transaction, from.id)
              yield* transaction.delete(moves).where(eq(moves.session_id, chat.sessionId))
              yield* transaction.insert(moves).values({
                id: moveId,
                session_id: chat.sessionId,
                from_hand_id: from.id,
                to_hand: encodeChoice(input.to),
                ...files,
                asker: encodeAsker(input.asker),
              })
              return Option.some({ id: moveId, session_id: chat.sessionId, run_epoch: 0, isNew: true })
            }),
          )
          .pipe(Effect.catchIf((error) => !(error instanceof Refused || error instanceof MoveRefusedError), Effect.die))
        if (Option.isNone(started)) return Option.none()
        if (started.value.isNew) yield* ensure(started.value)
        return Option.some(started.value.id)
      }),
      preview: Effect.fn("SessionMoves.preview")(function* (sessionId, to) {
        const chat = yield* rootOf(sessionId)
        yield* giveHand(chat)
        const from = yield* handOf(sessionId)
        if (yield* isWorkPending(sessionId))
          return yield* new Unavailable({ message: "The files of this chat are still on their way to its device." })
        const copiedAt = yield* checkpoints.find(sessionId)
        const nothing = { unpushedCommits: 0, changedFiles: 0, leftBehind: [] }
        const look = Effect.gen(function* () {
          if (!hasFiles(from)) return { ...nothing, allowed: ["move"] as const }
          // oxlint-disable-next-line ren/no-comments -- Nobody can look at a computer that sleeps or that the space lost. A person still sees what they can choose.
          const device = (yield* handService.find([sessionId], Option.none())).get(sessionId)
          if (from.placement === "device" && device?.status !== "ready")
            return {
              ...nothing,
              allowed: Option.isSome(copiedAt) ? (["checkpoint", "leave"] as const) : (["leave"] as const),
            }
          return yield* inspect(chat).pipe(
            Effect.scoped,
            Effect.timeout("25 seconds"),
            Effect.map((each) => ({
              unpushedCommits: each.repositories.reduce((total, one) => total + one.unpushedCommits, 0),
              changedFiles: each.repositories.reduce((total, one) => total + one.changedFiles, each.otherFiles),
              leftBehind: [...olderFoldersOf(each), ...each.leftBehind],
              allowed: ["move", "leave"] as const,
            })),
            Effect.catchTags({
              "SessionMoves.Failed": (error) => Effect.fail(new Unavailable({ message: error.reason })),
              TimeoutError: () =>
                Effect.fail(new Unavailable({ message: "The device of this chat did not answer in 25 seconds." })),
            }),
            Effect.catchDefect((defect) =>
              Effect.logError(`The preview of chat ${sessionId} failed`, defect).pipe(
                Effect.andThen(Effect.fail(new Unavailable({ message: "Ren could not read the files of this chat." }))),
              ),
            ),
          )
        })
        const found = yield* look
        return {
          ...found,
          allowed: to.placement === "none" ? ["leave"] : found.allowed,
          folder: null,
          keysNotAvailable: yield* keysMissingOn(chat, to),
          appsNotAvailable: [],
          checkpointAt: Option.getOrNull(Option.map(copiedAt, DateTime.fromDateUnsafe)),
          canWaitForDevice: false,
        }
      }),
    })
  }),
).pipe(Layer.provide(Checkpoints.layer))

// oxlint-disable-next-line ren/no-comments -- A brain from before moves does not have these calls.
const isTooOld = (error: unknown) =>
  HttpClientError.isHttpClientError(error) && "response" in error.reason && error.reason.response.status === 404
