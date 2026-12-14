import { Auth } from "@ren/schema/auth"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { Exposure } from "../exposure.js"
import { Primitive } from "../primitive.js"

export const SignInGroup = HttpApiGroup.make("sign-in")
  .add(
    Primitive.described(
      HttpApiEndpoint.get("sign-in-provider.list", "/sign-in-providers", {
        success: Auth.SignInProviders,
      }),
      "List sign-in providers",
      "Return the accounts that a person can sign in with on this Ren server, besides email.",
    ),
  )
  .annotate(Exposure, "internal")
  .annotateMerge(OpenApi.annotations({ title: "sign-in" }))
