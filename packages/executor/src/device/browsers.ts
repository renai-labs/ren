export * as ConnectedBrowsers from "./browsers.js"

import { Duration, Effect, Option, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { homedir } from "node:os"
import { join } from "node:path"

// oxlint-disable-next-line ren/no-comments -- The names are only for a text in a dialog, so a slow browse never holds up the connection of the device.
export const answersWithin = Duration.seconds(3)

const maximumChars = 1024 * 1024

const Status = Schema.fromJsonString(
  Schema.Struct({
    extension: Schema.Struct({
      browsers: Schema.Array(Schema.Struct({ name: Schema.String, connected: Schema.Boolean })),
    }),
  }),
)

class Refused extends Schema.TaggedError<Refused>()("ConnectedBrowsers.Refused", { message: Schema.String }) {}

// oxlint-disable-next-line ren/no-comments -- The folder of the install script first: some Linux systems have another program with the name browse.
export const commands = () => [join(homedir(), ".local", "bin", "browse"), "browse"]

// oxlint-disable-next-line ren/no-comments -- `browse status` starts nothing: without its relay it names no browser. Its answer also has the addresses of the open tabs, so no log and no error has it.
const ask = (command: string) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const handle = yield* spawner.spawn(
      ChildProcess.make(command, ["status", "--json"], { stdin: "ignore", stderr: "ignore", killSignal: "SIGKILL" }),
    )
    const answer = yield* handle.stdout.pipe(
      Stream.decodeText(),
      Stream.runFoldEffect(
        () => "",
        (kept, text) =>
          kept.length + text.length > maximumChars
            ? Effect.fail(new Refused({ message: "The answer is too long" }))
            : Effect.succeed(kept + text),
      ),
    )
    const status = yield* Schema.decodeEffect(Status)(answer)
    return status.extension.browsers.flatMap((browser) => (browser.connected ? [browser.name] : []))
  }).pipe(Effect.scoped)

export const names = Effect.fn("ConnectedBrowsers.names")((found: ReadonlyArray<string> = commands()) =>
  Effect.firstSuccessOf(found.map(ask)).pipe(
    Effect.timeoutOption(answersWithin),
    Effect.catchCause(() => Effect.succeedNone),
    Effect.map(Option.getOrElse((): ReadonlyArray<string> => [])),
  ),
)
