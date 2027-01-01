export * as ServerRequests from "./server-requests.js"

// oxlint-disable-next-line ren/no-comments -- One request of a server: the statements of one transaction that lock or write a row, in the order in which the server sends them. `counts` says which counters of `counters` it raises, so that a lost write shows.
export interface Request {
  readonly statements: ReadonlyArray<string>
  readonly counts?: Partial<Record<Counter, number>>
}

export type Counter = "brain_failures" | "brain_retries" | "hand_failures" | "hand_retries"

const target = (key: string, image = "image-1") =>
  `'{"${key}":"tpl_1","image":"${image}","config":{"cpuCount":4},"system":null}'::jsonb`

const oldTarget = (image?: string) => target("environmentTemplateId", image)
const newTarget = (image?: string) => target("machineTemplateId", image)

const chats = "('ses_a', 'ses_b', 'ses_c')"

const interrupted =
  "update agent_session set continue_message_id = 'msg_1' where brain_id = 'brn_b' and parent_id is null and continue_message_id is null"

const save = "select 1 from agent_session where id = 'ses_a' for update"
const saved = "update agent_session set sync_seq = coalesce(sync_seq, 0) + 1 where id = 'ses_a'"

const template = (table: string, lock: "share" | "update") => `select 1 from ${table} where id = 'tpl_1' for ${lock}`

// oxlint-disable-next-line ren/no-comments -- What both versions of the server send alike.
const shared = {
  startChat: {
    statements: [
      "insert into agent_session (id, organization_id, space_id, created_by, root_id, brain_id, harness) select 'ses_' || gen_random_uuid(), organization_id, id, 'usr_1', 'ses_a', 'brn_b', 'opencode' from space where id = 'spc_1'",
    ],
  },
  pull: {
    statements: ["update brain set progress = '{}', last_pulled_at = now(), key_ids = '{k}' where id = 'brn_b'"],
  },
  deleteChat: { statements: ["delete from agent_session where id = 'ses_c'"] },
} satisfies Record<string, Request>

