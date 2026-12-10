import { Provider } from "@ren/schema/provider"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ConflictError, ForbiddenError, InvalidRequestError, NotFoundError, UnavailableError } from "../errors.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"
import { Primitive } from "../primitive.js"

const errors = [NotFoundError, ForbiddenError, ConflictError, InvalidRequestError, UnavailableError]

const ProviderParams = { id: Schema.NonEmptyString }

export const ProviderGroup = HttpApiGroup.make("provider")
  .add(
    Primitive.described(
      HttpApiEndpoint.get("provider.list", "/providers", { success: Provider.Page, error: errors }),
      "List the organization’s providers",
      "The built-in providers, the providers the organization added, and every provider it can add, with its model count. Every member reads it.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.patch("provider.update", "/providers/:id", {
        params: ProviderParams,
        payload: Provider.UpdateInput,
        success: HttpApiSchema.NoContent,
        error: errors,
      }),
      "Turn a provider on or off, or change its method",
      "Change one provider. Off removes the provider’s models from pickers at the next push. Only admins and owners.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.put("provider.key.save", "/providers/:id/key", {
        params: ProviderParams,
        payload: Provider.KeyInput,
        success: HttpApiSchema.NoContent,
        error: errors,
      }),
      "Save a provider key",
      "Store the fields in the provider’s inference service as given; it keeps the last 4 characters. Ren never stores or logs the key. A wrong key fails at its first call. Only admins and owners.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.delete("provider.key.remove", "/providers/:id/key", {
        params: ProviderParams,
        success: HttpApiSchema.NoContent,
        error: errors,
      }),
      "Remove a provider key",
      "Remove the key from the provider’s inference service. The provider’s models leave pickers at the next push. Only admins and owners.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.get("provider.models.list", "/providers/:id/models", {
        params: ProviderParams,
        success: Provider.ModelList,
        error: errors,
      }),
      "List a provider’s models",
      "Each of the provider’s models with its price per 1M tokens, whether it is free, and whether it is on. A new model is always on.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.patch("provider.models.update", "/providers/:id/models", {
        params: ProviderParams,
        payload: Provider.ModelListInput,
        success: HttpApiSchema.NoContent,
        error: errors,
      }),
      "Turn a provider’s models on or off",
      "Switch the listed models on or off; the others keep their state. A model that is off leaves pickers at the next push. A subscription’s models come from its plan and cannot be switched (409). Only admins and owners.",
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
