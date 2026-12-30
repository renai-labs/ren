import { PgClient } from "@effect/sql-pg"
import { expect, test } from "bun:test"
import { getColumns, is } from "drizzle-orm"
import { getTableConfig, PgTable } from "drizzle-orm/pg-core"
import { Cause, Effect, Exit, Fiber, Latch, Redacted } from "effect"
import { SqlClient, Statement } from "effect/sql"
import { Database } from "../src/database.js"
import { Migration } from "./lib/migration.js"
import { ServerRequests } from "./lib/server-requests.js"
import { Testing } from "./lib/testing.js"

const tables = Object.values(Database.Schema).flatMap((value) => (is(value, PgTable) ? [value] : []))

const seed = [ServerRequests.seed, ServerRequests.reset].flatMap((text) => text.split(";"))

test("a save can finish while another writer holds up the machine migration", async () => {
  await Migration.before(["lock_machine_lifecycle", "machine_retirement"], (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const held = yield* Latch.make()
      const release = yield* Latch.make()
      const writer = sql.withTransaction(
        sql`lock table machine in row exclusive mode`.pipe(Effect.andThen(held.open), Effect.andThen(release.await)),
      )
      const save = held.await.pipe(
        Effect.andThen(
          sql<{ waiting: string }>`select wait_event as waiting from pg_stat_activity
      where datname=current_database() and pid <> pg_backend_pid() and state='active' and (wait_event_type='Lock' or wait_event='PgSleep')`.pipe(
            Effect.repeat({ until: (rows) => rows.length > 0 }),
          ),
        ),
        Effect.tap(() =>
          sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`lock table machine in row share mode nowait`
              yield* sql`select b.id from brain b join machine m on m.id = b.machine_id for share`
              yield* sql`select id from agent_session for update`
            }),
          ),
        ),
        Effect.ensuring(release.open),
      )
      const result = yield* Effect.all([writer, held.await.pipe(Effect.andThen(run)), save], { concurrency: 3 })
      expect(result[2]).toEqual([{ waiting: "PgSleep" }])
    }),
  )
}, 20_000)

test("a space or an organization with a brain and its hands can still be deleted", async () => {
  await Migration.before(["lock_machine_lifecycle", "machine_retirement"], (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* run
      const rows = [
        `insert into organization (id, name, slug, created_at) values ('org_1', 'A', 'a', now())`,
        `insert into "user" (id, name, email, created_at, updated_at) values ('usr_1', 'Ada', 'ada@example.com', now(), now()) on conflict do nothing`,
        `insert into machine_template (id, organization_id, name, provider, config, sessions_per_machine) values ('tpl_1', 'org_1', 'Node', 'e2b', '{}', 8)`,
        `insert into space (id, organization_id, slug, name, hand_placement) values ('spc_1', 'org_1', 'one', 'One', 'colocated')`,
        `insert into machine (id, kind, organization_id, space_id, template_id) values
          ('mch_b', 'brain', 'org_1', 'spc_1', null), ('mch_h', 'hand', 'org_1', 'spc_1', 'tpl_1')`,
        `insert into brain (id, organization_id, space_id, scope, machine_id) values ('brn_b', 'org_1', 'spc_1', 'space', 'mch_b')`,
        `insert into agent_session (id, organization_id, space_id, created_by, root_id, brain_id, harness)
          values ('ses_a', 'org_1', 'spc_1', 'usr_1', 'ses_a', 'brn_b', 'opencode')`,
        `insert into session_hand (id, session_id, template_id, machine_id) values ('shd_a', 'ses_a', 'tpl_1', 'mch_h')`,
      ]
      for (const remove of ["delete from space", "delete from organization"]) {
        yield* sql`delete from organization`
        yield* Effect.forEach(rows, (row) => sql.unsafe(row), { discard: true })
        yield* sql.unsafe(remove)
        expect(yield* sql`select id from machine`).toEqual([])
      }
      yield* sql`delete from organization`
      yield* Effect.forEach(rows, (row) => sql.unsafe(row), { discard: true })
      yield* sql`update brain set machine_id = null`
      yield* sql`delete from machine`
      expect(yield* sql`select id from machine`).toEqual([])
    }),
  )
}, 20_000)

