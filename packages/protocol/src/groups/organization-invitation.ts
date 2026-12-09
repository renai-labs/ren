import { OrganizationInvitation } from "@ren/schema/organization-invitation"
import { OpenApi } from "effect/http-api"
import { Primitive } from "../primitive.js"

export const OrganizationInvitationGroup = Primitive.group(OrganizationInvitation.definition, "sdk", [
  Primitive.list(OrganizationInvitation.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "List the organization’s email invitations with their status, newest first. Use it to answer whether someone accepted. Only an admin or owner sees them; for anyone else the list is empty.",
    }),
  ),
  Primitive.create(OrganizationInvitation.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Invite a person to the organization by email. Only an admin or owner can. Ren sends them the invitation email; when they accept, they join the organization and the spaces you list. Call it only when a person in the chat asked for exactly this invitation.",
    }),
  ),
  Primitive.action(OrganizationInvitation.definition, "cancel").annotateMerge(
    OpenApi.annotations({
      description:
        "Cancel a pending invitation, so that its link stops working. Only an admin or owner can. Call it only when a person in the chat asked for it.",
    }),
  ),
])
