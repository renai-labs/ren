export * as DeviceProgram from "./program.js"

import { GetObjectCommand } from "@aws-sdk/client-s3"
import { Bundle } from "@ren/schema/bundle"
import type { Device } from "@ren/schema/device"
import { Context, Duration, Effect, Layer, Option, Schema } from "effect"
import { Bundles } from "../bundles.js"
import { Primitive } from "../primitive.js"

export interface Interface {
  // oxlint-disable-next-line ren/no-comments -- The program for one kind of computer. Its checksum comes from here, over the connection to Ren, and its bytes from the storage: a file that somebody changed in the storage does not start.
  readonly find: (computer: {
    readonly os: Device.Os
    readonly arch: Device.Arch
  }) => Effect.Effect<Device.Program, Primitive.NotFound>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/DeviceProgram") {}

const Current = Schema.fromJsonString(
  Schema.Struct({ devicePrograms: Schema.optionalKey(Schema.Array(Bundle.DeviceProgram)) }),
)

const missing = new Primitive.NotFound({ message: "This Ren has no program for this computer." })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const storage = yield* Bundles.storage
    if (Option.isNone(storage)) return Service.of({ find: () => Effect.fail(missing) })
    const { bucket, s3 } = storage.value
    // oxlint-disable-next-line ren/no-comments -- Nobody is signed in when a computer asks, so its calls do not reach the storage each time.
    const programs = yield* Effect.tryPromise((abortSignal) =>
      s3
        .send(new GetObjectCommand({ Bucket: bucket, Key: `${Bundles.folder}${Bundle.manifestKey}` }), { abortSignal })
        .then((object) => object.Body?.transformToString() ?? ""),
    ).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Current)),
      Effect.map((manifest) => manifest.devicePrograms ?? []),
      Effect.timeout("15 seconds"),
      Effect.orDie,
      Effect.cachedWithTTL(Duration.seconds(5)),
    )
    return Service.of({
      find: Effect.fn("DeviceProgram.find")(function* (computer) {
        const program = (yield* programs).find((each) => each.os === computer.os && each.arch === computer.arch)
        if (!program) return yield* missing
        return {
          version: program.version,
          url: yield* Bundles.linkOf(storage.value, Bundle.deviceKeyOf(program)),
          sha256: program.sha256,
          sizeBytes: program.sizeBytes,
          // oxlint-disable-next-line ren/no-comments -- A version is a hash, which has no order, so no program is too old by its version.
          isRequired: false,
        }
      }),
    })
  }),
)
