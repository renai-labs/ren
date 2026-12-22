export * as TerminalShell from "./terminal-shell.js"

import type { Shell } from "@ren/schema/shell"

export interface Io {
  readonly write: (data: string) => void
  readonly start: (command: string) => Promise<Shell.Info>
  readonly exited: (shellID: Shell.ID, done: () => void) => () => void
  readonly output: (shellID: Shell.ID, cursor: number) => Promise<Shell.Output>
  readonly stop: (shellID: Shell.ID) => Promise<unknown>
  readonly started: (command: string, shellID: Shell.ID | undefined) => void
}

const end = "\u001e"
const marker = `${end}REN_CWD:`
const completed = new RegExp(`\\n?${marker}([^${end}]*)${end}`, "gu")

const poll = 250

const reset = "\u001b[0m"

const clear = "\u001b[2J\u001b[3J\u001b[H"

const frames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"

const dim = (text: string) => `\u001b[2m${text}${reset}`

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`

const crlf = (text: string) => text.replaceAll(/\r?\n/gu, "\r\n")

const shown = (cwd: string | undefined, home: string | undefined) => {
  if (!cwd) return "~"
  if (!home || (cwd !== home && !cwd.startsWith(`${home}/`))) return cwd
  return `~${cwd.slice(home.length)}`
}

const report = (status: string) =>
  `printf '\\n${marker.replace("\u001e", "\\036")}%s\\037%s\\037%s\\036' "${status}" "$__ren_home" "$PWD"`

const wrapped = (command: string, cwd: string | undefined) =>
  [
    "__ren_home=$PWD",
    cwd ? `cd ${quote(cwd)} || { ${report("1")}; exit 1; }` : "",
    command,
    "__ren_status=$?",
    report("$__ren_status"),
    "exit $__ren_status",
  ]
    .filter(Boolean)
    .join("\n")

export function make(folder: string | undefined, io: Io) {
  const history: string[] = []
  let line = ""
  let cursor = 0
  let browsing = -1
  let draft = ""
  let cwd = folder
  let home: string | undefined
  let failed = false
  let active: { ahead: string; interrupt: () => void; close: () => void } | undefined
  let frame = 0

  const prompt = () =>
    `\u001b[1;32mren${reset}:\u001b[1;34m${shown(cwd, home)}${reset}${failed ? "\u001b[1;31m" : ""}$${reset} `

  const redraw = (text: string, position = text.length) => {
    line = text
    cursor = position
    io.write(`\r\u001b[K${prompt()}${line}`)
    const back = line.length - cursor
    if (back > 0) io.write(`\u001b[${back}D`)
  }

  const run = async (command: string) => {
    const since = Date.now()
    let held = ""
    let last = "\n"
    let spinning = false
    let started: Shell.Info | null = null
    let status: number | undefined
    let stopping = false
    let unsubscribe: () => void = () => undefined
    let scheduled: ReturnType<typeof setTimeout> | undefined
    const hide = () => {
      if (spinning) io.write("\r\u001b[K")
      spinning = false
    }
    const show = (text: string) => {
      if (!text) return
      hide()
      io.write(crlf(text))
      last = text.at(-1) ?? last
    }
    const tick = () => {
      if (held === "\n") {
        io.write("\r\n")
        held = ""
        last = "\n"
      }
      if (held || last !== "\n") return
      const seconds = Math.floor((Date.now() - since) / 1000)
      const progress = started ? "Running" : "Starting"
      const phase = stopping ? "Stopping" : progress
      io.write(`\r\u001b[K${dim(`${frames[frame % frames.length]} ${phase} ${seconds}s · Ctrl+C to stop`)}`)
      frame += 1
      spinning = true
    }
    const timer = setInterval(tick, 100)
    const job = {
      ahead: "",
      interrupt: () => {
        job.ahead = ""
        if (!started || stopping) return
        stopping = true
        hide()
        io.write("^C\r\n")
        void io.stop(started.id).catch(() => undefined)
      },
      close: () => {
        active = undefined
        clearInterval(timer)
        clearTimeout(scheduled)
        unsubscribe()
      },
    }
    active = job
    io.write("\u001b[?25l")
    tick()
    const sent = wrapped(command, cwd)
    started = await io.start(sent).catch((error: unknown) => {
      if (active === job)
        show(`\u001b[31m${error instanceof Error ? error.message : "The command did not start"}${reset}\r\n`)
      return null
    })
    const id = started?.id
    io.started(sent, id)
    if (active !== job) return
    const finish = () => {
      if (id) {
        if (status === undefined && !held.includes(end)) show(held)
        failed = status !== 0
      }
      job.close()
      hide()
      io.write("\u001b[?25h")
      if (!stopping && last !== "\n") io.write("\r\n")
      io.write(prompt())
      if (job.ahead) handle(job.ahead)
    }
    if (!id) return finish()
    const flush = (chunk: string) => {
      const text = (held + chunk).replaceAll(completed, (_, report: string) => {
        const fields = report.split("\u001f")
        status = Number(fields[0])
        home = fields[1] || home
        cwd = fields[2] || cwd
        return ""
      })
      const at = text.lastIndexOf(end)
      const incomplete = at >= 0 && (marker.startsWith(text.slice(at)) || text.startsWith(marker, at))
      const cut = incomplete ? at : text.length
      const keep = status === undefined && text[cut - 1] === "\n" ? cut - 1 : cut
      show(text.slice(0, keep))
      held = text.slice(keep)
    }
    let exited = false
    let offset = 0
    let misses = 0
    const read = () => {
      clearTimeout(scheduled)
      scheduled = undefined
      const ended = exited
      void io
        .output(id, offset)
        .catch(() => undefined)
        .then((got) => {
          if (active !== job) return
          misses = got ? 0 : misses + 1
          if (got) {
            flush(got.output)
            if (status !== undefined) return finish()
            const more = got.cursor > offset && got.cursor < got.size
            offset = Math.max(offset, got.cursor)
            if (more) return read()
          }
          if (ended || misses >= 4) return finish()
          if (exited) return read()
          scheduled = setTimeout(read, poll)
        })
    }
    unsubscribe = io.exited(id, () => {
      exited = true
      if (active === job && scheduled !== undefined) read()
    })
    read()
  }

  const submit = (text = line.trim()) => {
    io.write("\r\n")
    line = ""
    cursor = 0
    browsing = -1
    if (!text) return io.write(prompt())
    if (history.at(-1) !== text) history.push(text)
    if (text === "clear") return io.write(clear + prompt())
    void run(text)
  }

  const browse = (step: -1 | 1) => {
    const length = history.length
    const next = (browsing < 0 ? length : browsing) + step
    if (next < 0 || next > length) return
    if (browsing < 0) draft = line
    browsing = next === length ? -1 : next
    redraw(history[next] ?? draft)
  }

  const replace = (from: number, to: number, text = "") =>
    redraw(line.slice(0, from) + text + line.slice(to), from + text.length)

  const word = () => replace(line.slice(0, cursor).replace(/\S+\s*$/u, "").length, cursor)

  const move = (step: -1 | 1) => {
    if (cursor + step < 0 || cursor + step > line.length) return
    cursor += step
    io.write(step < 0 ? "\u001b[D" : "\u001b[C")
  }

  const keys: Record<string, () => void> = {
    "\r": submit,
    "\u007f": () => {
      if (cursor > 0) replace(cursor - 1, cursor)
    },
    "\u001b[3~": () => {
      if (cursor < line.length) replace(cursor, cursor + 1)
    },
    "\u001b[D": () => move(-1),
    "\u001b[C": () => move(1),
    "\u001b[A": () => browse(-1),
    "\u001b[B": () => browse(1),
    "\u001b[H": () => redraw(line, 0),
    "\u001b[F": () => redraw(line),
    "\u0001": () => redraw(line, 0),
    "\u0005": () => redraw(line),
    "\u0015": () => replace(0, cursor),
    "\u000b": () => replace(cursor, line.length),
    "\u0017": word,
    "\u001b\u007f": word,
    "\u000c": () => {
      io.write(clear)
      redraw(line, cursor)
    },
    "\u0003": () => {
      io.write("^C")
      submit("")
    },
    "\t": () => undefined,
  }

  const handle = (data: string): void => {
    if (active) {
      if (data === "\u0003") return active.interrupt()
      active.ahead += data
      return
    }
    const key = Object.hasOwn(keys, data) && keys[data]
    if (key) return key()
    if (data.startsWith("\u001b")) return
    const lines = data.split(/\r\n?|\n/u)
    lines.some((part, index) => {
      const text = part.replaceAll(/\p{Cc}/gu, "")
      if (text) replace(cursor, cursor, text)
      if (index === lines.length - 1) return true
      submit()
      if (!active) return false
      active.ahead += lines.slice(index + 1).join("\r")
      return true
    })
  }

  io.write(prompt())
  return {
    input: handle,
    moveTo: (folder: string) => {
      if (folder === cwd) return
      cwd = folder
      if (!active) redraw(line, cursor)
    },
    open: () => () => active?.close(),
  }
}

export type TerminalShell = ReturnType<typeof make>
