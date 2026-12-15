export * as BrainPush from "./brain-push.js"

import { PgClient } from "@effect/sql-pg"
import { Database } from "@ren/db/database"
import { Postgres } from "@ren/db/postgres"
import { Auth } from "@ren/schema/auth"
import { Space } from "@ren/schema/space"
import { eq } from "drizzle-orm"
import { Duration, Effect, Layer, Queue, Schedule } from "effect"
import { BrainHost } from "./brain-host.js"
import { Hands } from "./hands.js"
import { ModelLists } from "./model-lists.js"

export const channel = Postgres.brainsChannel

// oxlint-disable-next-line ren/no-comments -- A push storm reaches at most this many brains at a time.
const parallel = 16

// oxlint-disable-next-line ren/no-comments -- Each server instance listens on ren_brains and tells every brain of a notified scope to pull, and sends the awake machines of its spaces their host lists. Notifications that arrive together are handled once per scope. A lost connection listens again; a notification during the gap is lost, and the brain's timed pull brings the change.
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const pg = yield* PgClient.PgClient
    const database = yield* Database.Service
    const host = yield* BrainHost.Service
    const environments = yield* Hands.Service
    const models = yield* ModelLists.Service
    const brains = Database.Schema.brain
    const idsOf = (scope: string) => {
      const query = database.db.select({ id: brains.id, spaceId: brains.space_id }).from(brains)
      if (scope === "all") return query
      const separator = scope.indexOf(":")
      const kind = scope.slice(0, separator)
      const id = scope.slice(separator + 1)
      if (kind === "space") return query.where(eq(brains.space_id, Space.ID.make(id)))
      if (kind === "org") {
        const organizationId = Auth.OrganizationID.make(id)
        return models
          .invalidate(organizationId)
          .pipe(Effect.andThen(query.where(eq(brains.organization_id, organizationId))))
      }
      return Effect.succeed([])
    }
    const push = Effect.fnUntraced(function* (scopes: ReadonlySet<string>) {
      const rows = (yield* Effect.forEach(scopes, (scope) => idsOf(scope).pipe(Effect.orDie))).flat()
      yield* Effect.forEach(
        new Set(rows.map((row) => row.id)),
        (brainId) => Effect.andThen(host.notify(brainId), host.refreshNetwork(brainId)),
        { concurrency: parallel, discard: true },
      )
      yield* Effect.forEach(new Set(rows.map((row) => row.spaceId)), environments.refreshNetworks, {
        concurrency: parallel,
        discard: true,
      })
    })
    yield* Effect.scoped(
      Effect.gen(function* () {
        const notifications = yield* pg.listen(channel)
        yield* Effect.logInfo(`Listening on ${channel}`)
        yield* Queue.takeAll(notifications).pipe(
          Effect.flatMap((all) => push(new Set(all.map((notification) => notification.payload)))),
          Effect.forever,
        )
      }),
    ).pipe(
      Effect.tapError((error) => Effect.logWarning(`The ${channel} listener stopped; it listens again`, error)),
      Effect.retry(Schedule.spaced(Duration.seconds(1))),
      Effect.withErrorReporting,
      Effect.forkScoped,
    )
  }),
)
