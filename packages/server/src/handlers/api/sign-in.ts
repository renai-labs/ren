import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Auth } from "../../auth.js"

export const SignInHandler = HttpApiBuilder.group(Api, "sign-in", (handlers) =>
  Effect.gen(function* () {
    const auth = yield* Auth.Service
    return handlers.handle("sign-in-provider.list", () => Effect.succeed({ items: auth.signInProviders }))
  }),
)
