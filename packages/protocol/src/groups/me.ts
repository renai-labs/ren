import { Auth } from "@ren/schema/auth"
import { Schedule } from "@ren/schema/schedule"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { ConflictError, UnauthorizedError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { Mcp } from "../mcp.js"
import { Authentication } from "../middleware/authentication.js"

const UpdateInput = Schema.Struct({
  timeZone: Schema.NullOr(Schedule.TimeZone).annotate({
    description: "An IANA time zone, such as Europe/Berlin or America/New_York. Null forgets it.",
  }),
}).annotate({ identifier: "Me.UpdateInput" })

export const MeGroup = HttpApiGroup.make("me")
  .add(
    HttpApiEndpoint.get("me.get", "/me", {
      success: Auth.Me,
      error: UnauthorizedError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "me.get",
        summary: "Get the signed-in user",
        description:
          "Return the signed-in user and their active organization, or `null` if they have none yet (for example, while an invitation is pending).",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("me.update", "/me", {
      payload: UpdateInput,
      success: Auth.Me,
      error: UnauthorizedError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "me.update",
        summary: "Set the time zone of the signed-in user",
        description:
          "Set the time zone of the person you act for (the sender of the current message). Call it when they tell you their time zone or city; never guess one from a name, language or server clock. Ren uses it for their schedules and for the times you report to them.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("me.requestDeletion", "/me/deletion", {
      success: HttpApiSchema.NoContent,
      error: [UnauthorizedError, ConflictError],
    })
      .annotate(Mcp.Hidden, "An agent must not delete the account of the person it acts for.")
      .annotateMerge(
        OpenApi.annotations({
          identifier: "me.requestDeletion",
          summary: "Request deletion of the signed-in account",
          description:
            "Archive the signed-in user’s account, sign them out everywhere and email them that Ren received the request. The account cannot sign in again, and Ren deletes its data within 7 days. Asking again sends no second email. Fails with a conflict while the user is the only owner of an organization that has other members.",
        }),
      ),
  )
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "me" }))
