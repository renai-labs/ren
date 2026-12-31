import { expect, test } from "bun:test"
import { Effect, Latch, Ref } from "effect"
import { SqlClient } from "effect/sql"
import { MachineCopy } from "./lib/machine-copy.js"
import { Migration } from "./lib/migration.js"

const expand = ["machine", "brain_ownership"] as const

const phases = [
  "creating",
  "booting",
  "resuming",
  "updating",
  "waking",
  "replacing",
  "ready",
  "failed",
  "capacity",
  "stopped",
]

const target = (template: string) =>
  JSON.stringify({ environmentTemplateId: template, image: "image-1", config: { cpuCount: 4 }, system: null })

const chat = (sql: SqlClient.SqlClient, id: string, space: string, brain: string) =>
  sql`insert into agent_session (id, organization_id, space_id, created_by, root_id, brain_id, harness)
      select ${id}, organization_id, id, 'usr_1', ${id}, ${brain}, 'opencode' from space where id = ${space}`

const seed = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  yield* sql`insert into organization (id, name, slug, created_at) values ('org_1', 'A', 'a', now()), ('org_2', 'B', 'b', now())`
  yield* sql`insert into "user" (id, name, email, created_at, updated_at) values ('usr_1', 'Ada', 'ada@example.com', now(), now())`
  yield* sql`insert into environment_template (id, organization_id, name, provider, config, sessions_per_environment, networking, archived_at) values
    ('tpl_1', 'org_1', 'Node', 'e2b', '{"cpuCount":4}', 8, '{"type":"unrestricted"}', null),
    ('tpl_archived', 'org_1', 'Old', 'docker', '{}', 1, '{"type":"unrestricted"}', now()),
    ('tpl_2', 'org_2', 'Go', 'e2b', '{}', 100, '{"type":"unrestricted"}', null)`
  yield* sql`insert into space (id, organization_id, slug, name, hand_placement, environment_template_id, brain_template_id) values
    ('spc_own', 'org_1', 'own', 'Own', 'colocated', null, 'tpl_1'),
    ('spc_remote', 'org_1', 'remote', 'Remote', 'remote', 'tpl_1', null),
    ('spc_archived', 'org_1', 'archived', 'Archived', 'remote', 'tpl_archived', null),
    ('spc_none', 'org_1', 'none', 'None', 'none', null, null),
    ('spc_other', 'org_2', 'other', 'Other', 'remote', 'tpl_2', null)`
  yield* sql`insert into brain (id, organization_id, space_id, scope) values
    ('brn_null', 'org_1', 'spc_own', 'space'), ('brn_remote', 'org_1', 'spc_remote', 'space'), ('brn_other', 'org_2', 'spc_other', 'space')`
  yield* sql`insert into environment (id, environment_template_id, space_id, target) values
    ('env_idle', 'tpl_1', 'spc_remote', ${target("tpl_1")}),
    ('env_shared', 'tpl_1', 'spc_remote', ${target("tpl_1")}),
    ('env_nospace', 'tpl_archived', null, ${target("tpl_archived")}),
    ('env_otherhand', 'tpl_2', 'spc_other', ${target("tpl_2")})`
  yield* Effect.forEach(phases, (phase, index) =>
    Effect.gen(function* () {
      // oxlint-disable-next-line ren/no-comments -- Every second brain names a template that no longer exists.
      const image = {
        environmentTemplateId: index % 2 === 0 ? "tpl_1" : "tpl_deleted",
        config: { cpuCount: index },
        system: null,
      }
      const values = {
        phase,
        binding: JSON.stringify({ sandboxId: `sandbox-${index}` }),
        url: `https://machine-${index}.example.com`,
        image: `image-${index}`,
        image_template: JSON.stringify(image),
        egress: index % 2 === 0,
        network_hosts: JSON.stringify(["a.example.com"]),
        generation: index + 1,
        run_epoch: index * 2,
        failures: index % 3,
        failure: phase === "failed" ? "It did not answer" : null,
        retries: index,
        ...Object.fromEntries(
          ["keep_alive_until", "last_active_at", "last_progress_at", "unanswered_since", "retry_at", "created_at"].map(
            (column, day) => [column, new Date(Date.UTC(2026, index, day + 1, 1, 2, 3, 456))],
          ),
        ),
      }
      yield* sql`insert into brain ${sql.insert({
        ...values,
        id: `brn_${phase}`,
        organization_id: "org_1",
        space_id: "spc_own",
        scope: "session",
        provider: "e2b",
        bundles: JSON.stringify({ dependencies: "d", brain: "b", executor: "e" }),
        lost_at: new Date(Date.UTC(2025, index, 1)),
      })}`
      yield* sql`insert into environment ${sql.insert({
        ...values,
        id: `env_hand_${phase}`,
        environment_template_id: "tpl_1",
        space_id: "spc_remote",
        target: target("tpl_1"),
        bundles: JSON.stringify({ dependencies: "d", executor: "e" }),
      })}`
      yield* chat(sql, `ses_${phase}`, "spc_remote", "brn_remote")
      yield* sql`insert into session_environment (session_id, space_id, environment_template_id, environment_id, target, reserved_until)
        values (${`ses_${phase}`}, 'spc_remote', 'tpl_1', ${`env_hand_${phase}`}, ${target("tpl_1")}, now())`
    }),
  )
  yield* Effect.forEach(["ses_shared_1", "ses_shared_2", "ses_unassigned", "ses_nohand"], (id) =>
    chat(sql, id, "spc_remote", "brn_remote"),
  )
  yield* chat(sql, "ses_other", "spc_other", "brn_other")
  yield* sql`insert into session_environment (session_id, space_id, environment_template_id, environment_id, target, reserved_until) values
    ('ses_shared_1', 'spc_remote', 'tpl_1', 'env_shared', ${target("tpl_1")}, now() + interval '3 days'),
    ('ses_shared_2', 'spc_remote', 'tpl_1', 'env_shared', ${target("tpl_1")}, null),
    ('ses_unassigned', 'spc_remote', 'tpl_1', null, ${target("tpl_1")}, null),
    ('ses_other', 'spc_other', 'tpl_2', 'env_otherhand', ${target("tpl_2")}, now()),
    ('ses_gone', 'spc_remote', 'tpl_1', null, ${target("tpl_1")}, null)`
})

