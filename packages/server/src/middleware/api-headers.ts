import { ApiVersion } from "@ren/protocol/api-version"
import { Config, Effect, Option } from "effect"
import { HttpEffect, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"

export const ApiHeaders = HttpRouter.middleware(
  Effect.gen(function* () {
    const limit = yield* Config.option(Config.Int("RATE_LIMIT"))
    const headers = {
      [ApiVersion.header]: ApiVersion.current,
      ...(Option.isSome(limit) ? { "RateLimit-Policy": `"ip";q=${limit.value};w=300` } : {}),
    }
    return (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const requested = request.headers[ApiVersion.header.toLowerCase()]
        const operation =
          (requested ?? ApiVersion.current) === ApiVersion.current
            ? httpEffect
            : Effect.succeed(
                HttpServerResponse.jsonUnsafe(
                  {
                    type: "about:blank",
                    title: "Bad Request",
                    status: 400,
                    detail: `${ApiVersion.header} ${JSON.stringify(requested)} is not served. This API serves version ${ApiVersion.current}.`,
                    code: "unsupported_api_version",
                    resolution: `Send ${ApiVersion.header}: ${ApiVersion.current}, or leave the header out.`,
                  },
                  { status: 400, contentType: "application/problem+json" },
                ),
              )
        return yield* HttpEffect.withPreResponseHandler(operation, (_request, response) => {
          const vary = response.headers.vary?.split(/\s*,\s*/u).filter(Boolean) ?? []
          if (!vary.some((name) => name === "*" || name.toLowerCase() === ApiVersion.header.toLowerCase())) {
            vary.push(ApiVersion.header)
          }
          return Effect.succeed(HttpServerResponse.setHeaders(response, { ...headers, vary: vary.join(", ") }))
        })
      })
  }),
).layer
