export * as ProviderCheck from "./provider-check.js"

import { Database } from "@ren/db/database"
import { and, count, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { BrainPlace } from "./brain-place.js"
import { BrainErase } from "./brain-erase.js"
import type { MachineProvider } from "./machine-provider.js"
import { Machines } from "./machines.js"

export class Missing extends Schema.TaggedError<Missing>()("ProviderCheck.Missing", { message: Schema.String }) {}

// oxlint-disable-next-line ren/no-comments -- Ren does not start when a machine runs on a provider, or a space or a template names one, that this deployment does not register: Ren could neither reach nor destroy that machine. The error lists the ones it has.
export const run = Effect.gen(function* () {
  const database = yield* Database.Service
  const registry = yield* Machines.Registry
  const spaces = Database.Schema.space
  const templates = Database.Schema.machine_template
  const machines = Database.Schema.machine
  const brains = Machines.brains(registry)
  const hands = Machines.hands(registry)
  const check = Effect.fnUntraced(function* (
    rows: ReadonlyArray<{ readonly provider: string | null }>,
    has: ReadonlyArray<MachineProvider.Provider>,
    text: { readonly who: string; readonly otherwise: string },
  ) {
    const unknown = rows.flatMap((row) =>
      row.provider && !has.some((provider) => provider.id === row.provider) ? [row.provider] : [],
    )
    if (unknown.length === 0) return
    return yield* new Missing({
      message: `${text.who} ${[...new Set(unknown)].join(", ")}, which this Ren does not register; it has ${has.map((provider) => provider.id).join(", ") || "none"}. Register them again, or ${text.otherwise} first`,
    })
  })
  const report = (
    rows: ReadonlyArray<{ readonly provider: string | null; readonly brains: number }>,
    whose: (brains: number) => string,
  ) =>
    Effect.forEach(
      rows.filter((row) => row.provider && !brains.some((provider) => provider.id === row.provider)),
      (row) =>
        Effect.logError(
          `The messages of ${whose(row.brains)} at ${row.provider} stay there, because this Ren does not register that provider. Ren can erase them only when it does`,
        ),
      { discard: true },
    )
  const running = (kind: "brain" | "hand") =>
    database.db
      .selectDistinct({ provider: machines.provider })
      .from(machines)
      .where(and(eq(machines.kind, kind), isNotNull(machines.binding)))
      .pipe(Effect.orDie)

  yield* check(yield* running("brain"), brains, {
    who: "Brains run on the providers",
    otherwise: "stop these brains",
  })
  // oxlint-disable-next-line ren/no-comments -- An earlier machine names its own provider. Without it, Ren could neither copy the work of the chats there nor destroy the machine.
  const replaced = yield* database.db
    .select({ previous: machines.previous, kept: machines.kept })
    .from(machines)
    .where(or(isNotNull(machines.previous), sql`${machines.kept} <> '[]'`))
    .pipe(Effect.orDie)
  yield* check(
    [...replaced.flatMap((row) => row.kept), ...replaced.flatMap((row) => row.previous ?? [])],
    registry.providers,
    {
      who: "Machines that still have work of chats are at the providers",
      otherwise: "wait up to 7 days until Ren has removed these machines",
    },
  )
  // oxlint-disable-next-line ren/no-comments -- A platform that starts brains itself holds the messages of a brain until the brain is stopped, and gives no machine.
  const isAtPlatform = and(eq(machines.kind, "brain"), isNull(machines.binding), ne(machines.phase, "stopped"))
  yield* check(
    yield* database.db
      .selectDistinct({ provider: machines.provider })
      .from(machines)
      .innerJoin(spaces, eq(spaces.id, machines.space_id))
      .where(and(isAtPlatform, isNull(spaces.archived_at)))
      .pipe(Effect.orDie),
    brains,
    { who: "Chats are at the brain providers", otherwise: "change where the brains of their spaces run" },
  )
  // oxlint-disable-next-line ren/no-comments -- Nobody can open an archived space or hurry an erase, so these never stop the start. The rows stay, and Ren erases these messages when it has the platform again.
  const erases = Database.Schema.brain_erase
  yield* report(
    yield* database.db
      .select({ provider: erases.provider, brains: count() })
      .from(erases)
      .where(BrainErase.isWaiting)
      .groupBy(erases.provider)
      .pipe(Effect.orDie),
    (brains) => `${brains} deleted or stopped ${brains === 1 ? "brain" : "brains"}`,
  )
  yield* report(
    yield* database.db
      .select({ provider: machines.provider, brains: count() })
      .from(machines)
      .innerJoin(spaces, eq(spaces.id, machines.space_id))
      .where(and(isAtPlatform, isNotNull(spaces.archived_at)))
      .groupBy(machines.provider)
      .pipe(Effect.orDie),
    (brains) => `${brains} ${brains === 1 ? "brain" : "brains"} of archived spaces`,
  )
  yield* check(
    yield* database.db
      .selectDistinct({ provider: spaces.brain_provider })
      .from(spaces)
      .where(isNull(spaces.archived_at))
      .pipe(Effect.orDie),
    brains,
    { who: "Spaces name the brain providers", otherwise: "pick another one in these spaces" },
  )
  yield* check(yield* running("hand"), hands, {
    who: "Hands run on the providers",
    otherwise: "shut these spaces down",
  })
  yield* check(
    yield* database.db
      .selectDistinct({ provider: templates.provider })
      .from(templates)
      .where(isNull(templates.archived_at))
      .pipe(Effect.orDie),
    hands,
    { who: "Environment templates name the providers", otherwise: "archive these templates" },
  )
  yield* BrainPlace.settle
})
