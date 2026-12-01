import { GitHubLinks } from "@ren/core/github-links"
import { ConflictError, ForbiddenError, InvalidRequestError } from "@ren/protocol/errors"
import { CurrentSession, CurrentUser } from "@ren/protocol/middleware/authentication"
import { Effect, Option } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Auth } from "../../auth.js"
import { Primitive } from "../../primitive.js"

const caller = Effect.gen(function* () {
  const user = yield* CurrentUser
  const session = yield* CurrentSession
  return { userId: user.id, sessionId: session.session.id, authenticatedAt: session.session.authenticatedAt }
})

const notRecent = (error: GitHubLinks.NotRecent) => Effect.fail(new ForbiddenError({ message: error.message }))

export const GitHubAccountHandler = HttpApiBuilder.group(Api, "github-account", (handlers) =>
  Effect.gen(function* () {
    const links = yield* GitHubLinks.Service
    const auth = yield* Auth.Service
    return handlers
      .handle("github-account.get", () => Effect.flatMap(caller, links.status))
      .handle("github-account.link", () =>
        Effect.gen(function* () {
          const session = yield* CurrentSession
          const request = yield* HttpServerRequest.HttpServerRequest
          const membership = yield* auth.getActiveMembership(session, new Headers(request.headers))
          if (Option.isNone(membership))
            return yield* new ForbiddenError({ message: "Join or create an organization to continue." })
          return yield* links.start(yield* caller, membership.value.organization.id)
        }).pipe(
          Effect.catchTags({
            "GitHubLinks.NotRecent": notRecent,
            "GitHubLinks.Unavailable": (error) => Effect.fail(new InvalidRequestError({ message: error.message })),
            "GitHubAccounts.Conflict": (error) => Effect.fail(new ConflictError({ message: error.message })),
          }),
        ),
      )
      .handle("github-account.unlink", () =>
        Effect.flatMap(caller, links.unlink).pipe(
          Effect.catchTags({
            "GitHubLinks.NotRecent": notRecent,
            "GitHubLinks.LastSignIn": (error) => Effect.fail(new ConflictError({ message: error.message })),
          }),
        ),
      )
  }),
)

export const GitHubMemberHandler = HttpApiBuilder.group(Api, "github-member", (handlers) =>
  Effect.gen(function* () {
    const links = yield* GitHubLinks.Service
    return handlers.handle("github-member.list", (request) =>
      Effect.flatMap(Primitive.currentActor, (actor) => links.members(actor, request.query)).pipe(
        Effect.catchTag("Primitive.Forbidden", Primitive.forbidden),
      ),
    )
  }),
)
