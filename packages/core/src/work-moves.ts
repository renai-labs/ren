export * as WorkMoves from "./work-moves.js"

import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import type { SessionFilesApi } from "@ren/hand-api/session-files-api"
import { Database } from "@ren/db/database"
import type { Brain } from "@ren/schema/brain"
import { Identifier } from "@ren/schema/identifier"
import { Machine } from "@ren/schema/machine"
import type { Session } from "@ren/schema/session"
import { SessionFiles } from "@ren/schema/session-files"
import type { SessionHand } from "@ren/schema/session-hand"
import { and, desc, eq, isNotNull, or, sql } from "drizzle-orm"
import { Clock, Context, DateTime, Duration, Effect, Layer, Option, Schedule, Schema, Struct } from "effect"
import { WorkflowEngine } from "effect/workflow"
import { BrainHost } from "./brain-host.js"
import { CredentialEnv } from "./credential-env.js"
import { DurableRunner } from "./durable-runner.js"
import { Hands } from "./hands.js"
import { MachineProvider } from "./machine-provider.js"
import { MachineRemoval } from "./machine-removal.js"
import { MachineRows } from "./machine-rows.js"
import { MachineState } from "./machine-state.js"
import { Machines } from "./machines.js"
import { ObjectStorage } from "./object-storage.js"
import { PendingWork } from "./pending-work.js"

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- Continues each move that has no run, and ends what an older or a broken server left.
  readonly sweep: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/WorkMoves") {}

const maxBytes = 500_000_000

const atOnce = 4

const keptFor = Duration.days(7)

const timing = {
  files: Duration.minutes(5),
  link: Duration.minutes(15),
  retry: Schedule.exponential("1 second").pipe(
    Schedule.modifyDelay((metadata) => Effect.succeed(Duration.min(metadata.duration, Duration.seconds(15)))),
  ),
  beat: Duration.seconds(15),
  // oxlint-disable-next-line ren/no-comments -- A run that said nothing for this long is lost, and the next one takes its place.
  lost: Duration.minutes(3),
  sweep: Duration.seconds(30),
}

export interface Limits {
  // oxlint-disable-next-line ren/no-comments -- Of the time in which Ren itself could try.
  readonly all: Duration.Duration
  // oxlint-disable-next-line ren/no-comments -- What each run gets, also when the ones before it used up the time.
  readonly least: Duration.Duration
  // oxlint-disable-next-line ren/no-comments -- For what looks broken and not only away for a moment, such as an executor that does not answer while its provider says that the machine runs.
  readonly silent: Duration.Duration
}

const machines = Database.Schema.machine
const brains = Database.Schema.brain

type Because = Exclude<PendingWork.Outcome, { readonly work: "nothing" }>["because"] & string

// oxlint-disable-next-line ren/no-comments -- The provider says that the old machine does not exist any more. Only this loses files.
class Gone extends Schema.TaggedError<Gone>()("WorkMoves.Gone", {}) {}

// oxlint-disable-next-line ren/no-comments -- The work cannot move, but it is still on the old machine, which Ren then keeps.
class Stays extends Schema.TaggedError<Stays>()("WorkMoves.Stays", {
  because: Schema.Literals(["tooLarge", "noSpace", "sameName", "oldCode", "noAnswer", "repository", "failed"]),
  message: Schema.String,
}) {}

// oxlint-disable-next-line ren/no-comments -- It can work in a moment. `isOutside`: a provider, a git server, the storage or the new machine is away, which says nothing about the old machine.
class Trouble extends Schema.TaggedError<Trouble>()("WorkMoves.Trouble", {
  because: Schema.Literals(["noAnswer", "repository", "failed"]),
  isOutside: Schema.Boolean,
  message: Schema.String,
}) {}

// oxlint-disable-next-line ren/no-comments -- The machine is on another generation, or another run has this move now.
class Superseded extends Schema.TaggedError<Superseded>()("WorkMoves.Superseded", {}) {}

const isOwn = Schema.is(Schema.Union([Gone, Stays, Trouble, Superseded]))

const outside = (error: { readonly message: string }, because: Trouble["because"] = "noAnswer") =>
  new Trouble({ because, isOutside: true, message: error.message })

const unclear = (error: { readonly message: string }, because: Trouble["because"] = "noAnswer") =>
  new Trouble({ because, isOutside: false, message: error.message })

