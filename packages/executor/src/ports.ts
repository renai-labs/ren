export * as Ports from "./ports.js"

import { Effect } from "effect"
import { readdir, readFile, readlink } from "node:fs/promises"

export interface Listener {
  readonly host: "127.0.0.1" | "[::1]"
  readonly pid: number
  readonly startedAt: string
  // oxlint-disable-next-line ren/no-comments -- The process, its parents, and the group of each: a server that left the command that started it keeps the group.
  readonly lineage: ReadonlyArray<number>
  readonly directory: string | undefined
}

interface Info {
  readonly parent: number
  readonly group: number
  readonly startedAt: string
}

const maxParents = 32

const isLinux = process.platform === "linux"

export const isSupported = isLinux || process.platform === "darwin"

const orUndefined = <A>(reading: Promise<A>) => reading.catch(() => undefined)

const run = (command: ReadonlyArray<string>) => Bun.$`${command}`.nothrow().quiet().text()

const infoOfLinux = async (pid: number): Promise<Info | undefined> => {
  const stat = await orUndefined(readFile(`/proc/${pid}/stat`, "utf8"))
  const fields = stat?.slice(stat.lastIndexOf(")") + 2).split(" ")
  const startedAt = fields?.at(19)
  if (!fields || !startedAt || fields.at(0) === "Z") return undefined
  return { parent: Number(fields.at(1)), group: Number(fields.at(2)), startedAt }
}

const infoOfMac = async (pid: number): Promise<Info | undefined> => {
  const found = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/u.exec(await run(["ps", "-o", "ppid=,pgid=,lstart=", "-p", String(pid)]))
  const startedAt = found?.at(3)
  return found && startedAt ? { parent: Number(found.at(1)), group: Number(found.at(2)), startedAt } : undefined
}

const infoOf = isLinux ? infoOfLinux : infoOfMac

const loopbackHosts: Readonly<Record<string, Listener["host"]>> = {
  "00000000": "127.0.0.1",
  "0100007F": "127.0.0.1",
  "0000000000000000FFFF00000100007F": "127.0.0.1",
  "00000000000000000000000000000000": "[::1]",
  "00000000000000000000000001000000": "[::1]",
}

const listening = "0A"

const socketsOfLinux = async (port: number) => {
  const tables = await Promise.all(
    ["/proc/net/tcp", "/proc/net/tcp6"].map((path) => orUndefined(readFile(path, "utf8"))),
  )
  return new Map<string, Listener["host"]>(
    tables.flatMap((table) =>
      (table ?? "").split("\n").flatMap((line) => {
        const fields = line.trim().split(/\s+/u)
        const [address, hexPort] = (fields.at(1) ?? "").split(":")
        const host = loopbackHosts[address ?? ""]
        const inode = fields.at(9)
        return host && inode && fields.at(3) === listening && Number.parseInt(hexPort ?? "", 16) === port
          ? [[`socket:[${inode}]`, host] as const]
          : []
      }),
    ),
  )
}

const ownersOnLinux = async (port: number) => {
  const sockets = await socketsOfLinux(port)
  if (sockets.size === 0) return { isTaken: false, owners: [] }
  const pids = (await readdir("/proc")).filter((name) => /^\d+$/u.test(name))
  const owners = await Promise.all(
    pids.map(async (pid) => {
      const files = (await orUndefined(readdir(`/proc/${pid}/fd`))) ?? []
      const links = await Promise.all(files.map((file) => orUndefined(readlink(`/proc/${pid}/fd/${file}`))))
      const host = links.map((link) => sockets.get(link ?? "")).find(Boolean)
      return host ? [{ pid: Number(pid), host }] : []
    }),
  )
  return { isTaken: true, owners: owners.flat() }
}

const ownersOnMac = async (port: number) => {
  const lines = (await run(["lsof", "-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpn"])).split("\n")
  const owners = new Map<number, Listener["host"]>()
  let pid = 0
  for (const line of lines) {
    if (line.startsWith("p")) pid = Number(line.slice(1))
    const address = line.startsWith("n") ? line.slice(1, line.lastIndexOf(":")) : ""
    if (address === "*" || address === "127.0.0.1") owners.set(pid, "127.0.0.1")
    if (address === "[::1]" && !owners.has(pid)) owners.set(pid, "[::1]")
  }
  return { isTaken: owners.size > 0, owners: [...owners].map(([owner, host]) => ({ pid: owner, host })) }
}

const directoryOf = async (pid: number) => {
  if (isLinux) return orUndefined(readlink(`/proc/${pid}/cwd`))
  const lines = (await run(["lsof", "-a", "-p", String(pid), "-d", "cwd", "-Fn"])).split("\n")
  return lines.find((line) => line.startsWith("n"))?.slice(1)
}

const lineageOf = async (pid: number, info: Info, depth = 0): Promise<ReadonlyArray<number>> => {
  const own = [pid, info.group]
  if (info.parent <= 1 || depth >= maxParents) return own
  const parent = await infoOf(info.parent)
  return [...own, ...(parent ? await lineageOf(info.parent, parent, depth + 1) : [info.parent])]
}

// oxlint-disable-next-line ren/no-comments -- Who serves a port of this machine to the machine itself. `isTaken` without a listener: another user of the machine owns the port.
export const at = (port: number) =>
  Effect.promise(async () => {
    const { isTaken, owners } = await (isLinux ? ownersOnLinux(port) : ownersOnMac(port))
    const listeners = await Promise.all(
      owners.map(async ({ pid, host }): Promise<ReadonlyArray<Listener>> => {
        const info = await infoOf(pid)
        if (!info) return []
        return [
          {
            host,
            pid,
            startedAt: info.startedAt,
            lineage: await lineageOf(pid, info),
            directory: await directoryOf(pid),
          },
        ]
      }),
    )
    return { isTaken, listeners: listeners.flat() }
  })

// oxlint-disable-next-line ren/no-comments -- None: the process is gone. A system gives the number of a process to another one later, with another start.
export const startOf = (pid: number) => Effect.promise(async () => (await infoOf(pid))?.startedAt)

export const isAlive = (listener: Pick<Listener, "pid" | "startedAt">) =>
  Effect.promise(async () => (await infoOf(listener.pid))?.startedAt === listener.startedAt)

export const commandOf = (pid: number) =>
  Effect.promise(async () =>
    isLinux
      ? ((await orUndefined(readFile(`/proc/${pid}/cmdline`, "utf8"))) ?? "").replaceAll("\0", " ")
      : run(["ps", "-ww", "-o", "args=", "-p", String(pid)]),
  )
