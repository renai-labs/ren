export * as Migration from "./migration.js"

import { PgClient } from "@effect/sql-pg"
import { migrate } from "drizzle-orm/effect-postgres/migrator"
import { Config, Effect, Redacted } from "effect"
import { SqlClient } from "effect/sql"
import { cp, mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Database } from "../../src/database.js"

const migrations = new URL("../../migration", import.meta.url).pathname

const databaseUrl = Config.String("DATABASE_URL").pipe(Config.withDefault("postgres://ren:ren@localhost:54320/ren"))

const copyOf = Effect.fnUntraced(function* (folders: ReadonlyArray<string>) {
  const copy = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "ren-migration-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
  )
  yield* Effect.promise(() =>
    Promise.all(folders.map((folder) => cp(join(migrations, folder), join(copy, folder), { recursive: true }))),
  )
  return copy
})

// oxlint-disable-next-line ren/no-comments -- Runs `body` on an own database with every migration before `name`. `body` gets the effect that runs `name` too.
export const before = <A, E>(
  name: string,
  body: (run: Effect.Effect<void>) => Effect.Effect<A, E, SqlClient.SqlClient | Database.Service>,
) =>
  Effect.gen(function* () {
    const base = new URL(yield* databaseUrl)
    const folders = (yield* Effect.promise(() => readdir(migrations))).toSorted()
    const at = folders.findIndex((folder) => folder.endsWith(`_${name}`))
    const earlier = yield* copyOf(folders.slice(0, at))
    const upTo = yield* copyOf(folders.slice(0, at + 1))
    const admin = yield* SqlClient.SqlClient
    const database = `ren_test_migration_${crypto.randomUUID().replaceAll("-", "")}`
    yield* Effect.acquireRelease(admin.unsafe(`CREATE DATABASE "${database}" TEMPLATE template0`), () =>
      admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`).pipe(Effect.orDie),
    )
    const target = new URL(base)
    target.pathname = `/${database}`
    return yield* Effect.gen(function* () {
      const drizzle = yield* Database.Service
      yield* migrate(drizzle.db, { migrationsFolder: earlier })
      return yield* body(migrate(drizzle.db, { migrationsFolder: upTo }).pipe(Effect.orDie, Effect.asVoid))
    }).pipe(Effect.provide(Database.layer), Effect.provide(PgClient.layer({ url: Redacted.make(target.href) })))
  }).pipe(
    Effect.scoped,
    Effect.provide(PgClient.layerConfig({ url: Config.map(databaseUrl, (url) => Redacted.make(url)) })),
    Effect.runPromise,
  )
