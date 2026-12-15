import { CurrentHost, RenHostApi } from "@ren/host-api/ren-host-api"
import { Brains } from "@ren/core/brains"
import { Effect, Struct } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { RenMcp } from "../../ren-mcp.js"

export const HostPullHandler = HttpApiBuilder.group(RenHostApi, "pull", (handlers) =>
  Effect.gen(function* () {
    const brain = yield* Brains.Service
    return handlers.handle("pull", (request) =>
      Effect.gen(function* () {
        const host = yield* CurrentHost
        const reply = yield* brain.pull(host, request.payload)
        return request.payload.includeTools ? Struct.assign(reply, { renTools: RenMcp.catalog }) : reply
      }),
    )
  }),
)