// oxlint-disable-next-line ren/no-comments -- What the servers do at the same time, with the locks in the order that they take them: a brain that is replaced, its pull, its chats that get its hand, a chat that gets a hand, chats that keep theirs, and the cleanup of hands.
const requests = (sql: SqlClient.SqlClient, count: number): ReadonlyArray<Effect.Effect<unknown, unknown>> => [
  sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`select lost_at from brain where id = 'brn_remote' for update`
      yield* sql`update brain set phase = 'replacing', lost_at = now(), failures = failures + 1 where id = 'brn_remote'`
      yield* sql`update agent_session set continue_message_id = 'msg_1' where brain_id = 'brn_remote' and parent_id is null`
    }),
  ),
  sql`update brain set phase = 'ready', last_progress_at = now(), last_pulled_at = now(), retries = retries + 1 where id = 'brn_remote'`,
  sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`select id from brain where id = 'brn_remote' for update`
      yield* sql`select id from space where id = 'spc_remote' for share`
      yield* sql`select id from environment_template where id = 'tpl_1' for share`
      yield* sql`update brain set compute_revision = compute_revision + 1 where id = 'brn_remote'`
      yield* sql`insert into session_environment (session_id, space_id, environment_template_id, target)
        values ('ses_nohand', 'spc_remote', 'tpl_1', ${target("tpl_1")}) on conflict do nothing`
    }),
  ),
  sql.withTransaction(
    Effect.gen(function* () {
      const id = `env_made_${count}`
      yield* sql`select session_id from session_environment where session_id = 'ses_unassigned' for update`
      yield* sql`select id from environment_template where id = 'tpl_1' for update`
      yield* sql`insert into environment (id, environment_template_id, space_id, target) values (${id}, 'tpl_1', 'spc_remote', ${target("tpl_1")})`
      yield* sql`update session_environment set environment_id = ${id}, reserved_until = now() + interval '3 days' where session_id = 'ses_unassigned'`
    }),
  ),
  sql`update session_environment set reserved_until = now() + interval '3 days' where session_id = 'ses_unassigned'`,
  sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`select id from environment_template where id = 'tpl_1' for update`
      yield* sql`delete from environment where id like 'env_made_%' and not exists
        (select 1 from session_environment where environment_id = environment.id)`
    }),
  ),
  sql`update environment set phase = 'ready', run_epoch = run_epoch + 1 where id = 'env_shared'`,
  sql`update space set environment_template_id = 'tpl_1', compute_revision = compute_revision + 1 where id = 'spc_remote'`,
]

