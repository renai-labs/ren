import { ApiVersion } from "@ren/protocol/api-version"
import { Config, Effect, Option } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"

export const ApiHeaders = HttpRouter.middleware(
  Effect.gen(function* () {
    const limit = yield* Config.option(Config.Int("RATE_LIMIT"))
    const policy = Option.map(limit, (requests) => `"ip";q=${requests};w=300`)
    return (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const requested = request.headers[ApiVersion.header.toLowerCase()]
        const response =
          !requested || requested === ApiVersion.current
            ? yield* httpEffect
            : HttpServerResponse.jsonUnsafe(
                {
                  type: "about:blank",
                  title: "Bad Request",
                  status: 400,
                  detail: `${ApiVersion.header} ${requested} is not served. This API serves version ${ApiVersion.current}.`,
                  code: "unsupported_api_version",
                  resolution: `Send ${ApiVersion.header}: ${ApiVersion.current}, or leave the header out.`,
                },
                { status: 400, contentType: "application/problem+json" },
              )
        const path = new URL(request.url, "http://localhost").pathname
        const limited = Option.isSome(policy) && path !== "/mcp" && !path.startsWith("/host/")
        return HttpServerResponse.setHeaders(response, {
          [ApiVersion.header]: ApiVersion.current,
          ...(limited ? { "RateLimit-Policy": policy.value } : {}),
        })
      })
  }),
  { global: true },
)
