export * as DeviceCommands from "./commands.js"

import { Effect } from "effect"
import { Command, Flag } from "effect/cli"

export const connectOptions = {
  noBrowser: Flag.Boolean("no-browser").pipe(
    Flag.withDescription("Print the approval URL only"),
    Flag.withDefault(false),
  ),
  newCode: Flag.Boolean("new-code").pipe(
    Flag.withDescription("Connect with a new code, for example to another organization"),
    Flag.withDefault(false),
  ),
  root: Flag.String("root").pipe(
    Flag.withDescription("Folder where each chat gets a folder of its own (default: ~/.ren/chats)"),
    Flag.optional,
  ),
}

export const deviceSubcommands = [
  Command.make("connect", connectOptions).pipe(
    Command.withDescription("Connect this computer, so that your chats can run commands on it"),
    Command.withHandler((input) =>
      Effect.flatMap(
        Effect.promise(() => import("./connect.js")),
        (module) => module.DeviceConnect.connect(input),
      ),
    ),
  ),
]