// oxlint-disable-next-line ren/no-comments -- The columns that `requests` count up: a lost write is a number that is too low.
const counted = (sql: SqlClient.SqlClient) =>
  sql`select b.failures, b.retries, b.compute_revision, e.run_epoch, s.compute_revision as space_revision
    from brain b, environment e, space s where b.id = 'brn_remote' and e.id = 'env_shared' and s.id = 'spc_remote'`

const same = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  const found = yield* MachineCopy.read(sql)
  expect(found.actual).toEqual(found.expected)
  return found.actual
})

test("every state of a brain, a hand and a chat's hand has the same row in the new tables", async () => {
  await Migration.before("machine", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      yield* run
      const copied = yield* same(sql)
      expect(copied.machines).toHaveLength(phases.length * 2 + 7)
      expect(copied.hands).toHaveLength(phases.length + 4)
    }),
  )
})

test("a chat and its brain must agree on both owners, including writes by the previous server", async () => {
  await Migration.before(expand, (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      const reading = yield* Latch.make()
      const migrated = yield* Latch.make()
      const reader = sql.withTransaction(
        sql`select id from agent_session where id = 'ses_ready'`.pipe(
          Effect.andThen(reading.open),
          Effect.andThen(migrated.await),
        ),
      )
      yield* Effect.all([reader, reading.await.pipe(Effect.andThen(run), Effect.andThen(migrated.open))], {
        concurrency: 2,
      }).pipe(Effect.timeout("8 seconds"))
      const results = yield* Effect.all(
        [
          chat(sql, "ses_elsewhere", "spc_own", "brn_remote").pipe(Effect.result),
          chat(sql, "ses_foreign", "spc_other", "brn_remote").pipe(Effect.result),
          chat(sql, "ses_here", "spc_remote", "brn_remote").pipe(Effect.result),
        ],
        { concurrency: 3 },
      )
      expect(results.map((result) => result._tag)).toEqual(["Failure", "Failure", "Success"])
      const otherOrganization =
        yield* sql`update agent_session set organization_id = 'org_2' where id = 'ses_ready'`.pipe(Effect.result)
      const reassigned = yield* sql`update brain set space_id = 'spc_none' where id = 'brn_remote'`.pipe(Effect.result)
      expect([otherOrganization._tag, reassigned._tag]).toEqual(["Failure", "Failure"])
      yield* sql`delete from brain where id = 'brn_remote'`
      expect(yield* sql`select id from agent_session where brain_id = 'brn_remote'`).toEqual([])
      expect(yield* sql`select id from agent_session where id = 'ses_other'`).toEqual([{ id: "ses_other" }])
    }),
  )
}, 20_000)

test("inconsistent chat ownership stops the migration before the copy and can be corrected and retried", async () => {
  await Migration.before(expand, (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      yield* chat(sql, "ses_elsewhere", "spc_other", "brn_remote")
      expect((yield* Effect.exit(run))._tag).toBe("Failure")
      expect(yield* sql`select to_regclass('machine') is null as rolled_back`).toEqual([{ rolled_back: true }])
      yield* sql`update agent_session set brain_id = 'brn_other' where id = 'ses_elsewhere'`
      yield* run
      yield* same(sql)
    }),
  )
}, 20_000)

const preflight = (await Bun.file(new URL("../script/check-machine-owners.sql", import.meta.url)).text())
  .split(/;$/mu)
  .find((statement) => statement.includes("SELECT"))

