import { Database } from "@ren/db/database"
import { Postgres } from "@ren/db/postgres"
import { Effect, Layer } from "effect"
import { RenFiles } from "../src/settings/ren-files.js"
import { RenSettings } from "../src/settings/ren.js"

const program = Effect.gen(function* () {
  const database = yield* Database.Service
  const defaults = yield* RenFiles.read({ settingsFile: Bun.argv.at(2) })
  yield* database.transaction((transaction) => RenSettings.apply(transaction, defaults))
  yield* Effect.log(
    `Wrote the Ren settings, ${defaults.agents.length} agents and ${Object.keys(defaults.skills ?? {}).length} skills. Sessions apply them at their next turn.`,
  )
})

await Effect.runPromise(program.pipe(Effect.provide(Database.layer.pipe(Layer.provide(Postgres.layer)))))
