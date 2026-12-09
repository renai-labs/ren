import { OrganizationMember } from "@ren/core/organization-member"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../../api.js"
import { Primitive } from "../../primitive.js"

export const OrganizationMemberHandler = HttpApiBuilder.group(Api, "organization-member", (handlers) =>
  Effect.gen(function* () {
    const members = yield* OrganizationMember.Service
    return handlers.handle("organization-member.list", Primitive.list(members.list))
  }),
)
