import { Provider } from "@ren/schema/provider"
import { ModelTypes } from "@ren/schema/model-types"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { ConflictError, ForbiddenError, InvalidRequestError, NotFoundError, UnavailableError } from "../errors.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"

const errors = [NotFoundError, ForbiddenError, ConflictError, InvalidRequestError, UnavailableError]

const ProviderParams = { id: Schema.NonEmptyString }

export const ProviderGroup = HttpApiGroup.make("provider")
  .add(
    HttpApiEndpoint.get("provider.list", "/providers", { success: Provider.Page, error: errors }).annotateMerge(
      OpenApi.annotations({
        identifier: "provider.list",
        summary: "List the organization’s providers",
        description:
          "The built-in providers, the providers the organization added, and every provider it can add, with its model count. Every member reads it.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("provider.update", "/providers/:id", {
      params: ProviderParams,
      payload: Provider.UpdateInput,
      success: HttpApiSchema.NoContent,
      error: errors,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "provider.update",
        summary: "Turn a provider on or off, or change its allowed connections",
        description:
          "Change one provider. Off, or a connection that is not allowed, removes its models from pickers at the next push; defaults that use them stop with a reason. Only admins and owners.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("provider.key.save", "/providers/:id/key", {
      params: ProviderParams,
      payload: Provider.KeyInput,
      success: HttpApiSchema.NoContent,
      error: errors,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "provider.key.save",
        summary: "Save a provider key",
        description:
          "Store the fields in the provider’s inference service as given; it keeps the last 4 characters. Ren never stores or logs the key. A wrong key fails at its first call. Only admins and owners.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("provider.key.remove", "/providers/:id/key", {
      params: ProviderParams,
      success: HttpApiSchema.NoContent,
      error: errors,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "provider.key.remove",
        summary: "Remove a provider key",
        description:
          "Remove the key from the provider’s inference service. The provider’s models leave pickers at the next push. Only admins and owners.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("provider.models.list", "/providers/:id/models", {
      params: ProviderParams,
      success: Provider.ModelList,
      error: errors,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "provider.models.list",
        summary: "List a provider’s models",
        description:
          "Each of the provider’s models with its price per 1M tokens, whether it is free, and whether it is on. A new model is always on.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("provider.choices", "/model-choices", {
      query: Provider.ChoicesQuery,
      success: Provider.Choices,
      error: errors,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "provider.choices",
        summary: "List the models for one operation",
        description:
          "The models of an operation’s type, such as `image_edit`, once for each allowed connection that lists them, with who pays and why one can’t do the operation now. Every member reads it.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("provider.defaults.list", "/model-defaults", {
      success: Provider.Defaults,
      error: errors,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "provider.defaults.list",
        summary: "List the organization’s default model for each operation",
        description:
          "For each operation, the organization’s model and connection, or Ren’s, and why agents can’t use it now. Every member reads it.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("provider.defaults.set", "/model-defaults/:operation", {
      params: Provider.DefaultParams,
      payload: ModelTypes.ModelRef,
      success: HttpApiSchema.NoContent,
      error: errors,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "provider.defaults.set",
        summary: "Choose the organization’s model for an operation",
        description:
          "Agents use this model and connection for the operation, and its connection pays. Ren never runs the operation on another connection. Only admins and owners.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("provider.defaults.clear", "/model-defaults/:operation", {
      params: Provider.DefaultParams,
      success: HttpApiSchema.NoContent,
      error: errors,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "provider.defaults.clear",
        summary: "Clear the organization’s model for an operation",
        description: "Agents use Ren’s model for the operation, if Ren has one. Only admins and owners.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("provider.models.update", "/providers/:id/models", {
      params: ProviderParams,
      payload: Provider.ModelListInput,
      success: HttpApiSchema.NoContent,
      error: errors,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "provider.models.update",
        summary: "Turn a provider’s models on or off",
        description:
          "Switch the listed models on or off; the others keep their state. A model that is off leaves pickers at the next push. A subscription’s models come from its plan and cannot be switched (409). Only admins and owners.",
      }),
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
