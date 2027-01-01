export * as DeviceWaiting from "./waiting.js"

import { Database } from "@ren/db/database"
import { DriveApi } from "@ren/hand-api/drive-api"
import { DriveCopy } from "@ren/hand-api/drive-copy"
import { HandClient } from "@ren/hand-api/hand-client"
import { HandToken } from "@ren/hand-api/hand-token"
import { Brain } from "@ren/schema/brain"
import type { Device } from "@ren/schema/device"
import { Machine } from "@ren/schema/machine"
import type { Space } from "@ren/schema/space"
import { and, eq, isNotNull, isNull } from "drizzle-orm"
import { Clock, Duration, Effect, FiberMap, Layer, Ref, Schedule, Semaphore, Stream } from "effect"
import { HttpClient } from "effect/http"
import type { Drives } from "../drives.js"
import { Signer } from "../signer.js"
import { DeviceDrive } from "./drive.js"
import { DeviceLine } from "./line.js"

const savedWithin = Duration.minutes(12)

// oxlint-disable-next-line ren/no-comments -- A device answers with the names of all its files, so Ren does not ask all devices at once.
const askedAtOnce = 16

export interface Timing {
  // oxlint-disable-next-line ren/no-comments -- A person also saves files while no chat works and the line stays open, and a server that starts hears of no line that was open before.
  readonly askEvery: Duration.Duration
  readonly firstRetry: Duration.Duration
}

const timing: Timing = { askEvery: Duration.minutes(5), firstRetry: Duration.seconds(30) }

const isOnline = and(isNull(Database.Schema.device.removed_at), isNotNull(Database.Schema.device.online_since))

const refused = (error: DeviceDrive.Refused | Drives.Unavailable) =>
  error._tag === "DeviceDrive.Refused"
    ? new DriveCopy.NoLink({ message: error.message, isFinal: true })
    : new DriveCopy.NoLink({ message: "The drive did not answer.", isFinal: false })

// oxlint-disable-next-line ren/no-comments -- A person can change files of a drive on a device that is offline. When it is back, perhaps no chat works on it, so Ren saves what waits there. The executor gives each file to one caller, so a brain that works there at the same time does no harm.
export const layerWith = (options: Timing) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const database = yield* Database.Service
      const line = yield* DeviceLine.Service
      const drive = yield* DeviceDrive.Service
      const signer = yield* Signer.Service
      const http = yield* HttpClient.HttpClient
      const running = yield* FiberMap.make<Device.ID>()
      const asking = yield* Semaphore.make(askedAtOnce)
      const device = Database.Schema.device
      const machine = Database.Schema.machine

      const save = Effect.fnUntraced(function* (
        client: HandClient.Client,
        place: { readonly deviceId: Device.ID; readonly spaceId: Space.ID; readonly folder: string },
      ) {
        const links = drive.linksOf(place.deviceId, place.spaceId)
        const copy = yield* DriveCopy.make({
          spaceId: place.spaceId,
          client: Effect.succeed(client),
          ren: {
            list: (input) => links.list(input).pipe(Effect.mapError(refused)),
            link: (input) =>
              (input.direction === "upload"
                ? links.upload(input)
                : Effect.map(links.download(input), (link) => ({ type: "link" as const, link }))
              ).pipe(Effect.mapError(refused)),
            remove: () => Effect.fail(new DriveCopy.NoLink({ message: "Ren deletes nothing here.", isFinal: true })),
          },
        })
        yield* copy.open({ kind: "space", folder: place.folder, access: "write" })
        return yield* copy.saved
      }, Effect.scoped)

      // oxlint-disable-next-line ren/no-comments -- Whether nothing is left for another try.
      const saveAll = Effect.fn("DeviceWaiting.saveAll")(function* (
        deviceId: Device.ID,
        { alsoRefused }: { readonly alsoRefused: boolean },
      ) {
        const found = (yield* database.db
          .select({
            machineId: device.machine_id,
            root: device.root,
            abilities: device.abilities,
            url: machine.url,
            generation: machine.generation,
          })
          .from(device)
          .innerJoin(machine, eq(machine.id, device.machine_id))
          .where(and(eq(device.id, deviceId), isOnline))
          .pipe(Effect.orDie)).at(0)
        if (!found?.url || !found.root || !found.abilities.includes(Machine.Ability.driveCopy)) return true
        const chat = `${found.root}/chat`
        const brain = Brain.ID.create()
        const client = yield* HandClient.make({
          url: new URL(found.url),
          token: Effect.gen(function* () {
            const now = Math.floor((yield* Clock.currentTimeMillis) / 1000)
            return yield* signer.sign(
              "hand",
              HandToken.payload({
                machine: found.machineId,
                generation: found.generation,
                brain,
                brainGeneration: 1,
                iat: now,
                exp: now + HandToken.lifetimeSeconds.hand,
              }),
            )
          }),
        }).pipe(Effect.provideService(HttpClient.HttpClient, http))
        const waiting = yield* client["drive.waiting"]().pipe(asking.withPermits(1))
        const results = yield* Effect.forEach(
          waiting.filter((each) => each.kind === "space" && (alsoRefused || each.files.length > 0 || !each.isReadable)),
          (each) =>
            save(client, { deviceId, spaceId: each.spaceId, folder: DriveApi.folderOf(chat, each) }).pipe(
              Effect.timeoutOrElse({ duration: savedWithin, orElse: () => Effect.succeed(false) }),
              Effect.catch((error) =>
                Effect.logWarning("Files that wait on a device were not saved", error).pipe(Effect.as(false)),
              ),
            ),
          // oxlint-disable-next-line ren/no-comments -- A file that never stops changing holds up only its own space.
          { concurrency: "unbounded" },
        )
        return results.every(Boolean)
      }, Effect.scoped)

      // oxlint-disable-next-line ren/no-comments -- Until everything is saved or the device is away. A file that Ren refused is tried one time for each line, because perhaps the drive has space again.
      const start = (id: Device.ID, first: { readonly alsoRefused: boolean }) =>
        Effect.gen(function* () {
          const attempt = yield* Ref.make(first)
          yield* Ref.getAndSet(attempt, { alsoRefused: false }).pipe(
            Effect.flatMap((each) => saveAll(id, each)),
            Effect.catch((error) =>
              Effect.logWarning("Ren could not ask a device for files that wait", error).pipe(Effect.as(false)),
            ),
            Effect.repeat({
              until: (isDone) => isDone,
              schedule: Schedule.exponential(options.firstRetry).pipe(
                Schedule.modifyDelay(({ duration }) => Effect.succeed(Duration.min(duration, options.askEvery))),
              ),
            }),
          )
        }).pipe(Effect.annotateLogs({ device: id }))

      yield* line.online.pipe(
        Stream.runForEach((id) =>
          FiberMap.run(running, id, start(id, { alsoRefused: true }).pipe(Effect.withErrorReporting)),
        ),
        Effect.withErrorReporting,
        Effect.forkScoped,
      )
      yield* database.db
        .select({ id: device.id })
        .from(device)
        .where(isOnline)
        .pipe(
          Effect.flatMap(
            Effect.forEach(
              (row) =>
                FiberMap.run(running, row.id, start(row.id, { alsoRefused: false }).pipe(Effect.withErrorReporting), {
                  onlyIfMissing: true,
                }),
              {
                discard: true,
              },
            ),
          ),
          Effect.withErrorReporting,
          Effect.ignoreCause,
          Effect.repeat(Schedule.spaced(options.askEvery)),
          Effect.forkScoped,
        )
    }),
  )

export const layer = layerWith(timing)
