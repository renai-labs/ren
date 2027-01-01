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
import { and, eq, isNull } from "drizzle-orm"
import { Clock, Duration, Effect, FiberMap, Layer, Stream } from "effect"
import { HttpClient } from "effect/http"
import type { Drives } from "../drives.js"
import { Signer } from "../signer.js"
import { DeviceDrive } from "./drive.js"
import { DeviceLine } from "./line.js"

const lookEvery = Duration.seconds(5)

const savedWithin = Duration.minutes(10)

const refused = (error: DeviceDrive.Refused | Drives.Unavailable) =>
  error._tag === "DeviceDrive.Refused"
    ? new DriveCopy.NoLink({ message: error.message, isFinal: true })
    : new DriveCopy.NoLink({ message: "The drive did not answer.", isFinal: false })

// oxlint-disable-next-line ren/no-comments -- A person can change files of a drive on a device that is offline. When it is back, perhaps no chat works on it, so Ren saves what waits there. The executor gives each file to one caller, so a brain that works there at the same time does no harm.
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const database = yield* Database.Service
    const line = yield* DeviceLine.Service
    const drive = yield* DeviceDrive.Service
    const signer = yield* Signer.Service
    const http = yield* HttpClient.HttpClient
    const running = yield* FiberMap.make<Device.ID>()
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
      yield* copy.turnStarted
      yield* copy.open({ kind: "space", folder: place.folder, access: "write" })
      const seen = { waiting: "" }
      // oxlint-disable-next-line ren/no-comments -- A file that can never be saved, such as one that is too large, waits forever. So this ends when nothing changes any more.
      yield* Effect.gen(function* () {
        const before = seen.waiting
        const found = yield* client["drive.waiting"]()
        seen.waiting = JSON.stringify(found.filter((each) => each.spaceId === place.spaceId))
        return seen.waiting === before && copy.files().every((file) => file.state === "failed")
      }).pipe(Effect.delay(lookEvery), Effect.repeat({ until: (isDone) => isDone }))
    }, Effect.scoped)

    const saveAll = Effect.fn("DeviceWaiting.saveAll")(
      function* (deviceId: Device.ID) {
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
          .where(and(eq(device.id, deviceId), isNull(device.removed_at)))
          .pipe(Effect.orDie)).at(0)
        if (!found?.url || !found.root || !found.abilities.includes(Machine.Ability.driveCopy)) return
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
        const waiting = yield* client["drive.waiting"]()
        yield* Effect.forEach(
          waiting,
          (each) =>
            save(client, { deviceId, spaceId: each.spaceId, folder: DriveApi.folderOf(chat, each) }).pipe(
              Effect.catch((error) => Effect.logWarning("Files that wait on a device were not saved", error)),
            ),
          { discard: true },
        )
      },
      Effect.scoped,
      Effect.timeoutOption(savedWithin),
    )

    yield* line.online.pipe(
      Stream.runForEach((id) =>
        FiberMap.run(
          running,
          id,
          saveAll(id).pipe(
            Effect.catch((error) => Effect.logWarning("Ren could not ask a device for files that wait", error)),
            Effect.annotateLogs({ device: id }),
            Effect.withErrorReporting,
          ),
        ),
      ),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )
  }),
)
