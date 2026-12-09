import { Session } from "@ren/schema/session"
import { SessionPermissions } from "@ren/schema/session/permissions"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError, NotFoundError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"

export const SessionPermissionsGroup = HttpApiGroup.make("session-permissions")
  .add(
    HttpApiEndpoint.get("session.permissions", "/sessions/:id/permissions", {
      params: { id: Session.ID },
      query: Schema.Struct({
        action: Schema.optional(Schema.NonEmptyString).annotate({
          description:
            "With `resource`, the action of one request to decide, as a tool names it, such as `bash`, `edit` or `webfetch`.",
        }),
        resource: Schema.optional(Schema.NonEmptyString).annotate({
          description: "With `action`, what the request acts on: a command, a file path or a URL.",
        }),
      }),
      success: SessionPermissions.Info,
      error: [NotFoundError, InvalidRequestError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "session.permissions",
        summary: "Read the permissions of a chat",
        description:
          "Read the permission rules that apply in a chat, with the level each comes from, to explain why an action was refused or asked for approval, or what you may do. You cannot change rules; people change them in Ren’s settings.",
      }),
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "session-permissions" }))
