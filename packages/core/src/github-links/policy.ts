export * as GitHubLinkPolicy from "./policy.js"

import { Auth } from "@ren/schema/auth"
import type { Policy } from "@ren/schema/policy"

const resource = "githubMember"

export const actions = {
  list: `${resource}.list`,
} as const

// oxlint-disable-next-line ren/no-comments -- Who in the organization linked GitHub is for admins and owners; each person sees only their own link.
export const documents = [
  {
    resource,
    rules: [{ actions: [actions.list], effect: "allow", roles: Auth.administratorRoles, when: [] }],
  },
] satisfies ReadonlyArray<typeof Policy.Document.Encoded>
