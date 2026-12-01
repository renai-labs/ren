export * as GitHubAccount from "./github-account.js"

import { Schema } from "effect"
import { Auth } from "./auth.js"
import { Pagination } from "./pagination.js"

export const linkLifetimeMinutes = 10

export const SignInMethod = Schema.Literals(["password", "google", "github", "slack", "email"]).annotate({
  identifier: "GitHubAccount.SignInMethod",
})
export type SignInMethod = typeof SignInMethod.Type

export interface Status extends Schema.Schema.Type<typeof Status> {}
export const Status = Schema.Struct({
  configured: Schema.Boolean.annotate({ description: "This Ren server can link GitHub accounts." }),
  linked: Schema.NullOr(
    Schema.Struct({
      login: Schema.NullOr(Schema.String).annotate({ description: "The GitHub login, when Ren has seen it." }),
    }),
  ).annotate({ description: "The GitHub account linked to the signed-in Ren account, or null." }),
  recentSignIn: Schema.Boolean.annotate({
    description: `The caller signed in within ${Auth.recentSignInMinutes} minutes, so they can link or unlink now.`,
  }),
  signInMethods: Schema.Array(SignInMethod).annotate({
    description: "The ways the caller can sign in again to confirm it is them.",
  }),
}).annotate({
  identifier: "GitHubAccount.Status",
  description: "The signed-in person’s GitHub link. It applies across their Ren organizations.",
})

export interface Member extends Schema.Schema.Type<typeof Member> {}
export const Member = Schema.Struct({
  userId: Auth.UserID,
  name: Schema.String,
  image: Schema.NullOr(Schema.String),
  linked: Schema.Boolean,
  login: Schema.NullOr(Schema.String),
}).annotate({ identifier: "GitHubAccount.Member" })

export interface MemberListInput extends Schema.Schema.Type<typeof MemberListInput> {}
export const MemberListInput = Schema.Struct({ ...Pagination.fields(50) }).annotate({
  identifier: "GitHubAccount.MemberListInput",
})

export interface MemberPage extends Schema.Schema.Type<typeof MemberPage> {}
export const MemberPage = Schema.Struct({
  ...Pagination.Page(Member).fields,
  linked: Schema.Int.annotate({ description: "How many members of the organization have linked GitHub." }),
}).annotate({ identifier: "GitHubAccount.MemberPage" })

export interface LinkStart extends Schema.Schema.Type<typeof LinkStart> {}
export const LinkStart = Schema.Struct({ redirectUrl: Schema.String }).annotate({
  identifier: "GitHubAccount.LinkStart",
})
