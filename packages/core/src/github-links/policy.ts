export * as GitHubLinkPolicy from "./policy.js"

import { Auth } from "@ren/schema/auth"
import type { Policy } from "@ren/schema/policy"

const resource = "githubMember"

export const actions = {
  list: `${resource}.list`,
} as const

export const documents = [
  {
    resource,
    rules: [{ actions: [actions.list], effect: "allow", roles: Auth.administratorRoles, when: [] }],
  },
] satisfies ReadonlyArray<typeof Policy.Document.Encoded>
