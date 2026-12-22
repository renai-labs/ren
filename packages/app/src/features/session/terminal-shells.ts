import { Function, Schema } from "effect"
import type { Session } from "@ren/schema/session"
import type { SessionMessage } from "@ren/schema/session/message"
import { Platform } from "../../platform/platform.js"
import { Preference } from "../../lib/preference.js"
import { isShellNotice } from "./chat-view.js"

const Entry = Schema.Struct({ shells: Schema.Array(Schema.String), commands: Schema.Array(Schema.String) })

const saved = Preference.make("terminal.shells.v1", Schema.Record(Schema.String, Entry), {})

const kept = 200

const chats = 50

const empty = { shells: [], commands: [] }

const index = Function.memoize((entry: typeof Entry.Type) => {
  const shells = new Set(entry.shells)
  const commands = new Set(entry.commands)
  const has = (shell: { readonly id?: string | undefined; readonly command?: string | undefined }) =>
    (shell.id !== undefined && shells.has(shell.id)) || (shell.command !== undefined && commands.has(shell.command))
  return {
    has,
    message: (message: SessionMessage.Info) => {
      if (message.type === "shell") return has({ id: message.shellID, command: message.command })
      return isShellNotice(message) && has({ id: message.metadata?.shellID, command: message.description })
    },
  }
})

export function useTerminalShells(root: Session.ID) {
  return index(Preference.usePreference(saved)[root] ?? empty)
}

export function useMarkTerminalShell(root: Session.ID) {
  const storage = Platform.usePlatform().storage
  const update = (command: string, result?: { id: string | undefined }) => {
    const all = saved.read(storage)
    const entry = all[root] ?? empty
    const commands = entry.commands.filter((each) => each !== command)
    if (!result) commands.push(command)
    const shells = result?.id ? [...entry.shells, result.id].slice(-kept) : entry.shells
    const others = Object.entries(all).filter((entry) => entry[0] !== root)
    saved.write(storage, Object.fromEntries([...others.slice(1 - chats), [root, { shells, commands }]]))
  }
  return {
    starting: (command: string) => update(command),
    started: (command: string, id: string | undefined) => update(command, { id }),
  }
}
