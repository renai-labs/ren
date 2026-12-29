export * as MachineCopy from "./machine-copy.js"

import { Effect, Struct } from "effect"
import type { SqlClient } from "effect/sql"

type Row = Readonly<Record<string, unknown>>

const suffix = (id: unknown) => String(id).slice(4)

const withNewKey = (version: unknown) => {
  if (typeof version !== "object" || version === null || !("environmentTemplateId" in version)) return version
  const { environmentTemplateId, ...rest } = version
  return { ...rest, machineTemplateId: environmentTemplateId }
}

// oxlint-disable-next-line ren/no-comments -- The columns that the old and the new table have under one name.
const machineColumns = [
  "space_id",
  "binding",
  "url",
  "image",
  "bundles",
  "egress",
  "network_hosts",
  "phase",
  "generation",
  "run_epoch",
  "keep_alive_until",
  "last_active_at",
  "last_progress_at",
  "unanswered_since",
  "failures",
  "failure",
  "retry_at",
  "retries",
  "created_at",
]

const pick = (row: Row, columns: ReadonlyArray<string>) =>
  Object.fromEntries(columns.map((column) => [column, row[column]]))

const machineOf = (row: Row, own: Row) => ({
  ...pick(row, machineColumns),
  id: `mch_${suffix(row.id)}`,
  old_id: `env_${suffix(row.id)}`,
  image_template: withNewKey(row.image_template),
  ...own,
})

const byId = (rows: ReadonlyArray<Row>) => rows.toSorted((a, b) => String(a.id).localeCompare(String(b.id)))

// oxlint-disable-next-line ren/no-comments -- What the new tables must hold for the rows of the old ones, and what they hold. phase_since is left out: the old tables do not have it.
export const read = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  const templates = yield* sql<Row>`select * from machine_template`
  const template = (id: unknown) => templates.find((found) => found.id === id)
  const brains = yield* sql<Row>`select * from brain`
  const hands = yield* sql<Row>`select * from environment`
  const chats =
    yield* sql<Row>`select h.* from session_environment h join agent_session s on s.id = h.session_id order by h.session_id`
  const spaces = yield* sql<Row>`select id, environment_template_id, hand_template_id from space order by id`
  const templateOf = (row: Row) => {
    const version = withNewKey(row.image_template)
    return typeof version === "object" && version !== null && "machineTemplateId" in version
      ? (template(version.machineTemplateId)?.id ?? null)
      : null
  }
  return {
    expected: {
      machines: byId([
        ...brains.map((row) =>
          machineOf(row, {
            kind: "brain",
            provider: row.provider,
            organization_id: row.organization_id,
            template_id: templateOf(row),
            target: null,
            lost_at: row.lost_at,
          }),
        ),
        ...hands.map((row) =>
          machineOf(row, {
            kind: "hand",
            provider: template(row.environment_template_id)?.provider,
            organization_id: template(row.environment_template_id)?.organization_id,
            template_id: row.environment_template_id,
            target: withNewKey(row.target),
            lost_at: null,
          }),
        ),
      ]),
      machineOfBrain: byId(brains.map((row) => ({ id: row.id, machine_id: `mch_${suffix(row.id)}` }))),
      hands: chats.map((row) => ({
        id: `shd_${suffix(row.session_id)}`,
        session_id: row.session_id,
        state: "current",
        template_id: row.environment_template_id,
        machine_id: row.environment_id === null ? null : `mch_${suffix(row.environment_id)}`,
        target: withNewKey(row.target),
        folder: null,
        reserved_until: row.reserved_until,
        created_at: row.created_at,
      })),
      handTemplates: spaces.map((row) => ({ id: row.id, hand_template_id: row.environment_template_id })),
    },
    actual: {
      machines: byId((yield* sql<Row>`select * from machine`).map((row) => Struct.omit(row, ["phase_since"]))),
      machineOfBrain: byId(brains.map((row) => pick(row, ["id", "machine_id"]))),
      hands: yield* sql<Row>`select * from session_hand order by session_id`,
      handTemplates: spaces.map((row) => pick(row, ["id", "hand_template_id"])),
    },
  }
})
