export * as TemplateCatalog from "./template-catalog.js"

import { Database } from "@ren/db/database"
import { Template } from "@ren/schema/template"
import { and, inArray, isNull } from "drizzle-orm"
import { Config, Context, Duration, Effect, Exit, Layer, Option, Schema, Struct } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { AppQueries } from "./app/queries.js"
import { Primitive } from "./primitive.js"

export interface Interface {
  readonly list: () => Effect.Effect<ReadonlyArray<Template.Summary>, Primitive.Conflict>
  readonly get: (slug: string) => Effect.Effect<Template.Entry, Primitive.NotFound | Primitive.Conflict>
  readonly detail: (slug: string) => Effect.Effect<Template.Detail, Primitive.NotFound | Primitive.Conflict>
}
export class Service extends Context.Service<Service, Interface>()("@ren/core/TemplateCatalog") {}

export const listedApps = Effect.fnUntraced(function* (
  client: Pick<Database.Transaction, "select">,
  slugs: ReadonlyArray<string>,
) {
  if (!slugs.length) return []
  const app = Database.Schema.app
  const rows = yield* client
    .select({
      id: app.id,
      slug: app.slug,
      name: app.name,
      icon: app.icon,
      revision: app.revision,
      webhooks: app.webhooks,
      mcps: app.mcps,
      requiredCredentials: app.required_credentials,
    })
    .from(app)
    .where(
      and(inArray(app.slug, [...slugs]), isNull(app.organization_id), isNull(app.archived_at), AppQueries.isListed),
    )
  const bySlug = new Map(rows.map((row) => [row.slug, row]))
  return slugs.flatMap(
    (slug): ReadonlyArray<Template.UsedApp & Pick<(typeof rows)[number], "id" | "revision" | "webhooks">> => {
      const row = bySlug.get(slug)
      if (!row) return []
      const mcps = Object.values(row.mcps)
      const used = {
        id: row.id,
        slug,
        name: row.name,
        icon: row.icon ?? null,
        revision: row.revision,
        webhooks: row.webhooks,
      }
      if (row.requiredCredentials.length) return [{ ...used, access: "sign-in" }]
      if (mcps.some((mcp) => mcp.transport.type === "managed")) return [{ ...used, access: "credits" }]
      return [{ ...used, access: mcps.length ? "sign-in" : "none" }]
    },
  )
})

export const appsOf = (database: Database.Interface, slugs: ReadonlyArray<string>) =>
  database
    .transaction((tx) =>
      listedApps(
        tx,
        slugs.filter((slug) => slug !== "github"),
      ),
    )
    .pipe(
      Effect.map((apps) => apps.map((app): Template.UsedApp => Struct.pick(app, ["slug", "name", "icon", "access"]))),
    )

const decode = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ templates: Schema.Array(Schema.Unknown) })),
)
const decodeEntry = Schema.decodeUnknownOption(Template.Entry)
const unavailable = new Primitive.Conflict({ message: "The template catalog could not be read. Try again." })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const url = yield* Config.String("REN_TEMPLATE_CATALOG_URL").pipe(
      Config.withDefault("https://cdn.useren.ai/templates/catalog.json"),
    )
    const fresh = yield* Config.Duration("REN_TEMPLATE_CATALOG_TTL").pipe(Config.withDefault(Duration.seconds(60)))
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
    const load = yield* client.get(url).pipe(
      Effect.flatMap((response) => response.arrayBuffer),
      Effect.filterOrFail(
        (body) => body.byteLength <= 2 * 1024 * 1024,
        () => unavailable,
      ),
      Effect.timeout("5 seconds"),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.mapError(() => unavailable),
      Effect.flatMap((body) => decode(new TextDecoder().decode(body)).pipe(Effect.mapError(() => unavailable))),
      Effect.flatMap((batch) =>
        Effect.gen(function* () {
          const read = batch.templates.map((raw) => decodeEntry(raw, { onExcessProperty: "error" }))
          const skipped = read.filter(Option.isNone).length
          if (skipped) yield* Effect.logWarning("Skipped template catalog entries that Ren cannot read", { skipped })
          const entries = read.filter(Option.isSome).map((entry) => entry.value)
          return {
            templates: [...Map.groupBy(entries, (entry) => entry.slug).values()].flatMap((group) => group.slice(0, 1)),
          }
        }),
      ),
      Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? fresh : Duration.zero)),
    )
    const get = (slug: string) =>
      load.pipe(
        Effect.flatMap((batch) => {
          const found = batch.templates.find((entry) => entry.slug === slug)
          return found ? Effect.succeed(found) : Effect.fail(new Primitive.NotFound({ message: "Template not found." }))
        }),
      )
    return Service.of({
      list: () =>
        load.pipe(
          Effect.map((batch) =>
            batch.templates
              .map((entry) => Struct.omit(entry, ["fragment"]))
              .toSorted((a, b) => a.slug.localeCompare(b.slug)),
          ),
        ),
      get,
      detail: (slug) =>
        get(slug).pipe(
          Effect.flatMap((entry) => {
            const slugs = new Set([
              ...(entry.fragment.uses.apps ?? []),
              ...Object.values(entry.fragment.webhooks).flatMap((hook) => ("app" in hook ? [hook.app] : [])),
              ...Object.keys(entry.listing.worksWith ?? {}),
            ])
            return Effect.map(appsOf(database, [...slugs]), (apps) => ({
              ...Struct.omit(entry, ["fragment"]),
              fragment: Schema.decodeUnknownSync(Schema.JsonObject)(
                Schema.encodeSync(Template.Fragment)(entry.fragment),
              ),
              apps,
            }))
          }),
        ),
    })
  }),
)