// oxlint-disable-next-line ren/no-comments -- A migration that is written by hand can leave a table or a column that the code does not know, or drop one that it still uses.
test("the migrated database has the tables and columns of the schema, and no others", async () => {
  const found = await Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly name: string }>`select table_name || '.' || column_name as name
      from information_schema.columns where table_schema = 'public'`,
  ).pipe(Effect.provide(Testing.layer), Effect.runPromise)
  const expected = tables.flatMap((table) =>
    Object.values(getColumns(table)).map((column) => `${getTableConfig(table).name}.${column.name}`),
  )
  expect(found.map((row) => row.name).toSorted()).toEqual(expected.toSorted())
})

test("the drop checks the data again and leaves both copies intact if they disagree", async () => {
  await Migration.before("machine_only", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* Effect.forEach(seed, (statement) => sql.unsafe(statement))
      yield* Effect.forEach(
        [
          "update brain set generation = 7 where id = 'brn_b'",
          "update environment set binding = '{}' where id = 'env_h'",
          "update machine set old_id = null where id = 'mch_h'",
          "update machine set template_id = null where id = 'mch_h'",
          "update session_environment set space_id = 'spc_2' where session_id = 'ses_b'",
          "update session_hand set target = '{}' where session_id = 'ses_b'",
          "delete from environment where id = 'env_idle'",
          "delete from session_environment where session_id = 'ses_a'",
          "update space set environment_template_id = 'tpl_1' where id = 'spc_1'",
          "delete from session_hand where session_id = 'ses_a'",
          "update agent_session set organization_id = 'org_wrong' where id = 'ses_b'",
        ],
        Effect.fnUntraced(function* (change) {
          yield* sql.withTransaction(
            sql`set local session_replication_role = 'replica'`.pipe(Effect.andThen(sql.unsafe(change))),
          )
          expect((yield* Effect.exit(run))._tag).toBe("Failure")
          expect(yield* sql`select session_id from session_environment where session_id = 'ses_b'`).toEqual([
            { session_id: "ses_b" },
          ])
          yield* Effect.forEach(ServerRequests.reset.split(";"), (statement) => sql.unsafe(statement))
        }),
        { discard: true },
      )
      yield* sql`delete from agent_session where id = 'ses_b'`
      yield* sql`insert into environment (id, environment_template_id, space_id, target)
        select 'env_unscoped', environment_template_id, null, target from environment where id = 'env_h'`
      yield* sql`update session_environment set environment_id = 'env_unscoped' where session_id='ses_a'`
      yield* sql`insert into session_hand (id, session_id, state) values ('shd_prior', 'ses_a', 'leaving')`
      yield* run
      expect(yield* sql`select session_id, state, machine_id from session_hand order by state`).toEqual([
        { session_id: "ses_a", state: "current", machine_id: "mch_unscoped" },
        { session_id: "ses_a", state: "leaving", machine_id: null },
      ])
    }),
  )
}, 20_000)

test("the drop waits while a server that still uses the old tables is connected", async () => {
  await Migration.before("machine_only", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* Effect.forEach(seed, (statement) => sql.unsafe(statement))
      const database = (yield* sql<{ readonly name: string }>`select current_database() as name`).at(0)?.name
      const url = new URL(yield* Testing.url)
      url.pathname = `/${database}`
      const connected = yield* Latch.make()
      const older = Effect.gen(function* () {
        const client = yield* SqlClient.SqlClient
        yield* client`select 1`
        yield* connected.open
        yield* sql`select 1 from pg_stat_activity
          where datname = current_database() and pid <> pg_backend_pid() and wait_event = 'PgSleep'`.pipe(
          Effect.repeat({ until: (rows) => rows.length > 0 }),
          Effect.timeout("5 seconds"),
        )
        return yield* client`select session_id from session_environment where session_id = 'ses_a'`
      }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url.href) })))
      const result = yield* Effect.all([older, connected.await.pipe(Effect.andThen(run))], { concurrency: 2 })
      expect(result[0]).toEqual([{ session_id: "ses_a" }])
      expect(yield* sql`select to_regclass('session_environment') as old`).toEqual([{ old: null }])
    }),
  )
}, 20_000)

