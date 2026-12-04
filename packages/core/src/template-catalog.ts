export * as TemplateCatalog from "./template-catalog.js"

import { Database } from "@ren/db/database"
import { Template } from "@ren/schema/template"
import { and, inArray, isNull } from "drizzle-orm"
import { Config, Context, Duration, Effect, Exit, Layer, Option, Schema, Struct } from "effect"
import { AppQueries } from "./app/queries.js"
import { Primitive } from "./primitive.js"

export interface Interface {
  readonly list: () => Effect.Effect<ReadonlyArray<Template.Summary>, Primitive.Conflict>
  readonly get: (slug: string) => Effect.Effect<Template.Entry, Primitive.NotFound | Primitive.Conflict>
}
export class Service extends Context.Service<Service, Interface>()("@ren/core/TemplateCatalog") {}

export const appsOf = Effect.fnUntraced(function* (slugs: ReadonlyArray<string>) {
  if (!slugs.length) return []
  const app = Database.Schema.app
  const rows = yield* (yield* Database.Service).transaction((tx) =>
    tx
      .select({
        slug: app.slug,
        name: app.name,
        icon: app.icon,
        mcps: app.mcps,
        requiredCredentials: app.required_credentials,
      })
      .from(app)
      .where(
        and(inArray(app.slug, [...slugs]), isNull(app.organization_id), isNull(app.archived_at), AppQueries.isListed),
      ),
  )
  const bySlug = new Map(rows.map((row) => [row.slug, row]))
  return slugs.flatMap((slug): ReadonlyArray<Template.UsedApp> => {
    const row = bySlug.get(slug)
    if (!row) return []
    const mcps = Object.values(row.mcps)
    const selfServe = !row.requiredCredentials.length && mcps.every((mcp) => mcp.transport.type === "managed")
    const used = { slug, name: row.name, icon: row.icon ?? null }
    if (!selfServe) return [{ ...used, access: "sign-in" }]
    return [{ ...used, access: mcps.length ? "credits" : "none" }]
  })
})

const decode = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ templates: Schema.Array(Schema.Unknown) })),
)
const decodeEntry = Schema.decodeUnknownOption(Template.Entry)
const unavailable = new Primitive.Conflict({ message: "The template catalog could not be read. Try again." })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const url = yield* Config.String("REN_TEMPLATE_CATALOG_URL").pipe(
      Config.withDefault("https://cdn.useren.ai/templates/catalog.json"),
    )
    const fresh = yield* Config.Duration("REN_TEMPLATE_CATALOG_TTL").pipe(Config.withDefault(Duration.seconds(60)))
    const load = yield* Effect.tryPromise({
      try: async (signal) => {
        const response = await fetch(url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
          redirect: "error",
        })
        if (!response.ok || !response.body) throw new Error("Catalog request failed")
        const reader = response.body.getReader()
        const decoder = new TextDecoder("utf-8", { fatal: true })
        let bytes = 0
        let result = ""
        try {
          for (;;) {
            const piece = await reader.read()
            if (piece.done) break
            bytes += piece.value.length
            if (bytes > 2 * 1024 * 1024) throw new Error("Catalog is too large")
            result += decoder.decode(piece.value, { stream: true })
          }
          return result + decoder.decode()
        } finally {
          await reader.cancel()
        }
      },
      catch: () => unavailable,
    }).pipe(
      Effect.flatMap((body) => decode(body).pipe(Effect.mapError(() => unavailable))),
      Effect.flatMap((batch) =>
        Effect.gen(function* () {
          const read = batch.templates.map((raw) => decodeEntry(raw, { onExcessProperty: "error" }))
          const skipped = read.filter(Option.isNone).length
          if (skipped) yield* Effect.logWarning("Skipped template catalog entries that Ren cannot read", { skipped })
          const entries = read.filter(Option.isSome).map((entry) => entry.value)
          return {
            templates: entries.filter(
              (entry, index) => entries.findIndex((other) => other.slug === entry.slug) === index,
            ),
          }
        }),
      ),
      Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? fresh : Duration.zero)),
    )
    return Service.of({
      list: () => load.pipe(Effect.map((batch) => batch.templates.map((entry) => Struct.omit(entry, ["fragment"])))),
      get: (slug) =>
        load.pipe(
          Effect.flatMap((batch) => {
            const found = batch.templates.find((entry) => entry.slug === slug)
            return found
              ? Effect.succeed(found)
              : Effect.fail(new Primitive.NotFound({ message: "Template not found." }))
          }),
        ),
    })
  }),
)
