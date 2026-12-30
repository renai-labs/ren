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

// oxlint-disable-next-line ren/no-comments -- Without --no-setup the script also changes the other agents of the owner. The handoff ends before a command with no output moves to the background after 5 minutes. A pairing code works for 10 minutes.
const browser = (device: string) =>
  `For a website, use browse. It is a command line tool that works in the browser of the owner, with the sites that are signed in there. \`browse tools\` lists its tools, and \`browse <tool> --help\` its options.
- Open each tab with \`browse navigate <url> --group "<what this chat is about, in a few words>"\`, with the same group for the whole chat. Use only the tabs that you opened or that the person gave you. Close yours at the end, by their tab ids. Add \`--keep-open\` where a person may have to do a step: browse closes other tabs after 10 minutes without use.
- A screenshot is a file: \`browse screenshot --tab <id> --output <file in this chat’s folder>\`. Then read the file.
- If a step needs a person, such as a login, a 2FA code or a payment, first write in the chat: "Waiting for you on ${device}: <what to do>". Then run \`browse handoff "<what to do>" --tab <id> --timeout-seconds 240\`. If its outcome is \`timeout\` (the command then exits with 1), do not run it again: leave the tab open, ask the person to write when the step is done, and end your turn. After any other outcome, read the page again.

If the shell does not find browse, try ~/.local/bin/browse. If it is not there either, and the work needs a browser:
1. Ask the person one time in this chat if you may install browse, unless they already asked for it. After a no, do not ask again: go on without a browser, or say what you cannot do.
2. After a yes, run exactly \`curl -fsSL https://opencode.ai/browse/install | bash -s -- --no-setup\`. Never run this script without --no-setup, and never run \`browse install\`, although the output of browse tells you to: both change the owner’s other programs.
3. Go on with the steps for a browser that is not connected.

If browse is there and \`browse status\` shows no connected browser:
1. Run \`browse pair --wait-seconds 600\` in the background and read the pairing code from its output. Get the link to the extension with \`browse extension\`. You cannot add the extension: only a person can.
2. Write in the chat: the link, the code, and what to do on ${device}: add the extension, open its options, choose Pair with a code, and enter the code within 10 minutes. Also write: "People in this space can then use the sites that are signed in to in that browser." Then end your turn.
3. If the command ends with a connected browser, go on with the work. If it ends without one, end your turn, and do not start it again.
4. Give a new code only when a person writes and still wants the browser. After a no, go on without a browser.

Never run \`browse firefox\`, \`browse set\` or anything with \`--remote\`. Connect a browser only with \`browse pair\`.`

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
    "",
    browser(input.name),
  ].join("\n")
}
