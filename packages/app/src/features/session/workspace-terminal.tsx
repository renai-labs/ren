import { use, useRef, useState } from "react"
import { RegistryContext } from "@effect/atom-react"
import { Terminal, type TerminalHandle } from "@wterm/react"
import { ChatReact } from "@ren/chat/react"
import type { Session } from "@ren/schema/session"
import type { Shell } from "@ren/schema/shell"
import { Workspace } from "../../components/workspace-pending.js"
import { TerminalShell } from "./terminal-shell.js"
import { useMarkTerminalShell } from "./terminal-shells.js"

export function TerminalTab(props: { root: Session.ID; focus: string | undefined; folder: string | undefined }) {
  const root = props.root
  const terminal = useRef<TerminalHandle>(null)
  const [shell, setShell] = useState<TerminalShell.TerminalShell>()
  const start = ChatReact.useAction(root, (opened, command: string) => opened.runShell(command))
  const atoms = ChatReact.useAtoms()
  const registry = use(RegistryContext)
  const info = ChatReact.useAction(root, (opened, shellID: Shell.ID) => opened.shell(root, shellID))
  const mark = useMarkTerminalShell(root)
  const io: TerminalShell.Io = {
    write: (data) => terminal.current?.write(data),
    start: (command) => {
      mark.starting(command)
      return start(command)
    },
    exited: (shellID, done) => {
      const atom = atoms.shellRunning({ root, shellID })
      let seen = registry.get(atom)
      const unsubscribe = registry.subscribe(atom, (running) => {
        if (running) seen = true
        else if (seen) done()
      })
      if (!seen)
        void info(shellID).then(
          (current) => (current.status === "running" ? undefined : done()),
          () => undefined,
        )
      return unsubscribe
    },
    output: ChatReact.useAction(root, (opened, id: Shell.ID, cursor: number) => opened.shellOutput(root, id, cursor)),
    stop: ChatReact.useAction(root, (opened, id: Shell.ID) => opened.stopShell(root, id)),
    started: mark.started,
  }
  return (
    <div ref={shell?.open} className={Workspace.pane}>
      <Terminal
        ref={terminal}
        autoResize
        cursorBlink
        aria-label="Terminal"
        className="min-h-0 flex-1 rounded-none bg-transparent px-4 py-3 shadow-none [--term-bg:var(--background)] [--term-cursor:var(--foreground)] [--term-fg:var(--foreground)] [--term-font-family:var(--font-mono)] [--term-font-size:var(--ren-code-terminal-size)] [--term-row-height:calc(var(--ren-code-terminal-size)*1.5)]"
        onReady={() => setShell(TerminalShell.make(props.folder, io))}
        onData={(data) => shell?.input(data)}
      />
      {shell ? (
        <span
          key={props.focus}
          hidden
          ref={(node) => {
            if (!node) return
            if (props.folder) shell.moveTo(props.folder)
            terminal.current?.focus()
          }}
        />
      ) : null}
    </div>
  )
}