test("an assignment older than its chat stops the copy for investigation without deleting either row", async () => {
  await Migration.before(expand, (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      yield* sql`update session_environment set created_at = now() - interval '39 days' where session_id = 'ses_shared_2'`
      yield* sql`delete from agent_session where id = 'ses_shared_2'`
      yield* chat(sql, "ses_shared_2", "spc_remote", "brn_remote")
      if (!preflight) return yield* Effect.die(new Error("Missing preflight query"))
      expect(yield* sql.unsafe(preflight)).toEqual([
        {
          mismatched_chat_owners: 0n,
          conflicting_machines: 0n,
          mismatched_hand_owners: 0n,
          orphaned_assignments: 1n,
          assignments_before_chat: 1n,
        },
      ])
      expect((yield* Effect.exit(run))._tag).toBe("Failure")
      expect(
        yield* sql`select h.environment_id from session_environment h join agent_session s on s.id = h.session_id
        where h.session_id = 'ses_shared_2' and h.created_at < s.created_at`,
      ).toEqual([{ environment_id: "env_shared" }])
      yield* sql`update session_environment h set created_at = s.created_at from agent_session s where s.id = h.session_id and s.id = 'ses_shared_2'`
      yield* run
      yield* same(sql)
    }),
  )
}, 20_000)

test("the copy refuses a hand assigned to another space but skips an assignment without a chat", async () => {
  await Migration.before(expand, (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      yield* sql`delete from agent_session where id = 'ses_shared_1'`
      yield* chat(sql, "ses_shared_1", "spc_other", "brn_other")
      if (!preflight) return yield* Effect.die(new Error("Missing preflight query"))
      expect(yield* sql.unsafe(preflight)).toEqual([
        {
          mismatched_chat_owners: 0n,
          conflicting_machines: 0n,
          mismatched_hand_owners: 1n,
          orphaned_assignments: 1n,
          assignments_before_chat: 1n,
        },
      ])
      expect((yield* Effect.exit(run))._tag).toBe("Failure")
      expect(
        yield* sql`select count(*)::int as preserved from session_environment where session_id in ('ses_shared_1','ses_gone')`,
      ).toEqual([{ preserved: 2 }])
      yield* sql`delete from agent_session where id = 'ses_shared_1'`
      yield* sql`update session_environment set environment_id = 'env_nospace', environment_template_id = 'tpl_archived', target = ${target("tpl_archived")} where session_id = 'ses_shared_2'`
      yield* run
      expect(yield* sql`select session_id, machine_id from session_hand where session_id like 'ses_shared%'`).toEqual([
        { session_id: "ses_shared_2", machine_id: "mch_nospace" },
      ])
      expect(
        yield* sql`select count(*)::int as preserved from session_environment where session_id in ('ses_shared_1','ses_gone')`,
      ).toEqual([{ preserved: 2 }])
    }),
  )
}, 20_000)

test("a chat created after retention cannot inherit the previous chat's hand", async () => {
  await Migration.before(expand, (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      yield* run
      yield* sql`delete from agent_session where id = 'ses_shared_1'`
      yield* sql
        .withTransaction(chat(sql, "ses_shared_1", "spc_own", "brn_null").pipe(Effect.andThen(Effect.fail("cancel"))))
        .pipe(Effect.flip)
      expect(yield* sql`select environment_id from session_environment where session_id = 'ses_shared_1'`).toEqual([
        { environment_id: "env_shared" },
      ])
      yield* chat(sql, "ses_shared_1", "spc_own", "brn_null")
      const visible = yield* sql`select count(*)::int as total from session_environment h
        join agent_session s on s.id = h.session_id join space p on p.id = h.space_id
        where h.session_id = 'ses_shared_1' and p.organization_id = s.organization_id`
      yield* sql`update session_environment set reserved_until = now() where session_id = 'ses_shared_1'`
      const copied = yield* sql`select count(*)::int as total from session_hand where session_id = 'ses_shared_1'`
      expect({ visible, copied }).toEqual({ visible: [{ total: 0 }], copied: [{ total: 0 }] })
      const late = yield* sql`insert into session_environment(session_id, space_id, environment_template_id, target)
        values ('ses_shared_1', 'spc_remote', 'tpl_1', ${target("tpl_1")})`.pipe(Effect.result)
      expect(late._tag).toBe("Failure")
      yield* Effect.all(
        [
          sql`insert into session_environment(session_id, space_id, environment_template_id, target)
          values ('ses_shared_1', 'spc_own', 'tpl_1', ${target("tpl_1")})`,
          sql`insert into agent_session select * from agent_session where id = 'ses_shared_1' on conflict do nothing`,
        ],
        { concurrency: 2 },
      )
      const wrong =
        yield* sql`update session_environment set environment_id = 'env_shared' where session_id = 'ses_shared_1'`.pipe(
          Effect.result,
        )
      expect(wrong._tag).toBe("Failure")
      const foreign =
        yield* sql`update session_environment set environment_template_id = 'tpl_2' where session_id = 'ses_shared_1'`.pipe(
          Effect.result,
        )
      expect(foreign._tag).toBe("Failure")
      yield* Effect.all(
        [
          sql`insert into agent_session select * from agent_session where id = 'ses_shared_1' on conflict do nothing`,
          sql`update session_environment set reserved_until = now() where session_id = 'ses_shared_1'`,
        ],
        { concurrency: 2 },
      )
      expect(
        yield* sql`select count(*)::int as assigned from session_environment where session_id = 'ses_shared_1' and reserved_until is not null`,
      ).toEqual([{ assigned: 1 }])
      yield* same(sql)
    }),
  )
}, 20_000)

