import { Health } from "@ren/schema/health"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { Exposure } from "../exposure.js"
import { Mcp } from "../mcp.js"
import { Primitive } from "../primitive.js"

export const HealthGroup = HttpApiGroup.make("health")
  .add(
    Primitive.described(
      HttpApiEndpoint.get("health.get", "/health", {
        success: Health.Info,
      }),
      "Get server health",
      "Return the server status and version.",
    ).annotate(Mcp.Hidden, "Server status for load balancers; no use to an agent."),
  )
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "health" }))
