export * as BoatImage from "./boat-image.js"

import { BunRuntime } from "@effect/platform-bun"
import { Config, Console, Effect, Option, Schedule, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { join } from "node:path"
import { BoatClient } from "../src/machine-provider/boat-client.js"
import { BoatImages } from "../src/machine-provider/boat-images.js"
import { BoatUsage } from "../src/machine-provider/boat-usage.js"
import { Boat } from "../src/machine-provider/boat.js"

class Unbuilt extends Schema.TaggedError<Unbuilt>()("BoatImage.Unbuilt", { message: Schema.String }) {}

const Root = Schema.fromJsonString(Schema.Struct({ packageManager: Schema.String }))

const size = "small"

const read = (path: string) => Effect.promise(() => Bun.file(path).text())

// oxlint-disable-next-line ren/no-comments -- The name has a hash of all that the image is made of, so an image that Boat has is not built again.
export const imageOf = Effect.fnUntraced(function* (repository: string) {
  const start = yield* read(join(repository, "packages/brain/machine/start.sh"))
  const setup = yield* read(join(repository, "packages/brain/boat/setup.sh"))
  const root = yield* Schema.decodeUnknownEffect(Root)(yield* read(join(repository, "package.json")))
  const script = [
    `START_SH=${Buffer.from(start).toString("base64")}`,
    `BUN_VERSION=${root.packageManager.replace(/^bun@/u, "")}`,
    setup,
  ].join("\n")
  const version = new Bun.CryptoHasher("sha256").update(script).digest("hex").slice(0, 16)
  return { image: `ren-hand-${version}`, script }
})

const program = Effect.gen(function* () {
  const { image, script } = yield* imageOf(join(import.meta.dir, "../../.."))
  const client = yield* BoatClient.make
  const isReady = Option.exists(yield* client.snapshot(image), (snapshot) => snapshot.status === "ready")
  if (isReady) return yield* Console.log(`BOAT_IMAGE=${image}`)
  const price = (BoatUsage.sizes[size].microUsdPerHour / 1_000_000).toFixed(3)
  if (!(yield* Config.Boolean("BOAT_IMAGE_APPROVED").pipe(Config.withDefault(false))))
    return yield* new Unbuilt({
      message: `Boat does not have ${image}. Its build runs a ${size} machine for some minutes, at $${price} an hour, and saves one snapshot, which needs Boat’s $100 plan. Set BOAT_IMAGE_APPROVED=1 to build it.`,
    })
  const owner = yield* Config.NonEmptyString("BOAT_OWNER").pipe(Config.withDefault(Boat.defaultOwner))
  const started = yield* BoatImages.start(client, { owner, image, system: Option.none(), size, script })
  const ended =
    started._tag === "Building"
      ? yield* BoatImages.status(client, started.id).pipe(
          Effect.repeat({ until: (state) => state._tag !== "Building", schedule: Schedule.spaced("10 seconds") }),
        )
      : started
  if (ended._tag !== "Ready")
    return yield* new Unbuilt({ message: ended._tag === "Failed" ? ended.reason : "The build did not end" })
  yield* Console.log(`BOAT_IMAGE=${ended.image}`)
})

if (import.meta.main) BunRuntime.runMain(program.pipe(Effect.provide(FetchHttpClient.layer)))
