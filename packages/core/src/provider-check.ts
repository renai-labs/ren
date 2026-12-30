export * as ProviderCheck from "./provider-check.js"

import { Database } from "@ren/db/database"
import { and, eq, isNotNull, isNull } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { Machines } from "./machines.js"
import type { MachineProvider } from "./machine-provider.js"

export class Missing extends Schema.TaggedError<Missing>()("ProviderCheck.Missing", { message: Schema.String }) {}

// oxlint-disable-next-line ren/no-comments -- Ren does not start when a brain runs on a provider, or a template names one, that this deployment does not register; the error lists the ones it has.
export const run = Effect.gen(function* () {
  const database = yield* Database.Service
  const registry = yield* Machines.Registry
  const brains = yield* database.db
    .selectDistinct({ provider: Database.Schema.machine.provider })
    .from(Database.Schema.machine)
    .where(and(eq(Database.Schema.machine.kind, "brain"), isNotNull(Database.Schema.machine.provider)))
    .pipe(Effect.orDie)
  const templates = yield* database.db
    .selectDistinct({ provider: Database.Schema.machine_template.provider })
    .from(Database.Schema.machine_template)
    .where(isNull(Database.Schema.machine_template.archived_at))
    .pipe(Effect.orDie)
  const unknown = (
    providers: ReadonlyArray<MachineProvider.Provider>,
    rows: ReadonlyArray<{ readonly provider: string | null }>,
  ) =>
    rows.flatMap((row) =>
      row.provider && !providers.some((provider) => provider.id === row.provider) ? [row.provider] : [],
    )
  const has = (providers: ReadonlyArray<MachineProvider.Provider>) =>
    providers.map((provider) => provider.id).join(", ") || "none"
  const brainProviders = Machines.brains(registry)
  const handProviders = Machines.hands(registry)
  const unknownBrains = unknown(brainProviders, brains)
  if (unknownBrains.length > 0)
    return yield* new Missing({
      message: `Brains run on the providers ${unknownBrains.join(", ")}, which this Ren does not register; it has ${has(brainProviders)}`,
    })
  const unknownHands = unknown(handProviders, templates)
  if (unknownHands.length > 0)
    return yield* new Missing({
      message: `Environment templates name the providers ${unknownHands.join(", ")}, which this Ren does not register; it has ${has(handProviders)}`,
    })
})
