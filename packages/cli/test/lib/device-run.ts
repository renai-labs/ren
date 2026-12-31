import { BunServices } from "@effect/platform-bun"
import { Ren } from "@renai-labs/sdk/effect"
import { Effect, Layer, Option } from "effect"
import { FetchHttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { DeviceProgramFile } from "../../src/device/program.js"
import { DeviceRun } from "../../src/device/run.js"
import { Output } from "../../src/services/output.js"

// oxlint-disable-next-line ren/no-comments -- `ren device connect` after the pairing, with a clock that the test moves. A process of its own, because the home folder of a process cannot change.
const main = Effect.gen(function* () {
  const context = yield* Effect.context()
  yield* TestClock.setTime(Date.now())
  process.on("message", (message: { readonly advance: number }) => {
    void Effect.runPromiseWith(context)(TestClock.adjust(message.advance)).then(() => process.send?.("advanced"))
  })
  yield* DeviceProgramFile.prepare
  yield* DeviceRun.run({
    client: yield* Ren.make({ baseUrl: new URL(process.env.CONTROL ?? "") }),
    computer: { os: "linux", arch: "x64" },
    root: Option.none(),
  })
}).pipe(
  Effect.scoped,
  Effect.provide([TestClock.layer(), Output.layer.pipe(Layer.provide(BunServices.layer)), FetchHttpClient.layer]),
)

await Effect.runPromise(main)
