export * as OrganizationInvitation from "./organization-invitation.js"

import { Effect, Schema } from "effect"
import { Auth } from "./auth.js"
import { Pagination } from "./pagination.js"
import { Primitive } from "./primitive.js"
import { Space } from "./space.js"

export const ID = Auth.InvitationID
export type ID = typeof ID.Type

export const Status = Schema.Literals(["pending", "accepted", "rejected", "canceled", "expired"]).annotate({
  identifier: "OrganizationInvitation.Status",
  description:
    "Where the invitation stands: `pending` (sent, not answered yet), `accepted` (the person joined), `rejected` (the person said no), `canceled` (an admin or owner stopped it) or `expired` (not answered in time).",
})
export type Status = typeof Status.Type

export const Role = Schema.Literals(["member", "admin"]).annotate({
  identifier: "OrganizationInvitation.Role",
  description: "The role the person gets when they join. Without it, `member`.",
})
export type Role = typeof Role.Type

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  email: Schema.String,
  role: Auth.Role,
  status: Status,
  invitedBy: Schema.Struct({ id: Auth.UserID, name: Schema.String }),
  spaces: Schema.Array(Schema.Struct({ id: Space.ID, name: Schema.String })).annotate({
    description:
      "The shared spaces that the person joins when they accept, in addition to the organization’s first space. Empty when the invitation is not pending.",
  }),
  expiresAt: Schema.DateTimeUtc,
  createdAt: Schema.DateTimeUtc,
}).annotate({ identifier: "OrganizationInvitation.Info" })

export interface ListInput extends Schema.Schema.Type<typeof ListInput> {}
export const ListInput = Schema.Struct({
  status: Schema.optional(Status),
  ...Pagination.fields(50),
}).annotate({ identifier: "OrganizationInvitation.ListInput" })

const Page = Pagination.Page(Info).annotate({ identifier: "OrganizationInvitation.Page" })

export interface CreateInput extends Schema.Schema.Type<typeof CreateInput> {}
export const CreateInput = Schema.Struct({
  email: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(320)).pipe(Schema.decodeTo(Auth.Email)),
  role: Role.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed("member" as const))),
  spaceIds: Schema.Array(Space.ID)
    .annotate({
      description:
        "Shared spaces that you are in. The person joins them when they accept. Everyone who joins also joins the organization’s first space.",
    })
    .pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed([]))),
}).annotate({ identifier: "OrganizationInvitation.CreateInput" })

export const CancelInput = Schema.Struct({}).annotate({ identifier: "OrganizationInvitation.CancelInput" })

export const definition = Primitive.define({
  name: "organization-invitation",
  plural: "organization-invitations",
  id: ID,
  info: Info,
  list: { input: ListInput, page: Page },
  create: { input: CreateInput, result: Info },
  actions: { cancel: { input: CancelInput, result: Info } },
})