test("a machine belongs to exactly one brain or hand, including across spaces", async () => {
  await Migration.before("machine", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      yield* sql`update environment set phase = 'ready', binding = '{"instance":"first"}', generation = 3 where id = 'env_shared'`
      yield* run
      const before = yield* same(sql)
      const conflicts = yield* Effect.forEach(
        [
          sql`insert into brain (id, organization_id, space_id, scope) values ('brn_shared', 'org_2', 'spc_other', 'session') on conflict do nothing`,
          sql`insert into environment (id, environment_template_id, space_id, target) values ('env_ready', 'tpl_1', 'spc_own', ${target("tpl_1")})`,
        ],
        (insert) => insert.pipe(Effect.result),
      )
      expect(conflicts.map((result) => result._tag)).toEqual(["Failure", "Failure"])
      expect(yield* same(sql)).toEqual(before)
    }),
  )
}, 20_000)

test("the copy rolls back if existing machines cannot be represented separately", async () => {
  await Migration.before("machine", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      yield* sql`insert into brain (id, organization_id, space_id, scope) values ('brn_shared', 'org_2', 'spc_other', 'session')`
      expect((yield* Effect.exit(run))._tag).toBe("Failure")
      expect(
        yield* sql`select to_regclass('machine') is null as rolled_back,
        (select space_id from brain where id = 'brn_shared') as brain,
        (select space_id from environment where id = 'env_shared') as hand`,
      ).toEqual([{ rolled_back: true, brain: "spc_other", hand: "spc_remote" }])
      yield* sql`delete from brain where id = 'brn_shared'`
      yield* run
      yield* same(sql)
    }),
  )
}, 20_000)

