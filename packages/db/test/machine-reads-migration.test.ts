import { expect, test } from "bun:test"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { CompareMachines } from "./lib/compare-machines.js"
import { Migration } from "./lib/migration.js"
import { ServerRequests } from "./lib/server-requests.js"

const all = (sql: SqlClient.SqlClient, statements: ReadonlyArray<string>) =>
  Effect.forEach(statements, (statement) => sql.unsafe(statement), { discard: true })

const statementsOf = (text: string) => text.split(";").filter((statement) => statement.trim().length > 0)

const seeded = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, run: Effect.Effect<void>) {
  yield* all(sql, statementsOf(ServerRequests.seed))
  yield* all(sql, statementsOf(ServerRequests.reset))
  yield* run
})

test("each request of a new server, of an older one after a revert, and of a new one again leaves equal rows", async () => {
  await Migration.before("machine_reads", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seeded(sql, run)
      const requests = [ServerRequests.newer, ServerRequests.older, ServerRequests.newer].flatMap((server) =>
        Object.entries<ServerRequests.Request>(server),
      )
      yield* Effect.forEach(
        requests,
        ([name, request], index) =>
          Effect.gen(function* () {
            // oxlint-disable-next-line ren/no-comments -- Each server starts with the rows that the one before it left; a request that removed a row that the next ones need puts it back first.
            if (name === "deleteChat" || name.startsWith("remove")) yield* all(sql, statementsOf(ServerRequests.reset))
            yield* sql.withTransaction(all(sql, request.statements))
            expect({ index, name, differences: yield* CompareMachines.run(sql) }).toEqual({
              index,
              name,
              differences: [],
            })
          }),
        { discard: true },
      )
    }),
  )
}, 20_000)

test("a new chat can bind a different hand after retention and keep it across a revert", async () => {
  await Migration.before("machine_reads", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seeded(sql, run)
      yield* sql`delete from agent_session where id = 'ses_b'`
      yield* sql`insert into brain (id, organization_id, space_id, scope) values ('brn_second', 'org_1', 'spc_2', 'space')`
      yield* sql`insert into machine_template (id, organization_id, name, provider, config, sessions_per_machine)
        values ('tpl_second', 'org_1', 'New', 'test', '{}', 1)`
      const create = sql`insert into agent_session (id, organization_id, space_id, created_by, root_id, brain_id, harness)
        values ('ses_b', 'org_1', 'spc_2', 'usr_1', 'ses_b', 'brn_second', 'opencode') on conflict do nothing`
      yield* create
      yield* sql.withTransaction(
        sql`select ren_lock_session_hands('{ses_b}')`.pipe(
          Effect.andThen(sql`insert into session_hand (id, session_id, template_id, target, reserved_until)
          values ('shd_second', 'ses_b', 'tpl_second', '{"machineTemplateId":"tpl_second"}', now())`),
        ),
      )
      yield* Effect.all([create, all(sql, ServerRequests.older.renewHands.statements)], { concurrency: 2 })
      expect(
        yield* sql`select space_id, environment_template_id, environment_id from session_environment where session_id = 'ses_b'`,
      ).toEqual([{ space_id: "spc_2", environment_template_id: "tpl_second", environment_id: null }])
      expect(yield* CompareMachines.run(sql)).toEqual([])
    }),
  )
}, 20_000)

test("the comparison names each row and column that differs, and no value", async () => {
  await Migration.before("machine_reads", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seeded(sql, run)
      yield* sql.withTransaction(
        all(sql, [
          "set local session_replication_role = 'replica'",
          "update brain set phase = 'failed', failure = 'secret' where id = 'brn_b'",
          `update environment set target = '{"environmentTemplateId":"tpl_2"}' where id = 'env_h'`,
          "delete from machine where id = 'mch_idle'",
          "delete from session_environment where session_id = 'ses_a'",
          "update session_environment set space_id = 'spc_2' where session_id = 'ses_b'",
          "update space set hand_placement = 'remote', hand_template_id = 'tpl_1' where id = 'spc_2'",
        ]),
      )
      expect(yield* CompareMachines.run(sql)).toEqual([
        { in_table: "machine", id: "mch_b", difference: "failure, phase" },
        { in_table: "machine", id: "mch_h", difference: "target" },
        { in_table: "machine", id: "mch_idle", difference: "only in the old table" },
        { in_table: "session_hand", id: "ses_a", difference: "only in the new table" },
        { in_table: "session_hand", id: "ses_b", difference: "space_id" },
        { in_table: "space", id: "spc_2", difference: "hand_template_id" },
      ])
    }),
  )
}, 20_000)
