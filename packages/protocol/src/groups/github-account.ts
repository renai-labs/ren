import { Auth } from "@ren/schema/auth"
import { GitHubAccount } from "@ren/schema/github-account"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { ConflictError, ForbiddenError, InvalidRequestError, UnauthorizedError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { Mcp } from "../mcp.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"

const signInMethod = "An agent must not change how the person it acts for signs in."

export const GitHubAccountGroup = HttpApiGroup.make("github-account")
  .add(
    HttpApiEndpoint.get("github-account.get", "/me/github", {
      success: GitHubAccount.Status,
      error: UnauthorizedError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "github-account.get",
        summary: "Get your GitHub link",
        description:
          "Return the GitHub account linked to the signed-in Ren account. Ren recognizes GitHub mentions by this account’s numeric ID, in every organization the person belongs to.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("github-account.link", "/me/github/link", {
      success: GitHubAccount.LinkStart,
      error: [UnauthorizedError, ForbiddenError, ConflictError, InvalidRequestError],
    })
      .annotate(Mcp.Hidden, signInMethod)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "github-account.link",
          summary: "Start linking GitHub",
          description: `Return the address of GitHub’s approval page. GitHub sends the person back to Ren, which links the GitHub account they approved. Requires a sign-in within ${Auth.recentSignInMinutes} minutes. Fails with a conflict when the Ren account already has a GitHub account. Linking does not install Ren on repositories.`,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.delete("github-account.unlink", "/me/github", {
      success: HttpApiSchema.NoContent,
      error: [UnauthorizedError, ForbiddenError, ConflictError],
    })
      .annotate(Mcp.Hidden, signInMethod)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "github-account.unlink",
          summary: "Unlink GitHub",
          description: `Remove GitHub sign-in and personal GitHub access from the signed-in Ren account, in every organization. Ren then matches this person’s GitHub mentions only by their public GitHub email. Repository installations do not change. Requires a sign-in within ${Auth.recentSignInMinutes} minutes, and fails with a conflict when GitHub is the account’s only way to sign in.`,
        }),
      ),
  )
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "github-account" }))

export const GitHubMemberGroup = HttpApiGroup.make("github-member")
  .add(
    HttpApiEndpoint.get("github-member.list", "/github/members", {
      query: GitHubAccount.MemberListInput,
      success: GitHubAccount.MemberPage,
      error: ForbiddenError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "github-member.list",
        summary: "List members’ GitHub links",
        description:
          "Return one page of the active organization’s members, sorted by name, each with whether they linked GitHub. Only organization admins can list them.",
      }),
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "github-member" }))