test("a write of a server that knows only the old tables is in the new ones too", async () => {
  await Migration.before("machine", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      yield* run
      const steps: ReadonlyArray<readonly [string, Effect.Effect<unknown, unknown>]> = [
        [
          "a new brain",
          sql`insert into brain (id, organization_id, space_id, scope) values ('brn_new', 'org_1', 'spc_own', 'session')`,
        ],
        [
          "a brain that its space has already",
          sql`insert into brain (id, organization_id, space_id, scope) values ('brn_twice', 'org_1', 'spc_own', 'space') on conflict (space_id) where scope = 'space' do nothing`,
        ],
        [
          "a machine of a brain",
          sql`update brain set provider = 'e2b', binding = '{"sandboxId":"s"}', url = 'https://s.example.com', phase = 'booting', image = 'i', image_template = ${JSON.stringify({ environmentTemplateId: "tpl_1", config: {}, system: "s" })} where id = 'brn_new'`,
        ],
        [
          "a brain that wakes with a new hand",
          sql`update brain set phase = 'ready', hand = '{"placement":"none"}', last_pulled_at = now() where id = 'brn_new'`,
        ],
        ["a pull", sql`update brain set last_pulled_at = now(), progress = '{}' where id = 'brn_new'`],
        [
          "a brain that is replaced",
          sql`update brain set generation = generation + 1, provider = null, binding = null, url = null, keep_alive_until = null, phase = 'creating', lost_at = now() where id = 'brn_ready'`,
        ],
        [
          "a new hand",
          sql`insert into environment (id, environment_template_id, space_id, target) values ('env_newhand', 'tpl_1', 'spc_remote', ${target("tpl_1")})`,
        ],
        [
          "a chat that gets it",
          sql`update session_environment set environment_id = 'env_newhand', reserved_until = now() where session_id = 'ses_unassigned'`,
        ],
        [
          "a hand that starts",
          sql`update environment set phase = 'ready', binding = '{}', url = 'u', run_epoch = 4, bundles = '{"executor":"e"}' where id = 'env_newhand'`,
        ],
        [
          "chats whose version changes",
          sql`update session_environment set target = ${JSON.stringify({ environmentTemplateId: "tpl_1", image: "image-2", config: {}, system: null })} where space_id = 'spc_remote'`,
        ],
        [
          "a chat that gets a hand",
          sql`insert into session_environment (session_id, space_id, environment_template_id, target) values ('ses_nohand', 'spc_remote', 'tpl_1', ${target("tpl_1")}) on conflict do nothing`,
        ],
        ["a chat that loses its hand", sql`delete from session_environment where session_id = 'ses_shared_1'`],
        ["a hand that goes while a chat names it", sql`delete from environment where id = 'env_shared'`],
        ["a chat that is deleted", sql`delete from agent_session where id = 'ses_ready'`],
        ["a brain that is deleted", sql`delete from brain where id = 'brn_new'`],
        [
          "a space with another hand",
          sql`update space set hand_placement = 'remote', environment_template_id = 'tpl_1' where id = 'spc_own'`,
        ],
        [
          "a space with its own hand",
          sql`update space set hand_placement = 'colocated', environment_template_id = null where id = 'spc_own'`,
        ],
        [
          "a new space",
          sql`insert into space (id, organization_id, slug, name, hand_placement, environment_template_id) values ('spc_new', 'org_1', 'new', 'New', 'remote', 'tpl_1')`,
        ],
        ["a space that is deleted", sql`delete from space where id = 'spc_remote'`],
        ["an organization that is deleted", sql`delete from organization where id = 'org_1'`],
      ]
      yield* Effect.forEach(
        steps,
        ([name, step]) =>
          Effect.gen(function* () {
            yield* step
            const found = yield* MachineCopy.read(sql)
            expect({ after: name, ...found.actual }).toEqual({ after: name, ...found.expected })
          }),
        { discard: true },
      )
      expect((yield* same(sql)).machines.map((row) => row.id)).toEqual(["mch_other", "mch_otherhand"])
    }),
  )
}, 20_000)

test("a template keeps working under its old name", async () => {
  await Migration.before("machine", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      yield* run
      yield* sql`insert into environment_template (id, organization_id, name, provider, config, sessions_per_environment, networking, image)
        values ('tpl_new', 'org_1', 'New', 'e2b', '{}', 8, default, default)`
      yield* sql`update environment_template set sessions_per_environment = 9, networking = '{"type":"limited"}' where id = 'tpl_new'`
      yield* sql.withTransaction(sql`select id from environment_template where id = 'tpl_new' for update`)
      expect(
        yield* sql`select sessions_per_machine, networking, build_status, config_version from machine_template where id = 'tpl_new'`,
      ).toEqual([
        { sessions_per_machine: 9, networking: { type: "limited" }, build_status: "ready", config_version: 0 },
      ])
    }),
  )
})

test("a chat that is deleted while it gets a hand fails no request", async () => {
  await Migration.before("machine", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      yield* run
      const isDeleted = yield* Latch.make()
      const mayCommit = yield* Latch.make()
      const deletion = sql.withTransaction(
        sql`delete from agent_session where id in ('ses_nohand', 'ses_shared_1')`.pipe(
          Effect.andThen(isDeleted.open),
          Effect.andThen(mayCommit.await),
        ),
      )
      const giving = isDeleted.await.pipe(
        Effect.andThen(
          Effect.all(
            [
              sql`insert into session_environment (session_id, space_id, environment_template_id, target)
                values ('ses_nohand', 'spc_remote', 'tpl_1', ${target("tpl_1")})`,
              sql`update session_environment set target = ${target("tpl_1")} where session_id = 'ses_shared_1'`,
            ],
            { concurrency: "unbounded" },
          ),
        ),
      )
      const commit = isDeleted.await.pipe(
        Effect.andThen(
          sql<{ readonly waiting: number }>`select count(*)::int as waiting from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`.pipe(
            Effect.repeat({ until: (rows) => rows.at(0)?.waiting === 2 }),
          ),
        ),
        Effect.andThen(mayCommit.open),
      )
      yield* Effect.all([deletion, giving, commit], { concurrency: "unbounded" })
      yield* same(sql)
    }),
  )
}, 20_000)

