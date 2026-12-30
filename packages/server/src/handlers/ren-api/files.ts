import { FilesApi } from "@ren/brain-api/files-api"
import { CallingBrain, RenApi } from "@ren/brain-api/ren-api"
import { DeviceDrive } from "@ren/core/device/drive"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

const failures = {
  "DeviceDrive.Refused": (error: DeviceDrive.Refused) =>
    Effect.fail(new FilesApi.LinkRefusedError({ message: error.message, reason: error.reason })),
  "Drives.Unavailable": () =>
    Effect.fail(new FilesApi.StorageUnavailableError({ message: "The drive did not answer. Try again." })),
}

export const BrainFilesHandler = HttpApiBuilder.group(RenApi, "files", (handlers) =>
  Effect.gen(function* () {
    const drive = yield* DeviceDrive.Service
    return handlers
      .handle("files.list", (request) =>
        Effect.flatMap(CallingBrain, (caller) => drive.list(caller, request.params.id, request.query)).pipe(
          Effect.catchTags(failures),
        ),
      )
      .handle("files.link", (request) =>
        Effect.gen(function* () {
          const caller = yield* CallingBrain
          const input = request.payload
          if (input.direction === "upload") return yield* drive.upload(caller, request.params.id, input)
          return { type: "link" as const, link: yield* drive.download(caller, request.params.id, input) }
        }).pipe(Effect.catchTags(failures)),
      )
      .handle("files.remove", (request) =>
        Effect.flatMap(CallingBrain, (caller) => drive.remove(caller, request.params.id, request.payload)).pipe(
          Effect.catchTags(failures),
        ),
      )
  }),
)
