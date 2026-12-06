import { OrganizationInvitation } from "@ren/core/organization-invitation"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Auth } from "../../auth.js"
import { Primitive } from "../../primitive.js"

export const OrganizationInvitationHandler = HttpApiBuilder.group(Api, "organization-invitation", (handlers) =>
  Effect.gen(function* () {
    const invitations = yield* OrganizationInvitation.Service
    const auth = yield* Auth.Service
    return handlers
      .handle("organization-invitation.list", Primitive.list(invitations.list))
      .handle(
        "organization-invitation.create",
        Primitive.create((actor, input) => invitations.create(actor, input, auth.createInvitation)),
      )
      .handle(
        "organization-invitation.cancel",
        Primitive.action((actor, id) => invitations.cancel(actor, id, auth.cancelInvitation)),
      )
  }),
)
