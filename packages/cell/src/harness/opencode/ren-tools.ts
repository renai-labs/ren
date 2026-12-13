export * as OpenCodeRenTools from "./ren-tools.js"

import { HostMcp } from "@ren/host-api/host-mcp"
import { Clock, Context, Deferred, Duration, Effect, Layer, Option, Ref, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { RenAddress } from "../../ren-address.js"

const protocol = "2026-07-28"

// oxlint-disable-next-line ren/no-comments -- Ren's tools are the same for every chat of a brain and change only with a Ren deploy, so one listing serves every chat for a while.
const keepFor = Duration.minutes(5)

const answerWithin = Duration.seconds(30)

export type Tool = HostMcp.Tool

const Listed = Schema.Struct({ result: Schema.Struct({ tools: Schema.Array(HostMcp.Tool) }) })

const Discovered = Schema.Struct({ result: Schema.Struct({ instructions: Schema.optional(Schema.String) }) })

const Content = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  data: Schema.optional(Schema.String),
  mimeType: Schema.optional(Schema.String),
})

const Called = Schema.Struct({
  result: Schema.Struct({
    content: Schema.Array(Content),
    structuredContent: Schema.optional(Schema.Unknown),
    isError: Schema.optional(Schema.Boolean),
  }),
})

export interface Called extends Schema.Schema.Type<typeof Called> {}

const Refused = Schema.Struct({ error: Schema.Struct({ message: Schema.String }) })

export class Unavailable extends Schema.TaggedError<Unavailable>()("OpenCodeRenTools.Unavailable", {
  message: Schema.String,
}) {}

export interface Catalog {
  readonly tools: ReadonlyArray<Tool>
  readonly instructions: Option.Option<string>
}

export interface Interface {
  readonly seed: (listing: HostMcp.Catalog) => Effect.Effect<void>
  // oxlint-disable-next-line ren/no-comments -- The listing this brain holds now, without asking Ren.
  readonly cached: Effect.Effect<Option.Option<Catalog>>
  // oxlint-disable-next-line ren/no-comments -- The listing, asking Ren when this brain holds none or an old one. Concurrent callers share one request.
  readonly load: (headers: Readonly<Record<string, string>>) => Effect.Effect<Catalog, Unavailable>
  readonly call: (
    headers: Readonly<Record<string, string>>,
    name: string,
    args: unknown,
  ) => Effect.Effect<Called["result"], Unavailable>
}

