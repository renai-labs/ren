import { RenInference } from "@ren/schema/ren-inference"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { ConflictError, ForbiddenError, InvalidRequestError, NotFoundError, UnavailableError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"
import { Primitive } from "../primitive.js"

const errors = [NotFoundError, ForbiddenError, InvalidRequestError, ConflictError, UnavailableError]

export const RenInferenceGroup = HttpApiGroup.make("ren-inference")
  .add(
    Primitive.described(
      HttpApiEndpoint.post("ren-inference.signIn.start", "/ren-inference/sign-in", {
        payload: RenInference.SignInInput,
        success: RenInference.SignIn,
        error: errors,
      }),
      "Start signing in with a subscription",
      "Return the vendor’s sign-in address. The member opens it in a new tab, signs in, and pastes what the vendor shows to `ren-inference.signIn.complete`. Any member connects their own subscription.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.post("ren-inference.signIn.complete", "/ren-inference/sign-in/:id", {
        params: Schema.Struct({ id: Schema.String }),
        payload: RenInference.SignInCode,
        success: HttpApiSchema.NoContent,
        error: errors,
      }),
      "Finish signing in with a subscription",
      "Store the member’s subscription from what the vendor’s sign-in showed, such as a code or the address it ended on. Only the member who started the sign-in can finish it.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.get("ren-inference.connection.list", "/ren-inference/connections", {
        success: Schema.Array(RenInference.Connection),
        error: errors,
      }),
      "List provider connections",
      "List the organization’s provider connections, with display data and each seat’s usage limits.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.patch("ren-inference.connection.rename", "/ren-inference/connections/:id", {
        params: { id: Schema.String },
        payload: RenInference.RenameInput,
        success: RenInference.Connection,
        error: errors,
      }),
      "Rename a provider connection",
      "Change the label of one connection. Only the member who connected it, admins and owners rename (`canManage`).",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.delete("ren-inference.connection.remove", "/ren-inference/connections/:id", {
        params: { id: Schema.String },
        success: HttpApiSchema.NoContent,
        error: errors,
      }),
      "Remove a provider connection",
      "Remove one connection. New requests stop using it at once. Only the member who connected it, admins and owners remove (`canManage`).",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.get("ren-inference.key.list", "/ren-inference/keys", {
        success: RenInference.KeyList,
        error: errors,
      }),
      "List inference keys",
      "List the inference keys that the caller may see, newest first: owners and admins see every key of the organization, members see their own.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.get("ren-inference.key.usage", "/ren-inference/keys/usage", {
        query: Schema.Struct({ period: RenInference.Period }),
        success: Schema.Array(RenInference.KeyUsage),
        error: errors,
      }),
      "Read inference key usage",
      "Return the calls, tokens and charges of each key that the caller may see and that has calls in the period.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.post("ren-inference.key.create", "/ren-inference/keys", {
        payload: RenInference.CreateKeyInput,
        success: RenInference.CreatedKey,
        error: errors,
      }),
      "Create an inference key",
      "Create a key for the caller and return its secret and the base URL. Any member creates keys.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.delete("ren-inference.key.revoke", "/ren-inference/keys/:id", {
        params: { id: Schema.String },
        success: HttpApiSchema.NoContent,
        error: errors,
      }),
      "Revoke an inference key",
      "Revoke one key. Calls with it stop at once. Members revoke their own keys; owners and admins revoke any key. Revoking a revoked or expired key succeeds.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.get("ren-inference.key.secret", "/ren-inference/keys/:id/secret", {
        params: { id: Schema.String },
        success: RenInference.KeySecret,
        error: errors,
      }),
      "Read an inference key",
      "Return the secret of one of the caller’s own active keys and the base URL. Only the owner reads a secret.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.post("ren-inference.harness-plan", "/ren-inference/harness-plans", {
        payload: RenInference.HarnessPlanInput,
        success: RenInference.HarnessPlan,
        error: errors,
      }),
      "Plan a harness setup",
      "Return the config edits that point a harness at Ren’s models, from the organization’s live model list. The plan holds `${REN_INFERENCE_KEY}` where the key goes.",
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "ren-inference" }))
