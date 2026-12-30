import { GitHubLinks } from "@ren/core/github-links"
import { ConflictError, ForbiddenError } from "@ren/protocol/errors"
import { CurrentSession, CurrentUser } from "@ren/protocol/middleware/authentication"
import { Effect, Struct } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Auth } from "../../auth.js"
import { Primitive } from "../../primitive.js"

const caller = Effect.gen(function* () {
  const user = yield* CurrentUser
  const session = yield* CurrentSession
  return { userId: user.id, authenticatedAt: session.session.authenticatedAt }
})

export const GitHubAccountHandler = HttpApiBuilder.group(Api, "github-account", (handlers) =>
  Effect.gen(function* () {
    const links = yield* GitHubLinks.Service
    const auth = yield* Auth.Service
    return handlers
      .handle("github-account.get", () =>
        Effect.flatMap(caller, links.status).pipe(
          Effect.map(
            Struct.evolve({
              signInMethods: (methods) =>
                methods.filter(
                  (method) => method === "password" || method === "email" || auth.signInProviders.includes(method),
                ),
            }),
          ),
        ),
      )
      .handle("github-account.unlink", () =>
        Effect.flatMap(caller, links.unlink).pipe(
          Effect.catchTags({
            "GitHubLinks.NotRecent": (error) => Effect.fail(new ForbiddenError({ message: error.message })),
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