export const make = Effect.fnUntraced(function* (address: Effect.Effect<Option.Option<string>>) {
  const held = yield* Ref.make(Option.none<{ readonly catalog: Catalog; readonly at: number }>())
  const loading = yield* Ref.make(Option.none<Deferred.Deferred<Catalog, Unavailable>>())
  const http = (yield* HttpClient.HttpClient.pipe(Effect.provide(FetchHttpClient.layer))).pipe(
    HttpClient.filterStatusOk,
  )
  const post = (
    headers: Readonly<Record<string, string>>,
    method: string,
    params: Readonly<Record<string, unknown>>,
  ): Effect.Effect<string, Unavailable> =>
    Effect.gen(function* () {
      const url = yield* address
      if (Option.isNone(url)) return yield* new Unavailable({ message: "The brain has no address for Ren" })
      const response = yield* http
        .execute(
          HttpClientRequest.post(`${url.value.replace(/\/$/u, "")}${HostMcp.path}`).pipe(
            HttpClientRequest.setHeaders({
              ...headers,
              accept: "application/json, text/event-stream",
              "mcp-protocol-version": protocol,
              "mcp-method": method,
              ...(typeof params.name === "string" && method === "tools/call" && { "mcp-name": params.name }),
            }),
            HttpClientRequest.bodyJsonUnsafe({
              jsonrpc: "2.0",
              id: 1,
              method,
              params: {
                ...params,
                _meta: {
                  "io.modelcontextprotocol/protocolVersion": protocol,
                  "io.modelcontextprotocol/clientCapabilities": {},
                },
              },
            }),
          ),
        )
        .pipe(
          Effect.timeout(answerWithin),
          Effect.catchTag(["TimeoutError", "HttpClientError"], (error) =>
            Effect.fail(new Unavailable({ message: error.message })),
          ),
        )
      // oxlint-disable-next-line ren/no-comments -- A server may answer one request as a short event stream; the answer is its last data line.
      const text = yield* response.text.pipe(
        Effect.catchTag("HttpClientError", (error) => Effect.fail(new Unavailable({ message: error.message }))),
      )
      const body = text.trimStart().startsWith("{")
        ? text
        : (text
            .split("\n")
            .findLast((line) => line.startsWith("data:"))
            ?.slice(5)
            .trim() ?? "")
      const refused = Schema.decodeUnknownOption(Schema.fromJsonString(Refused))(body)
      if (Option.isSome(refused)) return yield* new Unavailable({ message: refused.value.error.message })
      return body
    })
  const unreadable = (error: { readonly message: string }) =>
    new Unavailable({ message: `Ren answered something unreadable: ${error.message}` })
  const fetchCatalog = (headers: Readonly<Record<string, string>>) =>
    Effect.zipWith(
      post(headers, "tools/list", {}).pipe(
        Effect.flatMap((body) =>
          Schema.decodeUnknownEffect(Schema.fromJsonString(Listed))(body).pipe(Effect.mapError(unreadable)),
        ),
      ),
      post(headers, "server/discover", {}).pipe(
        Effect.flatMap((body) =>
          Schema.decodeUnknownEffect(Schema.fromJsonString(Discovered))(body).pipe(Effect.mapError(unreadable)),
        ),
        Effect.map((found) => Option.fromUndefinedOr(found.result.instructions)),
        Effect.orElseSucceed(() => Option.none<string>()),
      ),
      (listed, instructions): Catalog => ({ tools: listed.result.tools, instructions }),
      { concurrent: true },
    )
  const cached = Effect.map(
    Ref.get(held),
    Option.map((found) => found.catalog),
  )
  const load = (headers: Readonly<Record<string, string>>) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const found = yield* Ref.get(held)
      if (Option.isSome(found) && now - found.value.at < Duration.toMillis(keepFor)) return found.value.catalog
      const waiting = yield* Ref.get(loading)
      if (Option.isSome(waiting)) return yield* Deferred.await(waiting.value)
      const deferred = yield* Deferred.make<Catalog, Unavailable>()
      yield* Ref.set(loading, Option.some(deferred))
      const result = yield* fetchCatalog(headers).pipe(
        Effect.tap((catalog) => Ref.set(held, Option.some({ catalog, at: now }))),
        Effect.exit,
      )
      yield* Ref.set(loading, Option.none())
      yield* Deferred.done(deferred, result)
      return yield* result
    })
  const call = (headers: Readonly<Record<string, string>>, name: string, args: unknown) =>
    post(headers, "tools/call", { name, arguments: args ?? {} }).pipe(
      Effect.flatMap((body) =>
        Schema.decodeUnknownEffect(Schema.fromJsonString(Called))(body).pipe(Effect.mapError(unreadable)),
      ),
      Effect.map((called) => called.result),
    )
  const seed = Effect.fnUntraced(function* (listing: HostMcp.Catalog) {
    const at = yield* Clock.currentTimeMillis
    const catalog = { tools: listing.tools, instructions: Option.some(listing.instructions) }
    yield* Ref.update(held, (current) => Option.orElse(current, () => Option.some({ catalog, at })))
  })
  return { cached, load, call, seed } satisfies Interface
})

export class Service extends Context.Service<Service, Interface>()("@ren/cell/OpenCodeRenTools") {}

export const layer = Layer.effect(
  Service,
  Effect.flatMap(RenAddress.Service, (address) => make(address.current)),
)
