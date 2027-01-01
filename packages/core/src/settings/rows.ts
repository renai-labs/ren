export * as SettingsRows from "./rows.js"

import { Database } from "@ren/db/database"
import type { Agent } from "@ren/schema/agent"
import type { Auth } from "@ren/schema/auth"
import type { ModelTypes } from "@ren/schema/model-types"
import { Settings } from "@ren/schema/settings"
import type { Space } from "@ren/schema/space"
import { eq, inArray, sql } from "drizzle-orm"
import { DateTime, Effect, Equal, Schema, Struct } from "effect"
import { Primitive } from "../primitive.js"

interface Ren {
  readonly organization_id?: never
  readonly space_id?: never
  readonly agent_id?: never
}

export type Owner =
  | Ren
  | { readonly organization_id: Auth.OrganizationID }
  | { readonly space_id: Space.ID }
  | { readonly agent_id: Agent.ID }

export const ren: Owner = {}

export const decode = (row: typeof Database.Schema.settings.$inferSelect | null | undefined) =>
  Schema.decodeUnknownEffect(Settings.Info)(row?.settings ?? {}).pipe(
    Effect.orDie,
    Effect.map((settings) => ({ settings, updatedAt: row ? DateTime.fromDateUnsafe(row.updated_at) : null })),
  )

const idOf = (owner: Owner): string | undefined => {
  if ("space_id" in owner) return owner.space_id
  return "agent_id" in owner ? owner.agent_id : owner.organization_id
}

const locked = Effect.fnUntraced(function* (transaction: Database.Transaction, owner: Owner, ownerId: string) {
  yield* transaction
    .insert(Database.Schema.settings)
    .values({ ...owner, settings: {} })
    .onConflictDoNothing()
  return (yield* transaction
    .select()
    .from(Database.Schema.settings)
    .where(eq(Database.Schema.settings.owner_id, ownerId))
    .for("update")).at(0)
})

export const write = Effect.fnUntraced(function* (
  transaction: Database.Transaction,
  owner: Owner,
  settings: Settings.Info,
) {
  const duplicate = Settings.duplicateAlias(settings)
  if (duplicate) return yield* new Primitive.Conflict({ message: `Two references use the alias ${duplicate}.` })
  if (settings.timezone && ("space_id" in owner || "agent_id" in owner))
    return yield* new Primitive.Invalid({ message: "Timezone is an organization setting.", field: "timezone" })
  const ownerId = idOf(owner)
  const kept = ownerId && (yield* decode(yield* locked(transaction, owner, ownerId))).settings.defaultModels
  if (ownerId && settings.defaultModels && !Equal.equals(settings.defaultModels, kept ?? {}))
    return yield* new Primitive.Invalid({
      message: "Models for tools are chosen for the whole organization, in Settings → Models.",
      field: "defaultModels",
    })
  const encoded = yield* Schema.encodeEffect(Settings.Info)(
    kept ? Struct.assign(settings, { defaultModels: kept }) : settings,
  ).pipe(Effect.orDie)
  yield* transaction
    .insert(Database.Schema.settings)
    .values({ ...owner, settings: encoded })
    .onConflictDoUpdate({
      target: Database.Schema.settings.owner_id,
      set: { settings: encoded, updated_at: sql`now()` },
    })
})

export const defaultModels = Effect.fnUntraced(function* (
  database: Pick<Database.Transaction, "select">,
  organizationId: Auth.OrganizationID,
) {
  const rows = yield* database
    .select()
    .from(Database.Schema.settings)
    .where(eq(Database.Schema.settings.owner_id, organizationId))
    .pipe(Effect.orDie)
  return (yield* decode(rows.at(0))).settings.defaultModels ?? {}
})

export const updateDefaultModels = Effect.fnUntraced(function* (
  database: Database.Interface,
  organizationId: Auth.OrganizationID,
  change: (defaults: ModelTypes.Defaults) => ModelTypes.Defaults,
) {
  yield* database.transaction((transaction) =>
    Effect.gen(function* () {
      const row = yield* locked(transaction, { organization_id: organizationId }, organizationId)
      const settings = (yield* decode(row)).settings
      const kept = settings.defaultModels ?? {}
      const defaultModels = change(kept)
      if (Equal.equals(defaultModels, kept)) return
      const encoded = yield* Schema.encodeEffect(Settings.Info)({ ...settings, defaultModels }).pipe(Effect.orDie)
      yield* transaction
        .update(Database.Schema.settings)
        .set({ settings: encoded, updated_at: sql`now()` })
        .where(eq(Database.Schema.settings.owner_id, organizationId))
    }),
  )
})

export const timezone = Effect.fnUntraced(function* (
  transaction: Pick<Database.Transaction, "select">,
  organizationId: Auth.OrganizationID,
) {
  const rows = yield* transaction
    .select({
      ownerId: Database.Schema.settings.owner_id,
      timezone: sql<string | null>`${Database.Schema.settings.settings}->>'timezone'`,
    })
    .from(Database.Schema.settings)
    .where(inArray(Database.Schema.settings.owner_id, [organizationId, Database.Schema.renOwner]))
  const zoneOf = (ownerId: string) => rows.find((row) => row.ownerId === ownerId)?.timezone
  return zoneOf(organizationId) ?? zoneOf(Database.Schema.renOwner) ?? Settings.defaultTimezone
})
