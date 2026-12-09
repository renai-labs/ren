export * as OrganizationMember from "./organization-member.js"

import { Schema } from "effect"
import { Auth } from "./auth.js"
import { Pagination } from "./pagination.js"
import { Primitive } from "./primitive.js"

export const ID = Auth.MemberID
export type ID = typeof ID.Type

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  userId: Auth.UserID,
  name: Schema.String,
  email: Schema.String,
  role: Auth.Role,
  joinedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "OrganizationMember.Info" })

export interface ListInput extends Schema.Schema.Type<typeof ListInput> {}
export const ListInput = Schema.Struct({ ...Pagination.fields(100) }).annotate({
  identifier: "OrganizationMember.ListInput",
})

const Page = Pagination.Page(Info).annotate({ identifier: "OrganizationMember.Page" })

export const definition = Primitive.define({
  name: "organization-member",
  plural: "organization-members",
  id: ID,
  info: Info,
  list: { input: ListInput, page: Page },
})
