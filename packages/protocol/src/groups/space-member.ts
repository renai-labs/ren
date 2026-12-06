import { OpenApi } from "effect/http-api"
import { SpaceMember } from "@ren/schema/space-member"
import { Primitive } from "../primitive.js"

export const SpaceMemberGroup = Primitive.group(SpaceMember.definition, "sdk", [
  Primitive.list(SpaceMember.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "List a space's members, active and pending (invited, not yet joined). Use it to answer who is in a space or whether someone has joined.",
    }),
  ),
  Primitive.create(SpaceMember.definition).annotateMerge(
    OpenApi.annotations({
      description:
        "Add a person to a space by user ID, or by email when they have a pending invitation to the organization, after a member of the space asked. It fails for someone who is not in the organization yet: invite them to the organization first.",
    }),
  ),
  Primitive.archive(SpaceMember.definition).annotateMerge(
    OpenApi.annotations({
      description: "Remove a person from a space: they lose its chats, apps and secrets. Only on a clear ask.",
    }),
  ),
])