test("a deploy that makes the new reads and drops the old tables refuses at once beside an older server", async () => {
  await Migration.before(["machine_reads", "machine_only"], (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const database = (yield* sql<{ readonly name: string }>`select current_database() as name`).at(0)?.name
      const url = new URL(yield* Testing.url)
      url.pathname = `/${database}`
      const refused = yield* Effect.gen(function* () {
        const client = yield* SqlClient.SqlClient
        yield* client`select 1`
        const exit = yield* run.pipe(Effect.exit, Effect.timeout("5 seconds"))
        yield* client`select environment_template_id from space`
        yield* client`select id from environment`
        return exit
      }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url.href) })))
      expect(Exit.isFailure(refused) && Cause.pretty(refused.cause)).toContain("in the same deploy")
      yield* run
      expect(yield* sql`select to_regclass('environment') as old`).toEqual([{ old: null }])
    }),
  )
}, 20_000)

test("the drop gives back the chat table when a save already holds the brain", async () => {
  await Migration.before("machine_only", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* Effect.forEach(seed, (statement) => sql.unsafe(statement))
      const saving = yield* Latch.make()
      const writing = yield* Latch.make()
      const save = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`select b.id from brain b join machine m on m.id = b.machine_id
          where b.id = 'brn_b' and m.generation = 1 for share`
          yield* saving.open
          yield* writing.await
          yield* sql`lock table agent_session in row share mode nowait`
          yield* sql`select id from agent_session where id = 'ses_a' for update`
          yield* sql`update agent_session set sync_seq = 1 where id = 'ses_a'`
        }),
      )
      const observer = saving.await.pipe(
        Effect.andThen(
          sql<{ waiting: string }>`select wait_event as waiting from pg_stat_activity where datname = current_database()
          and pid <> pg_backend_pid() and state = 'active' and (wait_event = 'PgSleep' or wait_event_type = 'Lock')`.pipe(
            Effect.repeat({ until: (rows) => rows.length > 0 }),
          ),
        ),
        Effect.ensuring(writing.open),
      )
      const result = yield* Effect.all([save, saving.await.pipe(Effect.andThen(run)), observer], { concurrency: 3 })
      expect(result[2]).toEqual([{ waiting: "PgSleep" }])
      expect(yield* sql`select sync_seq from agent_session where id = 'ses_a'`).toEqual([{ sync_seq: 1n }])
    }),
  )
}, 20_000)

test("a save and all three lock calls queued behind the drop finish after it commits", async () => {
  await Migration.before("machine_only", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* Effect.forEach(seed, (statement) => sql.unsafe(statement))
      const locked = yield* Latch.make()
      const resume = yield* Latch.make()
      const drop = run.pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          statement.compile()[0].includes("DROP TRIGGER ren_new_chat")
            ? locked.open.pipe(Effect.andThen(resume.await), Effect.as(statement))
            : Effect.succeed(statement),
        ),
      )
      const calls = [
        sql`select ren_lock_machine('mch_h')`,
        sql`select ren_lock_session_hands('{ses_a}')`,
        sql`select ren_lock_session_hands('{ses_b,ses_c}')`,
        sql.withTransaction(
          Effect.forEach(ServerRequests.newer.saveChat.statements, (statement) => sql.unsafe(statement)),
        ),
      ]
      const waiting = sql<{ total: number }>`select count(distinct pid)::int as total from pg_locks
        where not granted and database = (select oid from pg_database where datname=current_database()) and locktype='relation'`.pipe(
        Effect.repeat({ until: (rows) => rows.at(0)?.total === calls.length }),
        Effect.ensuring(resume.open),
      )
      yield* Effect.all(
        [
          drop,
          locked.await.pipe(Effect.andThen(Effect.all(calls, { concurrency: "unbounded", discard: true }))),
          locked.await.pipe(Effect.andThen(waiting)),
        ],
        { concurrency: "unbounded" },
      )
      expect(yield* sql`select sync_seq from agent_session where id = 'ses_a'`).toEqual([{ sync_seq: 1n }])
    }),
  )
}, 20_000)

