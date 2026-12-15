export * as OpenCodeRenTools from "./ren-tools.js"

import { HostMcp } from "@ren/host-api/host-mcp"
import { Cache, Context, Duration, Effect, Exit, Layer, Option, Schema } from "effect"
import { McpClient, McpProtocol, McpSchema } from "effect/ai"
import { FetchHttpClient, HttpClient } from "effect/http"
import { RenAddress } from "../../ren-address.js"

const protocol = McpProtocol.v2026_07_28
const answerWithin = Duration.seconds(30)
const keepFor = Duration.minutes(5)
type Headers = Readonly<Record<string, string>>
class DiscoveryHeaders extends Context.Service<DiscoveryHeaders, Headers>()("@ren/cell/DiscoveryHeaders") {}

class Unavailable extends Schema.TaggedError<Unavailable>()("OpenCodeRenTools.Unavailable", {
  message: Schema.String,
}) {}

export interface Interface {
  readonly seed: (listing: HostMcp.Catalog) => Effect.Effect<void>
  readonly cached: Effect.Effect<Option.Option<HostMcp.Catalog>>
  readonly load: (headers: Headers) => Effect.Effect<HostMcp.Catalog, Unavailable>
  readonly call: (
    headers: Headers,
    tool: McpSchema.Tool,
    args: unknown,
  ) => Effect.Effect<McpSchema.CallToolResult, Unavailable>
}

export const make = Effect.fnUntraced(function* (address: Effect.Effect<Option.Option<string>>) {
  const http = yield* HttpClient.HttpClient.pipe(Effect.provide(FetchHttpClient.layer))
  const transport = Effect.fnUntraced(function* (headers: Headers) {
    const url = yield* address
    if (Option.isNone(url)) return yield* new Unavailable({ message: "The brain has no address for Ren" })
    return yield* McpClient.http({
      url: `${url.value.replace(/\/$/u, "")}${HostMcp.path}`,
      protocol,
      headers,
    }).pipe(Effect.provideService(HttpClient.HttpClient, http))
  })
  const unavailable = (error: { readonly message: string }) => new Unavailable({ message: error.message })
  const discover = Effect.gen(function* () {
    const connection = yield* transport(yield* DiscoveryHeaders)
    const client = yield* McpClient.make({ name: "ren", version: "1" }).pipe(
      Effect.provideService(McpClient.Transport, connection),
    )
    return { tools: yield* client.listTools(), instructions: client.instructions ?? "" }
  }).pipe(Effect.scoped, Effect.timeout(answerWithin), Effect.mapError(unavailable))
  const catalogs = yield* Cache.makeWith((_key: string) => discover, {
    capacity: 1,
    requireServicesAt: "lookup",
    timeToLive: (exit) => (Exit.isSuccess(exit) ? keepFor : Duration.zero),
  })
  return {
    cached: Cache.getSuccess(catalogs, HostMcp.path),
    seed: (listing) => Cache.set(catalogs, HostMcp.path, listing),
    load: (headers) => Cache.get(catalogs, HostMcp.path).pipe(Effect.provideService(DiscoveryHeaders, headers)),
    // oxlint-disable-next-line ren/no-comments -- A stateless call uses the pulled tool and the current speaker's headers without another discovery handshake.
    call: (headers, tool, args) =>
      Effect.gen(function* () {
        const connection = yield* transport(headers)
        const response = yield* connection.request(
          {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: tool.name,
              arguments: args ?? {},
              _meta: {
                "io.modelcontextprotocol/protocolVersion": protocol.protocolVersion,
                "io.modelcontextprotocol/clientCapabilities": {},
              },
            },
          },
          tool,
        )
        if (response.error) return yield* new Unavailable({ message: response.error.message })
        return yield* Schema.decodeUnknownEffect(McpSchema.CallToolResult)(response.result)
      }).pipe(Effect.scoped, Effect.timeout(answerWithin), Effect.mapError(unavailable)),
  } satisfies Interface
})

export class Service extends Context.Service<Service, Interface>()("@ren/cell/OpenCodeRenTools") {}

export const layer = Layer.effect(
  Service,
  Effect.flatMap(RenAddress.Service, (address) => make(address.current)),
)
