export * as DriveOperations from "./operations.js"

import { DriveApi } from "@ren/hand-api/drive-api"
import { HandApi } from "@ren/hand-api/hand-api"
import { Effect, Stream } from "effect"
import { DeviceDrives } from "./drives.js"

// oxlint-disable-next-line ren/no-comments -- Only the executor of a person's own device serves these calls.
export const layer = DriveApi.Rpcs.toLayer(
  Effect.gen(function* () {
    const drives = yield* DeviceDrives.Service
    return DriveApi.Rpcs.of({
      "files.download": (input) => drives.download(input),
      "drive.open": (input) => drives.open(input),
      "drive.work": (input) => Stream.unwrap(Effect.map(HandApi.Caller, (caller) => drives.work(caller.brain, input))),
      "drive.transfer": (input) => drives.transfer(input),
      "drive.answer": (input) => drives.answer(input),
      "drive.fetch": (input) => Effect.flatMap(HandApi.Caller, (caller) => drives.fetch(caller.brain, input)),
      "drive.put": (input) => drives.put(input),
      "drive.saved": (input) => drives.saved(input),
      "drive.remove": (input) => drives.remove(input),
      "drive.waiting": () => drives.waiting,
      "drive.close": (input) => drives.close(input),
    })
  }),
)
