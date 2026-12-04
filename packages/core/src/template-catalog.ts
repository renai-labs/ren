export * as TemplateCatalog from "./template-catalog.js"

import { Template } from "@ren/schema/template"
import { Config, Context, Effect, Layer, Option, Schema, Struct } from "effect"
import { Primitive } from "./primitive.js"

export interface Interface {
  readonly list: () => Effect.Effect<ReadonlyArray<Template.Summary>, Primitive.Conflict>
  readonly get: (slug: string) => Effect.Effect<Template.Entry, Primitive.NotFound | Primitive.Conflict>
}
export class Service extends Context.Service<Service, Interface>()("@ren/core/TemplateCatalog") {}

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
    const load = Effect.tryPromise({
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