const packFailure = (error: SessionFilesApi.PackFailedError) => {
  if (error.reason === "tooLarge") return new Stays({ because: "tooLarge", message: error.message })
  if (error.reason === "tooSlow") return new Stays({ because: "failed", message: error.message })
  return unclear(error, "failed")
}

const finalUnpack = { sameName: "sameName", noSpace: "noSpace", newerFormat: "failed", tooSlow: "failed" } as const

const unpackFailure = (error: SessionFilesApi.UnpackFailedError) => {
  const reason = error.reason
  return reason === "failed" || reason === "linkExpired"
    ? unclear(error, "failed")
    : new Stays({ because: finalUnpack[reason], message: error.message })
}

type MachineRow = typeof machines.$inferSelect

// oxlint-disable-next-line ren/no-comments -- Nothing needs this old machine any more. The run of the last one keeps its beat: if its end is lost, that is how the sweep sees it. A kept one without work and without a beat goes with the sweep.
const emptied = (machine: MachineRow, from: Machine.Previous) => {
  const isLast = machine.previous?.generation === from.generation
  return withSource(machine, from, Struct.assign(from, { moving: [], held: [], beatAt: isLast ? from.beatAt : null }))
}

type Owned = Pick<MachineRow, "id" | "kind" | "organization_id" | "space_id">

// oxlint-disable-next-line ren/no-comments -- The row that was read. A run waits for minutes, and meanwhile the row can go and another space can have a new one with its ID.
const isStill = (owned: Owned) =>
  and(
    eq(machines.id, owned.id),
    owned.space_id
      ? MachineRows.isOf(owned.kind, { organization_id: owned.organization_id, space_id: owned.space_id })
      : sql`false`,
  )

// oxlint-disable-next-line ren/no-comments -- One old machine whose work moves to the machine of today.
interface Row extends MachineRow {
  readonly brainId: Brain.ID | null
  readonly from: Machine.Previous
}

interface Chat {
  readonly handId: SessionHand.ID
  readonly sessionId: Session.ID
  readonly brainId: Brain.ID
}

export interface Limits {
  readonly all: Duration.Duration
  // oxlint-disable-next-line ren/no-comments -- As for every machine: one that gives no answer for this long is given up.
  readonly silent: Duration.Duration
}

// oxlint-disable-next-line ren/no-comments -- Whether a run works on this kept machine, or should.
const isWorking = (kept: Machine.Previous) => kept.moving.length > 0 || Boolean(kept.beatAt)

// oxlint-disable-next-line ren/no-comments -- The old machine of this move: the last one, or a kept one from which a person moves work again.
const sourceOf = (machine: MachineRow, payload: PendingWork.Payload): Machine.Previous | undefined =>
  [...(machine.previous ? [machine.previous] : []), ...machine.kept.filter(isWorking)].find(
    (each) =>
      machine.generation === payload.generation && each.generation === payload.from && each.epoch === payload.epoch,
  )

const withSource = (machine: MachineRow, from: Machine.Previous, next: Machine.Previous | null) => {
  if (machine.previous?.generation === from.generation) return { previous: next }
  const others = machine.kept.filter((each) => each.generation !== from.generation)
  return { kept: next ? [...others, next] : others }
}

