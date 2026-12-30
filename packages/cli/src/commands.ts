export * as Commands from "./commands.js"

import { Argument, Command, Flag } from "effect/cli"

export const folder = {
  folder: Argument.String("folder").pipe(Argument.withDescription("Folder to use"), Argument.withDefault(".ren")),
}

export const planOptions = {
  ...folder,
  force: Flag.Boolean("force").pipe(
    Flag.withDescription("Show each conflict as the value that apply --force overwrites"),
    Flag.withDefault(false),
  ),
}

export const applyOptions = {
  ...folder,
  plan: Flag.String("plan").pipe(Flag.withDescription("Plan digest (required noninteractively)"), Flag.optional),
  allowArchive: Flag.Boolean("allow-archive").pipe(
    Flag.withDescription("Allow archives noninteractively"),
    Flag.withDefault(false),
  ),
  allowFileLoss: Flag.Boolean("allow-file-loss").pipe(
    Flag.withDescription("Allow noninteractively that replaced machines lose files that are not on GitHub"),
    Flag.withDefault(false),
  ),
  force: Flag.Boolean("force").pipe(
    Flag.withDescription("Apply the folder over each resource that also changed in Ren"),
    Flag.withDefault(false),
  ),
}

export const loginOptions = {
  noBrowser: Flag.Boolean("no-browser").pipe(
    Flag.withDescription("Print the sign-in URL only"),
    Flag.withDefault(false),
  ),
}

export const upgradeOptions = {
  version: Argument.String("version").pipe(Argument.withDescription("Release to install"), Argument.optional),
}

export const root = Command.make("ren").pipe(Command.withDescription("Ren CLI"))
export const login = Command.make("login", loginOptions).pipe(Command.withDescription("Sign in"))
export const logout = Command.make("logout").pipe(Command.withDescription("Sign out"))
export const whoami = Command.make("whoami").pipe(Command.withDescription("Show the signed-in user"))
export const upgrade = Command.make("upgrade", upgradeOptions).pipe(Command.withDescription("Update ren"))
export const health = Command.make("health").pipe(Command.withDescription("Check server health"))
export const infra = Command.make("infra").pipe(Command.withDescription("Manage infrastructure"))
export const validate = Command.make("validate", folder).pipe(Command.withDescription("Check the folder’s files"))
export const plan = Command.make("plan", planOptions).pipe(Command.withDescription("Preview changes"))
export const apply = Command.make("apply", applyOptions).pipe(Command.withDescription("Apply changes"))
export const pull = Command.make("pull", folder).pipe(
  Command.withDescription("Write the organization’s setup into the folder"),
)