// oxlint-disable-next-line ren/no-comments -- A server from before the code read the machine table.
export const older = {
  ...shared,
  updateBrain: {
    statements: ["update brain set phase = 'ready', failures = failures + 1 where id = 'brn_b' and generation >= 1"],
    counts: { brain_failures: 1 },
  },
  forceReplaceBrain: {
    statements: [
      "select lost_at from brain where id = 'brn_b' for update",
      "update brain set phase = 'replacing', lost_at = now() where id = 'brn_b'",
      interrupted,
    ],
  },
  replaceBrain: {
    statements: [
      "update brain set generation = generation + 1, provider = null, binding = null, url = null, keep_alive_until = null, phase = 'creating' where id = 'brn_b'",
      interrupted,
    ],
  },
  stopBrain: {
    statements: [
      "select 1 from brain where id = 'brn_b' for update",
      "update brain set generation = generation + 1, binding = null, url = null, hand = null, phase = 'stopped' where id = 'brn_b'",
      "update agent_session set continue_message_id = null where brain_id = 'brn_b'",
    ],
  },
  createBrain: {
    statements: [
      "insert into brain (id, organization_id, space_id, scope) values ('brn_' || pg_current_xact_id(), 'org_1', 'spc_2', 'space') on conflict (space_id) where scope = 'space' do nothing",
    ],
  },
  applyHand: {
    statements: [
      "select 1 from brain where id = 'brn_b' for update",
      "select 1 from space where id = 'spc_1' for share",
      template("environment_template", "share"),
      "update brain set hand = '{}', compute_revision = 1 where id = 'brn_b'",
      `delete from session_environment where session_id in ${chats} and environment_template_id not in ('tpl_1')`,
      `update session_environment set target = ${oldTarget("image-2")} where session_id in ${chats}`,
      `insert into session_environment (session_id, space_id, environment_template_id, target)
       select id, space_id, 'tpl_1', ${oldTarget("image-2")} from agent_session where id in ${chats} on conflict do nothing`,
    ],
  },
  applyNoHand: {
    statements: [
      "select 1 from brain where id = 'brn_b' for update",
      "select 1 from space where id = 'spc_1' for share",
      "update brain set hand = '{}', compute_revision = 1 where id = 'brn_b'",
      `delete from session_environment where session_id in ${chats}`,
    ],
  },
  bindChat: {
    statements: [
      template("environment_template", "share"),
      `insert into session_environment (session_id, space_id, environment_template_id, target)
       select id, space_id, 'tpl_1', ${oldTarget()} from agent_session where id = 'ses_c' on conflict do nothing`,
    ],
  },
  unbindChat: { statements: ["delete from session_environment where session_id = 'ses_b'"] },
  assignHand: {
    statements: [
      "select 1 from session_environment where session_id = 'ses_b' for update",
      template("environment_template", "update"),
      "update session_environment set environment_id = (select id from environment where id = 'env_h'), reserved_until = now() + interval '3 days' where session_id = 'ses_b'",
    ],
  },
  assignNewHand: {
    statements: [
      "select 1 from session_environment where session_id = 'ses_b' for update",
      template("environment_template", "update"),
      `insert into environment (id, environment_template_id, space_id, target) values ('env_' || pg_current_xact_id(), 'tpl_1', 'spc_1', ${oldTarget()})`,
      "update session_environment set environment_id = 'env_' || pg_current_xact_id(), reserved_until = now() + interval '3 days' where session_id = 'ses_b'",
    ],
  },
  renewHands: {
    statements: [
      `update session_environment set reserved_until = now() + interval '3 days' where session_id in ${chats} and reserved_until is not null`,
    ],
  },
  updateHand: {
    statements: ["update environment set phase = 'ready', failures = failures + 1 where id = 'env_h'"],
    counts: { hand_failures: 1 },
  },
  removeHand: {
    statements: [
      template("environment_template", "update"),
      "delete from environment where id = 'env_idle' returning binding",
    ],
  },
  removeHeldHand: {
    statements: [
      template("environment_template", "update"),
      "delete from environment where id = 'env_x' returning binding",
    ],
  },
  saveChat: {
    statements: ["select 1 from brain where id = 'brn_b' and generation >= 1 for share", save, saved],
  },
  changeSpaceHand: {
    statements: [
      "select 1 from space where id = 'spc_1' for update",
      template("environment_template", "share"),
      "update space set hand_placement = 'remote', environment_template_id = 'tpl_1', compute_revision = compute_revision + 1 where id = 'spc_1'",
    ],
  },
  updateTemplate: {
    statements: [
      template("environment_template", "update"),
      `update environment_template set sessions_per_environment = 9, networking = '{"type":"limited"}' where id = 'tpl_1'`,
    ],
  },
} satisfies Record<string, Request>

const lockBrain = "select ren_lock_machine('mch_b')"
const lockHand = "select ren_lock_machine('mch_h')"
const lockHands = (ids: string) => `select ren_lock_session_hands('{${ids}}'::text[])`
const tryLockHands = `select ren_lock_session_hands('{ses_a,ses_b,ses_c}'::text[], true)`

