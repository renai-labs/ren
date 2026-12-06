export * as OrganizationInvitationPolicy from "./policy.js"

import { OrganizationInvitation } from "@ren/schema/organization-invitation"
import type { Policy } from "@ren/schema/policy"
import { Primitive } from "@ren/schema/primitive"
import { SpacePolicy } from "../space/policy.js"

export const actions = {
  list: Primitive.action(OrganizationInvitation.definition, "list"),
  create: Primitive.action(OrganizationInvitation.definition, "create"),
  cancel: Primitive.action(OrganizationInvitation.definition, "cancel"),
} as const

// oxlint-disable-next-line ren/no-comments -- As in the app: only owners and admins read, send and stop email invitations.
export const documents = [
  {
    resource: OrganizationInvitation.definition.name,
    rules: [
      {
        actions: [actions.list, actions.create, actions.cancel],
        effect: "allow",
        roles: SpacePolicy.administratorRoles,
        when: [],
      },
    ],
  },
] satisfies ReadonlyArray<typeof Policy.Document.Encoded>
