export * as OpenCodeDevice from "./device.js"

import type { AppCatalog } from "@ren/schema/app-catalog"
import { Credential } from "@ren/schema/credential"
import { Packages } from "@ren/schema/packages"
import { Option, Record } from "effect"
import type { HandConnections } from "../../hand/connections.js"
import { OpenCodeMcp } from "./mcp.js"

// oxlint-disable-next-line ren/no-comments -- The names only, never a value. GH_TOKEN and git's header are left out: git has the owner's login there.
export const keysOf = (env: HandConnections.Env): ReadonlyArray<string> =>
  [
    ...Object.keys(env.delivered ?? {}),
    ...Object.keys(Record.filter(env.placeholders, (value, name) => value === Credential.placeholder(name))),
  ].toSorted()

const installing = (apps: Option.Option<AppCatalog.Info>) =>
  Option.match(apps, {
    onNone: () => [],
    onSome: (info) =>
      info.catalog.apps.flatMap((app) =>
        app.environment && Packages.steps(app.environment).length > 0 ? [app.name] : [],
      ),
  })

export const instructions = (input: {
  readonly name: string
  readonly folder: string
  readonly keys: ReadonlyArray<string>
  readonly apps: Option.Option<AppCatalog.Info>
}) => {
  const programs = installing(input.apps)
  return [
    `Your file and shell tools run on ${input.name}. It is a person’s own computer, not a Ren cloud device, and your commands run as its owner.`,
    `- Work in this chat’s folder, ${input.folder}, and get the code there yourself. If the project is already on this computer, you can make a git worktree of it in the chat’s folder, on a new branch. This is faster than a download.`,
    "- Do not change the files or the branch in the owner’s own folder, unless the person asks for it.",
    "- If the chat is not of the owner, clone the repository. Do not make a worktree of the owner’s folder.",
    "- git uses the login of the owner. Ren gives no GitHub access to a command here.",
    "- Use the programs that are on this computer. Ask before you install one.",
    ...(programs.length > 0
      ? [`- Ren did not install the programs that these apps use: ${programs.join(", ")}. They can be missing.`]
      : []),
    `- No key of Ren is on this computer, also not as an environment variable.${input.keys.length > 0 ? ` These do not work in a command here: ${input.keys.join(", ")}.` : ""} The tools of apps work as usual, because Ren calls them.`,
    ...OpenCodeMcp.appsNeedingKeys(input.apps).map(
      (app) => `- ${app} needs a Ren cloud device. Its tools are not here.`,
    ),
    ...(input.keys.length > 0
      ? [
          "- If the work needs one of these keys, say so. The person can sign in on this computer, or move the chat to a Ren cloud device.",
        ]
      : []),
  ].join("\n")
}