test("two servers that write the same rows at the same time lose no write and do not deadlock", async () => {
  await Migration.before("machine", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      yield* run
      const before = yield* counted(sql)
      yield* Effect.forEach(
        Array.from({ length: 50 }).flatMap((_, count) => requests(sql, count)),
        (request) => request,
        { concurrency: 8, discard: true },
      )
      yield* same(sql)
      expect(yield* counted(sql)).toEqual(
        before.map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, Number(value) + 50]))),
      )
    }),
  )
}, 20_000)

test("a request finishes while the migration waits for a row that another request holds", async () => {
  await Migration.before("machine", (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      const isHeld = yield* Latch.make()
      const mayEnd = yield* Latch.make()
      const holder = sql.withTransaction(
        sql`update environment set failures = 7 where id = 'env_shared'`.pipe(
          Effect.andThen(isHeld.open),
          Effect.andThen(mayEnd.await),
        ),
      )
      const request = sql<{ readonly waiting: number }>`select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`.pipe(
        Effect.repeat({ until: (rows) => rows.at(0)?.waiting === 1 }),
        Effect.andThen(sql`update agent_session set sync_seq = 1 where id = 'ses_ready'`),
        Effect.andThen(mayEnd.open),
      )
      yield* Effect.all([holder, isHeld.await.pipe(Effect.andThen(Effect.all([run, request], { concurrency: 2 })))], {
        concurrency: 2,
      })
      expect(yield* sql`select failures from machine where id = 'mch_shared'`).toEqual([{ failures: 7 }])
      yield* same(sql)
    }),
  )
}, 20_000)

test("the migration runs while servers write, and no request fails or is lost", async () => {
  await Migration.before(expand, (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      const before = yield* counted(sql)
      const written = yield* Ref.make(0)
      const isDone = yield* Ref.make(false)
      const isBusy = yield* Latch.make()
      const isMigrated = yield* Latch.make()
      const isWritten = yield* Latch.make()
      const servers = Effect.gen(function* () {
        const count = yield* Ref.getAndUpdate(written, (found) => found + 1)
        yield* Effect.forEach(requests(sql, count), (request) => request, { concurrency: 4, discard: true })
        if (count > 5) yield* isBusy.open
        if (Latch.isOpen(isMigrated)) yield* isWritten.open
      }).pipe(Effect.repeat({ until: () => Ref.get(isDone) }))
      const migration = Effect.gen(function* () {
        yield* isBusy.await
        yield* run
        yield* isMigrated.open
        yield* isWritten.await
        yield* Ref.set(isDone, true)
      })
      yield* Effect.all([servers, migration], { concurrency: "unbounded" })
      yield* same(sql)
      const total = yield* Ref.get(written)
      expect(yield* counted(sql)).toEqual(
        before.map((row) =>
          Object.fromEntries(Object.entries(row).map(([name, value]) => [name, Number(value) + total])),
        ),
      )
    }),
  )
}, 20_000)

test("one deploy of every machine migration keeps each machine and drops the old tables", async () => {
  await Migration.before(["machine", "machine_retirement"], (run) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seed(sql)
      const before = yield* sql`select 'mch_' || substr(id, 5) as id, generation, phase, binding, url from brain
        union all select 'mch_' || substr(id, 5), generation, phase, binding, url from environment order by id`
      expect(before.length).toBeGreaterThan(phases.length)
      yield* run
      expect(yield* sql`select id, generation, phase, binding, url from machine order by id`).toEqual(before)
      expect(yield* sql`select to_regclass('environment') as old`).toEqual([{ old: null }])
    }),
  )
}, 20_000)