export const newer = {
  ...shared,
  progress: {
    statements: [
      "update brain set progress = '{}', last_pulled_at = now() where id = 'brn_b'",
      lockBrain,
      "update machine set last_progress_at = now() where id = 'mch_b'",
    ],
  },
  updateBrain: {
    statements: [lockBrain, "update machine set phase = 'booting', retries = retries + 1 where id = 'mch_b'"],
    counts: { brain_retries: 1 },
  },
  forceReplaceBrain: {
    statements: [lockBrain, "update machine set phase = 'replacing', lost_at = now() where id = 'mch_b'", interrupted],
  },
  replaceBrain: {
    statements: [
      lockBrain,
      "update machine set generation = generation + 1, provider = null, binding = null, url = null, keep_alive_until = null, phase = 'creating' where id = 'mch_b'",
      interrupted,
    ],
  },
  stopBrain: {
    statements: [
      lockBrain,
      "update machine set generation = generation + 1, binding = null, url = null, phase = 'stopped' where id = 'mch_b'",
      "update brain set hand = null where id = 'brn_b'",
      "update agent_session set continue_message_id = null where brain_id = 'brn_b'",
    ],
  },
  createBrain: {
    statements: [
      "insert into brain (id, organization_id, space_id, scope) values ('brn_' || pg_current_xact_id(), 'org_1', 'spc_2', 'space') on conflict (space_id) where scope = 'space' do nothing",
      "insert into machine (id, kind, organization_id, space_id, old_id) select 'mch_' || pg_current_xact_id(), 'brain', 'org_1', 'spc_2', 'env_' || pg_current_xact_id() from brain where id = 'brn_' || pg_current_xact_id() on conflict do nothing",
      "update brain b set machine_id = m.id from machine m where b.id = 'brn_' || pg_current_xact_id() and m.id = 'mch_' || pg_current_xact_id() and m.kind = 'brain' and m.space_id = b.space_id and m.organization_id = b.organization_id and b.machine_id = m.id",
    ],
  },
  startMachineOfBrain: {
    statements: [
      lockBrain,
      "update machine set bundles = '{}' where id = 'mch_b'",
      "update brain set key_ids = '{k}' where id = 'brn_b'",
    ],
  },
  applyHand: {
    statements: [
      lockBrain,
      "select 1 from space where id = 'spc_1' for share",
      template("machine_template", "share"),
      "update brain set hand = '{}', compute_revision = 1 where id = 'brn_b'",
      "select 1 from agent_session where brain_id = 'brn_b' and parent_id is null for key share",
      tryLockHands,
      `delete from session_hand where state = 'current' and session_id in ${chats} and template_id not in ('tpl_1')`,
      `update session_hand set target = ${newTarget("image-3")} where state = 'current' and session_id in ${chats}`,
      `insert into session_hand (id, session_id, template_id, target)
       select 'shd_' || gen_random_uuid(), id, 'tpl_1', ${newTarget("image-3")} from agent_session where id in ${chats}
       on conflict (session_id) where state = 'current' do nothing`,
    ],
  },
  applyNoHand: {
    statements: [
      lockBrain,
      "select 1 from space where id = 'spc_1' for share",
      "update brain set hand = '{}', compute_revision = 1 where id = 'brn_b'",
      "select 1 from agent_session where brain_id = 'brn_b' and parent_id is null for key share",
      tryLockHands,
      `delete from session_hand where state = 'current' and session_id in ${chats}`,
    ],
  },
  bindChat: {
    statements: [
      lockHands("ses_c"),
      `${template("machine_template", "share")} nowait`,
      `insert into session_hand (id, session_id, template_id, target)
       select 'shd_' || gen_random_uuid(), id, 'tpl_1', ${newTarget()} from agent_session where id = 'ses_c'
       on conflict (session_id) where state = 'current' do nothing`,
    ],
  },
  unbindChat: { statements: [lockHands("ses_b"), "delete from session_hand where session_id = 'ses_b'"] },
  assignHand: {
    statements: [
      lockHands("ses_b"),
      "select 1 from session_hand where session_id = 'ses_b' for update",
      template("machine_template", "update"),
      "update session_hand set machine_id = (select id from machine where id = 'mch_h'), reserved_until = now() + interval '3 days' where session_id = 'ses_b'",
    ],
  },
  assignNewHand: {
    statements: [
      lockHands("ses_b"),
      "select 1 from session_hand where session_id = 'ses_b' for update",
      template("machine_template", "update"),
      `insert into machine (id, kind, provider, organization_id, space_id, template_id, old_id, target)
       values ('mch_' || pg_current_xact_id(), 'hand', 'e2b', 'org_1', 'spc_1', 'tpl_1', 'env_' || pg_current_xact_id(), ${newTarget()})`,
      "update session_hand set machine_id = 'mch_' || pg_current_xact_id(), reserved_until = now() + interval '3 days' where session_id = 'ses_b'",
    ],
  },
  renewHands: {
    statements: [
      tryLockHands,
      `update session_hand set reserved_until = now() + interval '3 days' where state = 'current' and session_id in ${chats} and reserved_until is not null`,
    ],
  },
  updateHand: {
    statements: [lockHand, "update machine set phase = 'booting', retries = retries + 1 where id = 'mch_h'"],
    counts: { hand_retries: 1 },
  },
  removeHand: {
    statements: [
      template("machine_template", "update"),
      "select ren_lock_machine('mch_idle')",
      "delete from machine where id = 'mch_idle' returning binding",
    ],
  },
  removeHeldHand: {
    statements: [
      template("machine_template", "update"),
      "select ren_lock_machine('mch_x')",
      "delete from machine where id = 'mch_x' returning binding",
    ],
  },
  saveChat: {
    statements: [
      "select 1 from brain b join machine m on m.id = b.machine_id where b.id = 'brn_b' and m.generation >= 1 for share",
      save,
      saved,
    ],
  },
  changeSpaceHand: {
    statements: [
      "select 1 from space where id = 'spc_1' for update",
      template("machine_template", "share"),
      "update space set hand_placement = 'remote', hand_template_id = 'tpl_1', compute_revision = compute_revision + 1 where id = 'spc_1'",
    ],
  },
  updateTemplate: {
    statements: [
      template("machine_template", "update"),
      `update machine_template set sessions_per_machine = 9, networking = '{"type":"limited"}' where id = 'tpl_1'`,
    ],
  },
} satisfies Record<string, Request>

