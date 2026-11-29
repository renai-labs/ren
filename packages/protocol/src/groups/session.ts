import { Session } from "@ren/schema/session"
import { Primitive as SchemaPrimitive } from "@ren/schema/primitive"
import { HttpApiEndpoint, OpenApi } from "effect/http-api"
import { ConflictError, ForbiddenError, InvalidRequestError, NotFoundError, UnavailableError } from "../errors.js"
import { Primitive } from "../primitive.js"

const createIdentifier = SchemaPrimitive.action(Session.definition, "create")

// oxlint-disable-next-line ren/no-comments -- Providers §9.4: `Primitive.create`, and a 503 when the model list the new chat's model is checked against is out of reach.
const create = HttpApiEndpoint.post(createIdentifier, `/${Session.definition.plural}`, {
  payload: Session.definition.create.input,
  success: Session.definition.create.result,
  error: [NotFoundError, ForbiddenError, ConflictError, InvalidRequestError, UnavailableError],
}).annotateMerge(
  OpenApi.annotations({
    identifier: createIdentifier,
    summary: `Create ${Session.definition.name}`,
    description: `Create one ${Session.definition.name}.`,
  }),
)

export const SessionGroup = Primitive.group(Session.definition, "sdk", [
  Primitive.list(Session.definition),
  Primitive.get(Session.definition),
  create,
  Primitive.archive(Session.definition),
])