test("the previous server retries a batch when a chat with no hand is locked", async () => {
  await Migration.before("machine_only", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* Effect.forEach(seed, (statement) => sql.unsafe(statement))
      yield* run
      const held = yield* Latch.make()
      const release = yield* Latch.make()
      const bind = yield* sql
        .withTransaction(
          sql`select id from agent_session where id='ses_c' for no key update`.pipe(
            Effect.andThen(held.open),
            Effect.andThen(release.await),
          ),
        )
        .pipe(Effect.forkChild)
      yield* held.await
      const batch = sql`select ren_lock_session_hands('{ses_a,ses_c}'::text[], true)`
      const failure = yield* batch.pipe(Effect.flip, Effect.ensuring(release.open))
      yield* Fiber.join(bind)
      expect(failure.reason._tag).toBe("LockTimeoutError")
      yield* batch
    }),
  )
}, 20_000)

test("the previous server can still lock and write a machine and a chat's hand after the copies go", async () => {
  await Migration.before("machine_only", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const previous = ServerRequests.newer
      const write = (statements: ReadonlyArray<string>) =>
        sql.withTransaction(Effect.forEach(statements, (statement) => sql.unsafe(statement), { discard: true }))
      yield* write(seed)
      yield* write([...previous.updateHand.statements, ...previous.renewHands.statements])
      yield* run
      yield* write(previous.startChat.statements)
      const locked = yield* Latch.make()
      const finish = yield* Latch.make()
      const stopping = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`select ren_lock_machine('mch_b')`
          yield* locked.open
          yield* finish.await
          yield* sql`update machine set generation = generation + 1, phase = 'stopped' where id = 'mch_b'`
          yield* sql`update brain set hand = null where id = 'brn_b'`
        }),
      )
      const saving = locked.await.pipe(
        Effect.andThen(
          sql.withTransaction(sql`select b.id from brain b join machine m on m.id = b.machine_id
        where b.id = 'brn_b' and m.generation = 1 for share`),
        ),
      )
      const blocked = sql<{ waiting: boolean }>`select exists (select 1 from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock') as waiting`.pipe(
        Effect.repeat({ until: (rows) => Boolean(rows.at(0)?.waiting) }),
        Effect.andThen(finish.open),
      )
      const result = yield* Effect.all([stopping, saving, blocked], { concurrency: 3 }).pipe(
        Effect.timeout("5 seconds"),
      )
      expect(result[1]).toEqual([])
      expect(
        yield* sql`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in
        ('ren_template_key', 'ren_new_chat', 'ren_brain_to_machine', 'ren_environment_to_machine', 'ren_session_environment_to_hand',
         'ren_space_hand_template', 'ren_machine_to_old', 'ren_hand_to_session_environment')`,
      ).toEqual([])
      expect(
        yield* sql`select tgname from pg_trigger where not tgisinternal and tgname like 'ren\\_%'
        and tgrelid in ('brain'::regclass, 'space'::regclass, 'machine'::regclass, 'session_hand'::regclass, 'agent_session'::regclass)`,
      ).toEqual([])
      expect(
        yield* sql`select b.machine_id, h.machine_id as hand, m.old_id, m.retries from agent_session s
        join brain b on b.id = s.brain_id join session_hand h on h.session_id = s.id
        join machine m on m.id = h.machine_id where s.id = 'ses_a'`,
      ).toEqual([{ machine_id: "mch_b", hand: "mch_h", old_id: "env_h", retries: 1 }])
      yield* sql`insert into machine (id, kind, organization_id, space_id, template_id, target)
        select 'mch_new', kind, organization_id, space_id, template_id, target from machine where id = 'mch_h'`
      yield* sql`update session_hand set machine_id = 'mch_new' where session_id = 'ses_a'`
      const reverted = write([
        "select ren_lock_machine('mch_new')",
        "update machine set retries = retries + 1 where id = 'mch_new'",
        ...previous.renewHands.statements,
      ])
      yield* Effect.all([reverted, sql`update machine set retries = retries + 1 where id = 'mch_new'`], {
        concurrency: 2,
      })
      yield* reverted
      expect(
        yield* sql`select m.old_id, m.retries, h.reserved_until > now() as held from machine m
        join session_hand h on m.id = h.machine_id where h.session_id = 'ses_a'`,
      ).toEqual([{ old_id: null, retries: 3, held: true }])
    }),
  )
}, 20_000)

