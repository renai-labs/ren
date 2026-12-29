export * as LaneDatabase from "./lane-database.js"

import path from "node:path"
import { Process } from "./process.js"
import { Wait } from "./wait.js"

export const create = async (owned: AsyncDisposableStack, adminUrl = "postgres://ren:ren@127.0.0.1:54320/ren") => {
  const name = `ren_e2e_${crypto.randomUUID().replaceAll("-", "")}`
  const database = new URL(adminUrl)
  if (!["127.0.0.1", "localhost"].includes(database.hostname)) throw new Error("A test needs a local database")
  const admin = new Bun.SQL(adminUrl, { connectionTimeout: 5 })
  owned.defer(() => Wait.deadline("close the test database connection", 5_000, admin.close({ timeout: 1 })))
  await admin.unsafe(`CREATE DATABASE "${name}"`)
  owned.defer(async () => {
    await Wait.deadline(
      "drop the test database",
      10_000,
      admin.unsafe<unknown[]>(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`),
    )
  })
  database.pathname = `/${name}`
  const migrate = Bun.spawn(["bun", "run", "db", "migrate"], {
    cwd: path.resolve(import.meta.dir, "../../../db"),
    env: { PATH: process.env.PATH, DATABASE_URL: database.href },
    stdout: "ignore",
    stderr: "inherit",
  })
  owned.defer(async () => {
    if (migrate.exitCode === null && !migrate.signalCode) Process.killTree(migrate.pid)
    await migrate.exited
  })
  if ((await Wait.deadline("database migration", 60_000, migrate.exited)) !== 0)
    throw new Error("migrating the test database failed")
  return { name, database }
}