// oxlint-disable-next-line ren/no-comments -- Requests that meet inside one statement and its copies, where no test can stop them: chats that change to another hand while the hands are written, and a chat that gets and loses its hand on both servers.
export const storm: ReadonlyArray<Request> = [
  {
    statements: [
      lockHands("ses_b"),
      "update session_hand set machine_id = case machine_id when 'mch_h' then 'mch_x' else 'mch_h' end where session_id = 'ses_b'",
    ],
  },
  {
    statements: [
      "select 1 from session_environment where session_id = 'ses_a' for update",
      "update session_environment set environment_id = case environment_id when 'env_h' then 'env_x' else 'env_h' end where session_id = 'ses_a'",
    ],
  },
  newer.updateHand,
  older.updateHand,
  { statements: [lockHand.replace("mch_h", "mch_x"), "update machine set phase = 'ready' where id = 'mch_x'"] },
  { statements: ["update environment set phase = 'booting' where id = 'env_x'"] },
  older.bindChat,
  newer.bindChat,
  { statements: ["delete from session_environment where session_id = 'ses_c'"] },
  { statements: [lockHands("ses_c"), "delete from session_hand where session_id = 'ses_c'"] },
]

// oxlint-disable-next-line ren/no-comments -- The rows that the requests need, made again before each pair: a brain, a hand with a chat that holds it, a chat with the hand env_x and no place on it, an idle hand, and a chat with no hand.
export const reset = `
  delete from agent_session;
  delete from brain;
  delete from environment;
  delete from space;
  insert into space (id, organization_id, slug, name, hand_placement, environment_template_id) values
    ('spc_1', 'org_1', 'one', 'One', 'colocated', null), ('spc_2', 'org_1', 'two', 'Two', 'colocated', null);
  insert into brain (id, organization_id, space_id, scope, provider, phase, binding) values
    ('brn_b', 'org_1', 'spc_1', 'space', 'e2b', 'ready', '{"sandboxId":"b"}');
  insert into agent_session (id, organization_id, space_id, created_by, root_id, brain_id, harness)
    select id, 'org_1', 'spc_1', 'usr_1', 'ses_a', 'brn_b', 'opencode'
    from (values ('ses_a'), ('ses_b'), ('ses_c')) as chat (id);
  insert into environment (id, environment_template_id, space_id, target)
    select id, 'tpl_1', 'spc_1', ${oldTarget()} from (values ('env_h'), ('env_x'), ('env_idle')) as hand (id);
  insert into session_environment (session_id, space_id, environment_template_id, environment_id, target, reserved_until) values
    ('ses_a', 'spc_1', 'tpl_1', 'env_h', ${oldTarget()}, now() + interval '3 days'),
    ('ses_b', 'spc_1', 'tpl_1', 'env_x', ${oldTarget()}, now() - interval '1 day')`

export const seed = `
  insert into organization (id, name, slug, created_at) values ('org_1', 'A', 'a', now());
  insert into "user" (id, name, email, created_at, updated_at) values ('usr_1', 'Ada', 'ada@example.com', now(), now());
  insert into environment_template (id, organization_id, name, provider, config, sessions_per_environment)
    values ('tpl_1', 'org_1', 'Node', 'e2b', '{"cpuCount":4}', 8)`

export const counters = `
  select b.failures as brain_failures, b.retries as brain_retries, h.failures as hand_failures, h.retries as hand_retries
  from machine b, machine h where b.id = 'mch_b' and h.id = 'mch_h'`
