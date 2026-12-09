export * as OrganizationMemberPolicy from "./policy.js"

import { OrganizationMember } from "@ren/schema/organization-member"
import type { Policy } from "@ren/schema/policy"
import { Primitive } from "@ren/schema/primitive"
import { SpacePolicy } from "../space/policy.js"

export const actions = {
  list: Primitive.action(OrganizationMember.definition, "list"),
} as const

export const documents = [
  {
    resource: OrganizationMember.definition.name,
    rules: [{ actions: [actions.list], effect: "allow", roles: SpacePolicy.organizationRoles, when: [] }],
  },
] satisfies ReadonlyArray<typeof Policy.Document.Encoded>
