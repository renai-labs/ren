import { Invitation } from "@ren/schema/invitation"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { Exposure } from "../exposure.js"
import { Mcp } from "../mcp.js"
import { Primitive } from "../primitive.js"

export const InvitationGroup = HttpApiGroup.make("invitation")
  .add(
    Primitive.described(
      HttpApiEndpoint.get("invitation.preview", "/invitations/:id/preview", {
        params: { id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)) },
        success: Invitation.Preview,
      }),
      "Preview an organization invitation",
      "Return the state of an invitation link with its organization and inviter, without signing in. Unknown invitations return the `invalid` state.",
    ).annotate(Mcp.Hidden, "An invitee reads it before signing in; no use to an agent."),
  )
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "invitation" }))