test("the notes migration never waits with the brains locked while a chat is created", async () => {
  await Migration.before("session_note", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`insert into "user" (id, name, email, created_at, updated_at) values ('usr_1', 'A', 'a@example.com', now(), now())`
      yield* sql`insert into organization (id, name, slug, created_at) values ('org_1', 'A', 'a', now())`
      yield* sql`insert into space (id, organization_id, slug, name) values ('spc_1', 'org_1', 'a', 'A')`
      yield* sql`insert into brain (id, organization_id, space_id, scope) values ('brn_1', 'org_1', 'spc_1', 'space')`
      const creating = yield* Latch.make()
      const migrating = yield* Latch.make()
      // oxlint-disable-next-line ren/no-comments -- The insert takes its own table first and the brain after it, for the foreign key.
      const create = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`lock table agent_session in row exclusive mode`
          yield* creating.open
          yield* migrating.await
          yield* sql`lock table brain in row share mode nowait`
          yield* sql`insert into agent_session (id, organization_id, space_id, created_by, root_id, brain_id, harness)
            values ('ses_1', 'org_1', 'spc_1', 'usr_1', 'ses_1', 'brn_1', 'opencode')`
        }),
      )
      const waiting = creating.await.pipe(
        Effect.andThen(
          sql<{ waiting: string }>`select wait_event as waiting from pg_stat_activity where datname = current_database()
          and pid <> pg_backend_pid() and state = 'active' and (wait_event = 'PgSleep' or wait_event_type = 'Lock')`.pipe(
            Effect.repeat({ until: (rows) => rows.length > 0 }),
          ),
        ),
        Effect.ensuring(migrating.open),
      )
      const result = yield* Effect.all([create, creating.await.pipe(Effect.andThen(run)), waiting], { concurrency: 3 })
      expect(result[2]).toEqual([{ waiting: "PgSleep" }])
      expect(yield* sql`select id from agent_session`).toEqual([{ id: "ses_1" }])
      expect(yield* sql`select features from brain`).toEqual([{ features: [] }])
    }),
  )
}, 20_000)

