import { STATUS_CODES } from "node:http"
import { Effect } from "effect"
import { HttpBody, HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http"

const RESOLUTIONS: Record<number, string> = {
  400: "Check the path, query and body against the OpenAPI document at /openapi.json.",
  401: "Send a valid OAuth access token in the Authorization header.",
  403: "Use a token for a person whose role allows this operation.",
  404: "Check the method and path against the OpenAPI document at /openapi.json.",
  411: "Send the body with a Content-Length header instead of chunked transfer encoding.",
  413: "Send a smaller body.",
  503: "Try again in a few seconds.",
}

const problem = (request: HttpServerRequest.HttpServerRequest, response: HttpServerResponse.HttpServerResponse) => {
  if (response.status < 400 || response.body._tag !== "Empty" || request.method === "HEAD") return response
  const title = STATUS_CODES[response.status] ?? "Error"
  const path = new URL(request.url, "http://localhost").pathname
  return HttpServerResponse.setBody(
    response,
    HttpBody.jsonUnsafe(
      {
        type: "about:blank",
        title,
        status: response.status,
        detail:
          response.status === 404
            ? `No operation matches ${request.method} ${path}.`
            : `${request.method} ${path} failed with ${response.status} ${title}.`,
        code: title.toLowerCase().replaceAll(/[^a-z]+/g, "_"),
        resolution: RESOLUTIONS[response.status] ?? "Check the request against the OpenAPI document at /openapi.json.",
      },
      "application/problem+json",
    ),
  )
}

export const ProblemDetails = HttpRouter.middleware(
  (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const response = yield* httpEffect.pipe(
        Effect.catchCause((cause) =>
          Effect.flatMap(HttpServerError.causeResponse(cause), ([response]) =>
            response.status >= 500 || response.status === 499 ? Effect.failCause(cause) : Effect.succeed(response),
          ),
        ),
      )
      return problem(request, response)
    }),
  { global: true },
)
