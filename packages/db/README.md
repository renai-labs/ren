# @ren/db

Postgres access: Drizzle tables, migrations, connection layers and isolated test databases.

## What belongs here

- `src/**/*.sql.ts`: Drizzle tables.
- `src/postgres.ts`: `PgClient` layer configured from `DATABASE_URL`.
- `src/database.ts`: `Database.Service`, the Effect-native Drizzle instance with relations, and `Database.Schema`, the tables.
- `src/auth.sql.ts`: Better Auth tables, generated from `@ren/server`'s auth config (`bun run generate` in `packages/server`).
- `src/auth-database.ts`: `AuthDatabase.Service`, a Promise-based Drizzle instance (`bun-sql`) used only by Better Auth.
- `test/lib/testing.ts` (`@ren/db/testing`): `Testing.layer`, which creates an isolated database, applies migrations, and drops it afterwards.
- `migration/`: generated SQL migrations.
- `script/check-machine-owners.sql`: read-only check before migrating to `machine`. Only `orphaned_assignments` may be nonzero. These rows have no chat and stay out of the copy. A new chat with the same ID starts without that assignment.
  Investigate `assignments_before_chat` before migrating. An earlier timestamp can mean a chat ID was reused, or the transaction assigning the hand started before the one creating the chat. The migration stops in either case and leaves both rows intact.
- `script/compare-machines.sql`: lists each row that differs between the old tables of brains and hands and the new ones. It only reads; its first lines say how and when to run it.
  Run it before `machine_only`, after every server has moved to `machine` and `session_hand`. The migration waits up to a minute while a server from before that move is still connected, and then stops. It knows such a server by the name of its connections in `pg_stat_activity`, so do not set `application_name` in `DATABASE_URL`. It checks both copies under lock and stops on disagreement. It drops the old tables, including assignments with no surviving chat. Restoring a server that still uses those tables requires restoring the data too.

## What does not

- Business rules (`@ren/core`).
- HTTP concerns (`@ren/server`).

## Dependencies

`@ren/schema`, `@effect/sql-pg`, `drizzle-orm`, `effect`.

## Commands

```sh
bun run test   # needs `docker compose up -d`
bun typecheck
bun run db generate   # drizzle-kit
bun run db migrate    # apply migrations to DATABASE_URL
```
