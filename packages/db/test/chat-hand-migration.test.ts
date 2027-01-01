import { expect, test } from "bun:test"
import { Effect, Latch } from "effect"
import { SqlClient } from "effect/sql"
import { Migration } from "./lib/migration.js"

const seed = [
  "insert into organization (id, name, slug, created_at) values ('org_a', 'A', 'a', now())",
  `insert into "user" (id, name, email, email_verified, created_at, updated_at)
    values ('usr_a', 'Ada', 'ada@acme.com', true, now(), now())`,
  "insert into space (id, organization_id, name, slug) values ('spc_a', 'org_a', 'Team', 'team')",
  `insert into machine_template (id, organization_id, name, provider, config, sessions_per_machine)
    values ('tpl_a', 'org_a', 'Node', 'test', '{}', 8)`,
  "insert into brain (id, organization_id, space_id, scope) values ('brn_a', 'org_a', 'spc_a', 'space')",
  `insert into agent_session (id, root_id, organization_id, space_id, brain_id, created_by, harness)
    values ('ses_a', 'ses_a', 'org_a', 'spc_a', 'brn_a', 'usr_a', 'opencode')`,
]

// oxlint-disable-next-line ren/no-comments -- A deploy runs every migration that is new in one transaction, so the first one must take the locks of both.
test.each([["chat_hand"], [["device", "chat_hand"]]] as const)(
  "a brain that wakes keeps its write while %p runs, and the migration then goes on",
  async (range) => {
    await Migration.before(range, (run) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* Effect.forEach(seed, (statement) => sql.unsafe(statement))
        const reading = yield* Latch.make()
        const writing = yield* Latch.make()
        const wake = sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`select id from space where id = 'spc_a' for share`
            yield* reading.open
            yield* writing.await
            yield* sql`insert into session_hand (id, session_id, template_id, target) values ('shd_a', 'ses_a', 'tpl_a', '{}')`
          }),
        )
        const waits = reading.await.pipe(
          Effect.andThen(
            sql<{ waiting: string }>`select wait_event as waiting from pg_stat_activity
              where datname = current_database() and pid <> pg_backend_pid() and state = 'active'
                and (wait_event = 'PgSleep' or wait_event_type = 'Lock')`.pipe(
              Effect.repeat({ until: (rows) => rows.length > 0 }),
            ),
          ),
          Effect.ensuring(writing.open),
        )
        const result = yield* Effect.all([wake, reading.await.pipe(Effect.andThen(run)), waits], { concurrency: 3 })
        expect(result[2]).toEqual([{ waiting: "PgSleep" }])
        expect(yield* sql`select session_id, placement from session_hand`).toEqual([
          { session_id: "ses_a", placement: "remote" },
        ])
      }),
    )
  },
  20_000,
)
