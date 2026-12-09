export * as People from "./people.js"

import { Database } from "@ren/db/database"
import type { Auth } from "@ren/schema/auth"
import { eq } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"

export interface Interface {
  readonly setTimeZone: (userId: Auth.UserID, timeZone: string | null) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@ren/core/People") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    return Service.of({
      setTimeZone: Effect.fn("People.setTimeZone")(function* (userId: Auth.UserID, timeZone: string | null) {
        yield* database.db
          .update(Database.Schema.user)
          .set({ timeZone, updatedAt: new Date() })
          .where(eq(Database.Schema.user.id, userId))
          .pipe(Effect.orDie)
      }),
    })
  }),
)
