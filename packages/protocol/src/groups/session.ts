import { Primitive as SchemaPrimitive } from "@ren/schema/primitive"
import { Session } from "@ren/schema/session"
import { HttpApiEndpoint, OpenApi } from "effect/http-api"
import { InsufficientCreditsError } from "../errors.js"
import { Primitive } from "../primitive.js"

const createIdentifier = SchemaPrimitive.action(Session.definition, "create")

export const SessionGroup = Primitive.group(Session.definition, "sdk", [
  Primitive.list(Session.definition),
  Primitive.get(Session.definition),
  HttpApiEndpoint.post(createIdentifier, `/${Session.definition.plural}`, {
    payload: Session.definition.create.input,
    success: Session.definition.create.result,
    error: [...Primitive.createErrors, InsufficientCreditsError],
  }).annotateMerge(
    OpenApi.annotations({
      identifier: createIdentifier,
      summary: "Create session",
      description: "Create one session. 402 when the organization has no Ren credit to start it.",
    }),
  ),
  Primitive.archive(Session.definition),
])