export const layerWith = (limits: Limits) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const database = yield* Database.Service
      const registry = yield* Machines.Registry
      const hands = yield* Hands.Service
      const brainHost = yield* BrainHost.Service
      const credentialEnv = yield* CredentialEnv.Service
      const storage = yield* ObjectStorage.Service
      const engine = yield* WorkflowEngine.WorkflowEngine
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

      const machineOf = Effect.fnUntraced(function* (machineId: Machine.ID) {
        return (yield* database.db
          .select({ machine: machines, brainId: brains.id })
          .from(machines)
          .leftJoin(brains, eq(brains.machine_id, machines.id))
          .where(eq(machines.id, machineId))
          .pipe(Effect.orDie)).at(0)
      })

      // oxlint-disable-next-line ren/no-comments -- Every write of a run holds only while the run still has this move. The lock lets no replace come between.
      const change = <A>(
        owned: Owned,
        payload: PendingWork.Payload,
        decide: (
          transaction: Database.Transaction,
          machine: MachineRow,
          from: Machine.Previous,
        ) => Effect.Effect<
          { readonly next: Partial<Pick<MachineRow, "previous" | "kept">>; readonly result: A },
          unknown
        >,
      ) =>
        database
          .transaction((transaction) =>
            Effect.gen(function* () {
              const machine = (yield* transaction.select().from(machines).where(isStill(owned)).for("update")).at(0)
              const from = machine && sourceOf(machine, payload)
              if (!machine || !from) return yield* new Superseded()
              const decided = yield* decide(transaction, machine, from)
              if (Object.keys(decided.next).length > 0)
                yield* transaction.update(machines).set(decided.next).where(eq(machines.id, machine.id))
              return decided.result
            }),
          )
          .pipe(Effect.catch((error) => (error instanceof Superseded ? Effect.fail(error) : Effect.die(error))))

      const update = (owned: Owned, payload: PendingWork.Payload, next: (from: Machine.Previous) => Machine.Previous) =>
        change(owned, payload, (_transaction, machine, from) =>
          Effect.succeed({ next: withSource(machine, from, next(from)), result: undefined }),
        )

      const providerOf = (previous: Machine.Previous) =>
        registry.get(previous.provider).pipe(
          Effect.flatMap(MachineProvider.managed),
          Effect.mapError((error) => outside(error)),
        )

      const signed = (command: PutObjectCommand | GetObjectCommand) =>
        Effect.promise(() => getSignedUrl(signer, command, { expiresIn: Duration.toSeconds(timing.link) }))

      const packsOf = (row: Row) => `moves/${row.id}-${row.generation}-${row.from.generation}/`

      const keyOf = (row: Row, name: string) => `${packsOf(row)}${name}.tar.gz`

      // oxlint-disable-next-line ren/no-comments -- Also the packs of a run that stopped in the middle.
      const deletePacks = (row: Row) =>
        Effect.tryPromise(async () => {
          const listed = await storage.s3.send(
            new ListObjectsV2Command({ Bucket: storage.bucket, Prefix: packsOf(row) }),
          )
          const keys = (listed.Contents ?? []).flatMap((object) => (object.Key ? [{ Key: object.Key }] : []))
          if (keys.length > 0)
            await storage.s3.send(new DeleteObjectsCommand({ Bucket: storage.bucket, Delete: { Objects: keys } }))
        }).pipe(Effect.catch((error) => Effect.logWarning("Packs stay until their storage deletes them", error)))

      // oxlint-disable-next-line ren/no-comments -- The chats that wait for this old machine. A kept one gives work only while there is no other.
      const waitingFor = Effect.fnUntraced(function* (row: Row) {
        const rows = yield* PendingWork.waiting(database.db, row.id)
          .orderBy((columns) => [
            desc(columns.isCurrent),
            desc(columns.isContinuing),
            // oxlint-disable-next-line ren/no-comments -- Somebody who asks for a chat gives it a new reservation, so its beginning is a time of use too.
            sql`greatest(${columns.activeAt}, extract(epoch from ${columns.askedAt}) * 1000 - ${Duration.toMillis(Hands.reservation)}) desc nulls last`,
            columns.sessionId,
          ])
          .pipe(Effect.orDie)
        if (row.from.moving.length > 0) {
          const own = new Set(row.from.moving)
          return rows.filter((chat) => own.has(chat.sessionId))
        }
        return rows
      })

      // oxlint-disable-next-line ren/no-comments -- An executor from before moves answers their calls with a defect.
      const checkAbility = Effect.fnUntraced(function* (place: Hands.EarlierMachine, chat: Chat) {
        const hello = yield* hands.reach(chat, { at: place }).pipe(
          Effect.flatMap((side) => side.client["executor.hello"]()),
          Effect.scoped,
          Effect.mapError((error) => unclear(error)),
        )
        if (!hello.abilities?.includes(Machine.Ability.sessionFiles))
          return yield* new Stays({
            because: "oldCode",
            message: "The old machine has code from before Ren could move files.",
          })
      })

      // oxlint-disable-next-line ren/no-comments -- A side that breaks would break each time.
      const breaking = <A, E, R>(call: Effect.Effect<A, E, R>) =>
        Effect.catchDefect(call, (defect) => Effect.fail(new Stays({ because: "failed", message: String(defect) })))

      // oxlint-disable-next-line ren/no-comments -- Only this answer proves that a machine is gone: to other calls a provider can say so of one that sleeps.
      const resumeOld = (row: Row, provider: Effect.Success<ReturnType<typeof providerOf>>) =>
        provider.life
          .resume(row.from.binding, {
            egressTraffic: MachineProvider.noEgressTraffic,
            hosts: Option.some(ObjectStorage.hostsOf(storage)),
          })
          .pipe(
            Effect.catchTag("MachineProvider.Gone", () => Effect.fail(new Gone())),
            Effect.catchTag(["MachineProvider.Failed", "MachineProvider.Paused", "MachineProvider.Capacity"], (error) =>
              Effect.fail(outside(error)),
            ),
          )

      // oxlint-disable-next-line ren/no-comments -- The old machine wakes with no login of the egress, which Ren retired, and reaches only the storage. Its brains are refused and their commands end, so nothing writes to the files while they are packed.
      const wakeOld = Effect.fnUntraced(function* (row: Row) {
        const provider = yield* providerOf(row.from)
        const found = yield* resumeOld(row, provider)
        const own = provider.brain?._tag === "HasOwnHand" ? provider.brain.ownHand(row.from.binding) : undefined
        const root = row.brainId ? own?.root : provider.hand?.root
        if (!root) return yield* new Stays({ because: "failed", message: "The old machine has no folder for chats." })
        const place = {
          machineId: row.id,
          url: row.brainId ? (own?.renUrl ?? found.url) : found.url,
          root,
          generation: row.from.generation,
          hasOldId: row.from.hasOldId,
          refusedUntil: Math.floor((yield* Clock.currentTimeMillis) / 1000),
        }
        const chats = yield* waitingFor(row)
        yield* Effect.forEach(
          new Set(chats.map((chat) => chat.brainId)),
          (brainId) => hands.stopCaller(place, brainId),
          {
            discard: true,
          },
        ).pipe(Effect.mapError((error) => unclear(error)))
        const first = chats.at(0)
        if (first) yield* checkAbility(place, first)
        return { place, provider }
      })
      type Old = Effect.Success<ReturnType<typeof wakeOld>>

      const reachOld = (old: Old, chat: Chat) => hands.reach(chat, { at: old.place })

      // oxlint-disable-next-line ren/no-comments -- Ren reaches the executor of a brain's machine at its own address, not at the one that the brain uses, which names the machine itself.
      const reachNew = Effect.fnUntraced(function* (row: Row, chat: Chat) {
        if (!row.brainId) return yield* hands.reach(chat, { machineId: row.id })
        yield* brainHost.target(row.brainId)
        const now = (yield* machineOf(row.id))?.machine
        if (now?.generation !== row.generation) return yield* new Superseded()
        const provider = yield* Effect.option(registry.get(now.provider ?? ""))
        if (!now.binding || Option.isNone(provider) || provider.value.brain?._tag !== "HasOwnHand")
          return yield* new Stays({ because: "failed", message: "The new machine runs no commands." })
        const own = provider.value.brain.ownHand(now.binding)
        return yield* hands.reach(chat, {
          at: {
            machineId: row.id,
            url: own.renUrl,
            root: own.root,
            generation: row.generation,
            hasOldId: Boolean(now.old_id),
            refusedUntil: 0,
          },
        })
      })

      // oxlint-disable-next-line ren/no-comments -- The chat's folder, and the ones that got another name when files arrived: they are beside it, and have work too. The chat's own is the last, so it moves only when the others did.
      const foldersOf = Effect.fnUntraced(function* (old: Old, chat: Chat) {
        const side = yield* reachOld(old, chat)
        const listed = yield* side.client["files.list"]({ path: old.place.root }).pipe(
          Effect.catchTag("FileNotFoundError", () => Effect.succeed([])),
        )
        return [
          ...listed.flatMap((entry) => (entry.name.startsWith(`${chat.sessionId}.before-`) ? [entry.name] : [])),
          chat.sessionId,
        ]
      }, Effect.scoped)

      const pack = Effect.fnUntraced(function* (row: Row, old: Old, chat: Chat, name: string) {
        const keepAlive = old.provider.keepAlive
        if (keepAlive)
          yield* keepAlive(row.from.binding, Duration.times(timing.files, 3)).pipe(
            Effect.catch((error) =>
              Effect.logWarning("An old machine does not run any more; Ren wakes it again", error).pipe(
                Effect.andThen(resumeOld(row, old.provider)),
              ),
            ),
          )
        const side = yield* reachOld(old, chat)
        const folder = `${old.place.root}/${name}`
        const inspected = yield* breaking(side.client["sessionFiles.inspect"]({ folder }))
        if (inspected.repositories.length + inspected.otherFiles + inspected.leftBehind.length === 0)
          return Option.none()
        const packed = yield* breaking(
          side.client["sessionFiles.pack"]({
            folder,
            link: {
              url: yield* signed(new PutObjectCommand({ Bucket: storage.bucket, Key: keyOf(row, name) })),
            },
            maxBytes,
            withinMs: Duration.toMillis(timing.files) - 10_000,
          }),
        )
        return Option.some(packed.repositories)
      }, Effect.scoped)

      const unpack = Effect.fnUntraced(function* (
        row: Row,
        chat: Chat,
        name: string,
        repositories: ReadonlyArray<SessionFiles.Repository>,
      ) {
        const side = yield* reachNew(row, chat)
        const folder = `${side.folder}${name.slice(chat.sessionId.length)}`
        const id = Identifier.suffix(name).replaceAll(/\W/gu, "_")
        // oxlint-disable-next-line ren/no-comments -- An older folder is the same one on each machine, so it has one id for ever: a second arrival changes nothing, and never gives the first another name.
        const moveId = SessionFiles.MoveID.make(
          name === chat.sessionId ? `smv_${id}_${row.generation}_${row.from.epoch}` : `smv_${id}`,
        )
        const generation = (yield* database.db
          .select({ generation: machines.generation })
          .from(machines)
          .innerJoin(brains, eq(brains.machine_id, machines.id))
          .where(eq(brains.id, chat.brainId))
          .pipe(Effect.orDie)).at(0)?.generation
        const env = (yield* credentialEnv.of({ kind: "brain", id: chat.brainId, generation: generation ?? 1 }, [])).env
        yield* breaking(
          side.client["sessionFiles.prepare"]({
            folder,
            moveId,
            repositories,
            // oxlint-disable-next-line ren/no-comments -- Only the egress puts a key in the place of a placeholder.
            variables: { ...env.variables, ...(row.egress && env.placeholders) },
          }),
        )
        return yield* breaking(
          side.client["sessionFiles.unpack"]({
            folder,
            moveId,
            link: {
              url: yield* signed(new GetObjectCommand({ Bucket: storage.bucket, Key: keyOf(row, name) })),
            },
            withinMs: Duration.toMillis(timing.files) - 10_000,
          }),
        )
      }, Effect.scoped)

      const settle = (row: Row, chat: Chat, outcome: PendingWork.Outcome) =>
        change(row, PendingWork.payloadOf(row, row.from), (transaction, machine, from) =>
          PendingWork.settle(transaction, machine.id, [chat.handId], outcome).pipe(
            Effect.as({
              next: withSource(
                machine,
                from,
                Struct.assign(from, {
                  moving: from.moving.filter((id) => id !== chat.sessionId),
                  held: outcome.work === "kept" ? [...from.held, chat.sessionId] : from.held,
                }),
              ),
              result: undefined,
            }),
          ),
        ).pipe(Effect.andThen(brainHost.notify(chat.brainId)))

      const moveFolder = Effect.fnUntraced(function* (
        row: Row,
        old: Old,
        chat: Chat,
        name: string,
      ): Effect.fn.Return<PendingWork.Outcome, Gone | Stays | Trouble | Superseded> {
        const repositories = yield* pack(row, old, chat, name).pipe(
          Effect.catchTag("PackFailedError", (error) => Effect.fail(packFailure(error))),
          Effect.catchIf(
            (error) => !isOwn(error),
            (error) => Effect.fail(unclear(error)),
          ),
        )
        if (Option.isNone(repositories)) return { work: "nothing" }
        const unpacked = yield* unpack(row, chat, name, repositories.value).pipe(
          Effect.catchTag("UnpackFailedError", (error) => Effect.fail(unpackFailure(error))),
          Effect.catchTag("RepositoryFailedError", (error) => Effect.fail(outside(error, "repository"))),
          Effect.catchTag("SessionFilesError", (error) => Effect.fail(unclear(error, "failed"))),
          Effect.catchIf(
            (error) => !isOwn(error),
            (error) => Effect.fail(outside(error)),
          ),
        )
        return { work: "moved", ...(unpacked.renamedFolder && { renamedFolder: unpacked.renamedFolder }) }
      })

      const once = Effect.fnUntraced(function* (row: Row, old: Old, chat: Chat) {
        const names = yield* foldersOf(old, chat).pipe(Effect.mapError((error) => unclear(error)))
        const outcomes = yield* Effect.forEach(names, (name) => moveFolder(row, old, chat, name))
        const own = outcomes.at(-1) ?? { work: "nothing" }
        return own.work === "nothing" ? (outcomes.find((outcome) => outcome.work !== "nothing") ?? own) : own
      })

      // oxlint-disable-next-line ren/no-comments -- Tries again. What is only away has the time of the whole move, and what looks broken has `silent` from the first try on without one that went further.
      const patiently = <A>(what: string, attempt: Effect.Effect<A, Gone | Stays | Trouble | Superseded>) => {
        const unclearSince = { at: null as number | null }
        return attempt.pipe(
          Effect.catchTag("WorkMoves.Trouble", (error) =>
            Effect.gen(function* () {
              yield* Effect.logWarning(`${what} did not work yet: ${error.message}`)
              const now = yield* Clock.currentTimeMillis
              unclearSince.at = error.isOutside ? null : (unclearSince.at ?? now)
              if (unclearSince.at && now - unclearSince.at >= Duration.toMillis(limits.silent))
                return yield* new Stays({ because: error.because, message: error.message })
              return yield* error
            }),
          ),
          Effect.retry({ while: (error) => error._tag === "WorkMoves.Trouble", schedule: timing.retry }),
          // oxlint-disable-next-line ren/no-comments -- The retry has no end of its own: the time of the whole move ends it.
          Effect.catchTag("WorkMoves.Trouble", Effect.die),
        )
      }

      const moveChat = Effect.fn("WorkMoves.moveChat")(function* (row: Row, old: Old, chat: Chat) {
        const outcome = yield* patiently(`The move of the work of chat ${chat.sessionId}`, once(row, old, chat)).pipe(
          Effect.catchTag("WorkMoves.Stays", (error) =>
            Effect.logWarning(`The work of chat ${chat.sessionId} stays on its old machine: ${error.message}`).pipe(
              Effect.as({ work: "kept", because: error.because } as const),
            ),
          ),
          Effect.catchTag("WorkMoves.Gone", () =>
            Effect.logError(`The work of chat ${chat.sessionId} was lost, because its old machine is gone`).pipe(
              Effect.as({ work: "lost" } as const),
            ),
          ),
        )
        yield* settle(row, chat, outcome)
      })

      const moveAll = Effect.fnUntraced(function* (row: Row) {
        const old = yield* patiently(`The wake of the old machine of ${row.id}`, wakeOld(row))
        const taken = new Set<SessionHand.ID>()
        const worker: Effect.Effect<void, Superseded> = Effect.gen(function* () {
          // oxlint-disable-next-line ren/no-comments -- Read again each time: a chat that is asked for meanwhile is the next one. Another worker can have taken it while this one read.
          const chat = (yield* waitingFor(row)).find((each) => !taken.has(each.handId))
          if (!chat) return
          taken.add(chat.handId)
          yield* moveChat(row, old, chat)
          yield* worker
        })
        yield* Effect.all(
          Array.from({ length: atOnce }, () => worker),
          { concurrency: atOnce, discard: true },
        )
      })

      // oxlint-disable-next-line ren/no-comments -- The provider pauses a machine that nobody keeps awake.
      const letRest = (row: Row) =>
        Effect.gen(function* () {
          const provider = yield* providerOf(row.from)
          if (provider.rest) yield* provider.rest(row.from.binding)
          else if (provider.keepAlive) yield* provider.keepAlive(row.from.binding, Duration.minutes(1))
        }).pipe(Effect.catch((error) => Effect.logWarning("An old machine stays awake for its idle time", error)))

      // oxlint-disable-next-line ren/no-comments -- Nobody waits after this. An old machine that still has work is kept. One that has none goes, and Ren forgets it only then: a crash in between does the rest again, and never leaves a machine that nobody knows.
      const end = Effect.fnUntraced(function* (row: Row, rest: "kept" | "lost", because: Because) {
        // oxlint-disable-next-line ren/no-comments -- Before the end is written: a retry that a person starts right after it packs into the same folder.
        yield* deletePacks(row)
        const payload = PendingWork.payloadOf(row, row.from)
        const chats = yield* waitingFor(row)
        const waiting = chats.map((chat) => chat.handId)
        const isKept = yield* change(row, payload, (transaction, machine, from) =>
          Effect.gen(function* () {
            // oxlint-disable-next-line ren/no-comments -- A chat whose wait ended in another way, such as one that moved away: its work did not move, so it is still here.
            const unsettled = from.moving.filter((id) => !chats.some((chat) => chat.sessionId === id))
            if (rest === "lost") {
              yield* PendingWork.settle(transaction, machine.id, waiting, { work: "lost" })
              yield* PendingWork.loseHeld(transaction, machine.id, [...from.held, ...unsettled])
              return { next: emptied(machine, from), result: false }
            }
            yield* PendingWork.settle(transaction, machine.id, waiting, { work: "kept", because })
            const held = [...from.held, ...unsettled, ...chats.map((chat) => chat.sessionId)]
            if (held.length === 0) return { next: emptied(machine, from), result: false }
            const until = DateTime.formatIso(DateTime.addDuration(yield* DateTime.now, keptFor))
            const kept = Struct.assign(from, { moving: [], held, until: from.until ?? until, beatAt: null })
            return {
              next: {
                ...(machine.previous?.generation === from.generation && { previous: null }),
                kept: [...machine.kept.filter((each) => each.generation !== from.generation), kept],
              },
              result: true,
            }
          }),
        )
        if (isKept) {
          yield* Effect.logWarning(
            `The old machine ${row.from.generation} of ${row.id} is kept, because work is still on it`,
          )
          return yield* letRest(row)
        }
        // oxlint-disable-next-line ren/no-comments -- A chat waits for it again. The sweep starts the next run.
        if (!(yield* destroyOld(row, row.from))) return
        yield* database
          .transaction((transaction) =>
            Effect.gen(function* () {
              const machine = (yield* transaction.select().from(machines).where(isStill(row)).for("update")).at(0)
              const from = [machine?.previous, ...(machine?.kept ?? [])].find(
                (each) => each?.generation === row.from.generation,
              )
              if (machine && from)
                yield* transaction
                  .update(machines)
                  .set(withSource(machine, from, null))
                  .where(eq(machines.id, machine.id))
            }),
          )
          .pipe(Effect.orDie)
      })

      const destroyOld = (machine: Owned, from: Machine.Previous, options: { readonly isShutdown?: boolean } = {}) =>
        Effect.flatMap(providerOf(from), (provider) =>
          MachineRemoval.destroy(
            database,
            provider.life,
            { kind: machine.kind, id: machine.id, generation: from.generation, binding: from.binding, owner: machine },
            options,
          ),
        )

      // oxlint-disable-next-line ren/no-comments -- Says that the run is alive and counts its time, and ends it when another one has the move.
      const beat = (owned: Owned, payload: PendingWork.Payload) =>
        Effect.gen(function* () {
          const beatAt = DateTime.formatIso(yield* DateTime.now)
          yield* update(owned, payload, (from) =>
            Struct.assign(from, { beatAt, triedMs: from.triedMs + Duration.toMillis(timing.beat) }),
          )
        }).pipe(Effect.repeat(Schedule.spaced(timing.beat)), Effect.andThen(Effect.never))

      const run = Effect.fn("WorkMoves.run")(
        function* (payload: PendingWork.Payload) {
          const found = yield* machineOf(payload.machineId)
          const from = found && sourceOf(found.machine, payload)
          if (!found || !from) return
          const row: Row = { ...found.machine, brainId: found.brainId, from }
          const left = Math.max(Duration.toMillis(limits.all) - from.triedMs, Duration.toMillis(limits.least))
          const ended = yield* moveAll(row).pipe(
            Effect.as({ rest: "kept", because: "noAnswer" } as const),
            Effect.timeoutOrElse({
              duration: Duration.millis(left),
              orElse: () => Effect.succeed({ rest: "kept", because: "noAnswer" } as const),
            }),
            Effect.catchTag("WorkMoves.Gone", () => Effect.succeed({ rest: "lost", because: "noAnswer" } as const)),
            Effect.catchTag("WorkMoves.Stays", (error) =>
              Effect.logWarning(`The old machine of ${row.id} keeps the work of its chats: ${error.message}`).pipe(
                Effect.as({ rest: "kept", because: error.because } as const),
              ),
            ),
            Effect.raceFirst(beat(row, payload)),
          )
          yield* end(row, ended.rest, ended.because)
        },
        Effect.catchTag("WorkMoves.Superseded", () => Effect.void),
      )

      yield* DurableRunner.register(PendingWork.MoveRun, (payload) =>
        DurableRunner.supervise(
          PendingWork.MoveRun.idempotencyKey(payload),
          // oxlint-disable-next-line ren/no-comments -- A defect is an error of the database here, such as a lost connection. The run tries again.
          Effect.catchDefect(run(payload), (defect) => Effect.fail(defect)),
        ),
      )

      // oxlint-disable-next-line ren/no-comments -- A run can be lost with its server or its engine, and its key never runs again. The next epoch is another key, and it ends the older run if that one still works.
      const resume = Effect.fnUntraced(function* (machine: MachineRow, from: Machine.Previous) {
        const payload = PendingWork.payloadOf(machine, from)
        const isLost =
          from.beatAt && (yield* Clock.currentTimeMillis) - Date.parse(from.beatAt) > Duration.toMillis(timing.lost)
        if (!isLost) return yield* DurableRunner.ensure(PendingWork.MoveRun, payload)
        yield* update(machine, payload, (each) => Struct.assign(each, { epoch: each.epoch + 1, beatAt: null }))
        yield* DurableRunner.ensure(PendingWork.MoveRun, { ...payload, epoch: payload.epoch + 1 })
      })

      // oxlint-disable-next-line ren/no-comments -- A kept machine goes after its time, when its chats are deleted or archived, or with a shutdown of its space. First nobody can ask for its work any more, and Ren forgets it only when it is destroyed.
      const expire = Effect.fnUntraced(function* (machine: MachineRow, generation: number) {
        const isShutdown = machine.phase === "stopped"
        const changeKept = (change: (kept: Machine.Previous) => ReadonlyArray<Machine.Previous>) =>
          database
            .transaction((transaction) =>
              Effect.gen(function* () {
                const now = (yield* transaction.select().from(machines).where(isStill(machine)).for("update")).at(0)
                const kept = now?.kept.find((each) => each.generation === generation)
                if (!now || !kept) return
                if (
                  !isShutdown &&
                  Option.isSome(
                    yield* MachineRemoval.whyNot(transaction, { kind: now.kind, id: now.id, generation, owner: now }),
                  )
                )
                  return
                yield* transaction
                  .update(machines)
                  .set({ kept: now.kept.flatMap((each) => (each === kept ? change(each) : [each])) })
                  .where(eq(machines.id, machine.id))
                return kept
              }),
            )
            .pipe(Effect.orDie)
        const ended = yield* changeKept((kept) => [Struct.assign(kept, { held: [] })])
        if (!ended || !(yield* destroyOld(machine, ended, { isShutdown }))) return
        yield* changeKept(() => [])
        yield* Effect.logWarning(
          `The old machine ${generation} of ${machine.id} went with the work of ${ended.held.length} chats`,
        )
      })

      const sweep = Effect.gen(function* () {
        const open = yield* database.db
          .select()
          .from(machines)
          .where(or(isNotNull(machines.previous), sql`${machines.kept} <> '[]'`))
          .pipe(Effect.orDie)
        yield* Effect.forEach(
          open,
          Effect.fnUntraced(
            function* (machine) {
              const working = [machine.previous, ...machine.kept.filter(isWorking)]
              if (machine.phase === "ready")
                yield* Effect.forEach(working, (from) => (from ? resume(machine, from) : Effect.void), {
                  discard: true,
                })
              yield* Effect.forEach(
                machine.kept.filter((each) => !isWorking(each) || machine.phase === "stopped"),
                (kept) => expire(machine, kept.generation),
                { discard: true },
              )
            },
            Effect.catchCause((cause) => Effect.logWarning("An old machine waits for the next sweep", cause)),
          ),
          { discard: true },
        )
        yield* database
          .transaction((transaction) =>
            Effect.flatMap(PendingWork.orphans(transaction), (rows) =>
              Effect.forEach(
                rows,
                (row) => PendingWork.settle(transaction, row.machineId, [row.id], { work: "lost" }),
                {
                  discard: true,
                },
              ),
            ),
          )
          .pipe(Effect.orDie)
      }).pipe(
        Effect.provideService(WorkflowEngine.WorkflowEngine, engine),
        // oxlint-disable-next-line ren/no-comments -- One failed round, such as a lost database connection, must not end the next ones.
        Effect.catchCause((cause) => Effect.logError("The sweep of moved work failed", cause)),
        Effect.withSpan("WorkMoves.sweep"),
      )

      yield* sweep.pipe(Effect.repeat(Schedule.spaced(timing.sweep)), Effect.withErrorReporting, Effect.forkScoped)

      return Service.of({ sweep })
    }),
  ).pipe(Layer.provide(ObjectStorage.layer))

export const layer = layerWith({
  all: Duration.millis(MachineState.limitsMs.moveWork),
  least: Duration.minutes(10),
  silent: Duration.millis(MachineState.limitsMs.silent),
})
