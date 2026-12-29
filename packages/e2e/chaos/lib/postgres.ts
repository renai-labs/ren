export * as PostgresContainer from "./postgres.js"

import { EgressHarness } from "@ren/server/testing"
import { Process } from "./process.js"
import { Owned } from "./owned.js"
import { Wait } from "./wait.js"

const image = "postgres:17.9"

export const createdId = (output: string) => {
  const id = output.trim()
  if (!/^[0-9a-f]{64}$/u.test(id)) throw new Error("Docker did not return a full container ID")
  return id
}

const docker = async (...args: ReadonlyArray<string>) => {
  const child = Bun.spawn(["docker", ...args], { timeout: 15_000, stdout: "pipe", stderr: "ignore" })
  const output = await new Response(child.stdout).text()
  if ((await child.exited) !== 0) throw new Error(`docker ${args[0]} failed`)
  return output
}

export const start = () =>
  Owned.start(async (owned) => {
    const name = `ren-chaos-postgres-${crypto.randomUUID().slice(0, 8)}`
    const url = `postgres://ren:ren@127.0.0.1:${EgressHarness.freePort()}/ren`
    const query = async (text: string): Promise<ReadonlyArray<unknown>> => {
      await using sql = new Bun.SQL(url, { max: 1, connectionTimeout: 2 })
      return await sql.unsafe<ReadonlyArray<unknown>>(text)
    }
    const answers = () =>
      Wait.until("Postgres to answer", 60_000, () =>
        query("select 1").then(
          () => true as const,
          () => undefined,
        ),
      )
    const id = createdId(
      await docker(
        "create",
        "--name",
        name,
        "--memory",
        "384m",
        "--publish",
        `127.0.0.1:${new URL(url).port}:5432`,
        "--env",
        "POSTGRES_USER=ren",
        "--env",
        "POSTGRES_PASSWORD=ren",
        image,
      ),
    )
    owned.defer(async () => {
      await docker("rm", "--force", "--volumes", id)
    })
    await docker("start", id)
    const pause: { thaw?: () => Promise<void> } = {}
    owned.defer(async () => {
      await pause.thaw?.()
    })
    await answers()
    return {
      url,
      id,
      stop: () => docker("kill", id),
      start: async () => {
        await docker("start", id)
        await answers()
      },
      freeze: async () => {
        if (pause.thaw) throw new Error("Postgres is already frozen")
        const freezing = docker("pause", id)
        const forget = Process.onInterrupt(() => pause.thaw?.())
        let thawing: Promise<void> | undefined
        pause.thaw = () =>
          (thawing ??= freezing.then(async () => {
            await docker("unpause", id)
            delete pause.thaw
            forget()
          }))
        await freezing
      },
      thaw: async () => {
        await pause.thaw?.()
      },
      startedAt: async () => JSON.stringify(await query("select pg_postmaster_start_time() as at")),
      // oxlint-disable-next-line ren/no-comments -- Ends every connection to one database except those with this application name, and gives how many it ended.
      cutAll: async (database: string, except: string) => {
        await using sql = new Bun.SQL(url, { max: 1, connectionTimeout: 2 })
        const rows = await sql<{ ended: boolean }[]>`
          select pg_terminate_backend(pid, 5000) as ended from pg_stat_activity
          where datname = ${database} and application_name <> ${except} and backend_type = 'client backend'`
        if (rows.some((row) => !row.ended)) throw new Error("A server connection survived the cut")
        return rows.length
      },
    }
  })

export type Instance = Awaited<ReturnType<typeof start>>
