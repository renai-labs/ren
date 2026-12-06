import { OrganizationMember } from "@ren/schema/organization-member"
import { OpenApi } from "effect/http-api"
import { Primitive } from "../primitive.js"

export const OrganizationMemberGroup = Primitive.group(OrganizationMember.definition, "sdk", [
  Primitive.list(OrganizationMember.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "List the people in the organization with their role (owner, admin or member) and when they joined, oldest first. Any member can.",
    }),
  ),
])