test("a chat keeps its template, and after a revert each other chat gets the one that the older server gives it", async () => {
  await Migration.before("chat_hand", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const statements = [
        `insert into organization (id, name, slug, created_at) values ('org_1', 'One', 'one', now())`,
        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
          values ('usr_1', 'Ada', 'ada@acme.com', true, now(), now())`,
        `insert into space (id, organization_id, slug, name) values ('spc_1', 'org_1', 'one', 'One')`,
        `insert into machine_template (id, organization_id, name, provider, config, sessions_per_machine) values
          ('tpl_1', 'org_1', 'Node', 'test', '{}', 8), ('tpl_2', 'org_1', 'Python', 'test', '{}', 8)`,
        `insert into brain (id, organization_id, space_id, scope) values ('brn_1', 'org_1', 'spc_1', 'space')`,
        `insert into agent_session (id, root_id, organization_id, space_id, brain_id, created_by, harness) values
          ('ses_a', 'ses_a', 'org_1', 'spc_1', 'brn_1', 'usr_1', 'opencode'),
          ('ses_b', 'ses_b', 'org_1', 'spc_1', 'brn_1', 'usr_1', 'opencode')`,
        `insert into session_hand (id, session_id, template_id, target)
          values ('shd_a', 'ses_a', 'tpl_1', '{"machineTemplateId":"tpl_1"}')`,
      ]
      yield* Effect.forEach(statements, (statement) => sql.unsafe(statement))
      yield* run
      yield* sql`insert into session_hand (id, session_id, placement) values ('shd_b', 'ses_b', 'colocated')`
      const hands = sql`select placement, template_id from session_hand order by session_id`
      expect(yield* hands).toEqual([
        { placement: "remote", template_id: "tpl_1" },
        { placement: "colocated", template_id: null },
      ])
      yield* sql`update session_hand set target = '{"machineTemplateId":"tpl_2"}' where session_id = 'ses_b'`
      expect(yield* hands).toEqual([
        { placement: "remote", template_id: "tpl_1" },
        { placement: "remote", template_id: "tpl_2" },
      ])
    }),
  )
}, 20_000)

test.each(["agent_session", "machine"])(
  "the notes migration takes %s for the migrations after it, or waits with nothing locked",
  async (table) => {
    await Migration.before("session_note", (run) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const reading = yield* Latch.make()
        const migrating = yield* Latch.make()
        const read = sql.withTransaction(
          sql`lock table ${sql(table)} in access share mode`.pipe(
            Effect.andThen(reading.open),
            Effect.andThen(migrating.await),
          ),
        )
        const waiting = reading.await.pipe(
          Effect.andThen(
            sql<{
              waiting: string
            }>`select wait_event as waiting from pg_stat_activity where datname = current_database()
            and pid <> pg_backend_pid() and state = 'active' and (wait_event = 'PgSleep' or wait_event_type = 'Lock')`.pipe(
              Effect.repeat({ until: (rows) => rows.length > 0 }),
            ),
          ),
          Effect.ensuring(migrating.open),
        )
        const result = yield* Effect.all([read, reading.await.pipe(Effect.andThen(run)), waiting], { concurrency: 3 })
        expect(result[2]).toEqual([{ waiting: "PgSleep" }])
      }),
    )
  },
  20_000,
)

// oxlint-disable-next-line ren/no-comments -- SQL in a string is not checked by a type, so a name that no longer exists fails only when it runs.
test("no SQL in the code names an old table or column of brains, hands and chats' hands", async () => {
  const root = new URL("../../..", import.meta.url).pathname
  const old =
    /\b(?:from|join|into|update|table)\s+"?environment\b|\b(?:environment_template_id|session_environment|sessions_per_environment|ren_(?:lock_machine|lock_session_hands|template_key|brain_to_machine|environment_to_machine|session_environment_to_hand|space_hand_template|machine_to_old|hand_to_session_environment))\b|\b(?:from|join|into|update|table)\s+"?environment_template\b|\bbrain"?\."?(?:provider|binding|url|image|image_template|bundles|egress|network_hosts|phase|generation|run_epoch|keep_alive_until|last_active_at|last_progress_at|unanswered_since|failures|failure|retry_at|retries|lost_at)\b/iu
  const files = [...new Bun.Glob("packages/*/{src,script,test,chaos,machine}/**/*.{ts,tsx}").scanSync(root)].filter(
    (file) => !file.startsWith("packages/db/test/") && !file.includes("node_modules"),
  )
  const naming = await Effect.runPromise(
    Effect.filter(
      files,
      (file) =>
        Effect.promise(async () => {
          const source = await Bun.file(`${root}/${file}`).text()
          return [...source.matchAll(/(?:sql|direct|unsafe\()\s*`([^`]*)`/gu)].some((match) => old.test(match[1] ?? ""))
        }),
      { concurrency: 8 },
    ),
  )
  expect(files).toContain("packages/core/src/hands.ts")
  expect(naming).toEqual([])
})

test("deleting an organization records each brain that its platform can still hold, and none of a machine that Ren made", async () => {
  const recorded = await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`insert into organization (id, name, slug, created_at) values ('org_gone', 'Gone', 'gone', now())`
      yield* sql`insert into machine (id, kind, organization_id, generation, provider, binding, image) values
        ('mch_object', 'brain', 'org_gone', 3, 'cloudflare', null, null),
        ('mch_default', 'brain', 'org_gone', 1, null, null, null),
        ('mch_running', 'brain', 'org_gone', 1, 'e2b', '{}', 'image-1'),
        ('mch_stopped', 'brain', 'org_gone', 2, null, null, 'image-1'),
        ('mch_hand', 'hand', 'org_gone', 1, 'docker', '{}', null)`
      yield* sql`delete from organization where id = 'org_gone'`
      return yield* sql`select brain_id, organization_id, provider, next_generation from brain_erase order by brain_id`
    }).pipe(Effect.provide(Testing.layer)),
  )
  expect(recorded).toEqual([
    { brain_id: "brn_default", organization_id: "org_gone", provider: null, next_generation: 2 },
    { brain_id: "brn_object", organization_id: "org_gone", provider: "cloudflare", next_generation: 4 },
  ])
})
