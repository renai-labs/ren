export * as ProviderPolicy from "./policy.js"

import { Auth } from "@ren/schema/auth"
import type { Policy } from "@ren/schema/policy"

const resource = "provider"

export const actions = {
  view: `${resource}.view`,
  manage: `${resource}.manage`,
} as const

export const documents = [
  {
    resource,
    rules: [
      { actions: [actions.view], effect: "allow", roles: Auth.Role.literals, when: [] },
      { actions: [actions.manage], effect: "allow", roles: Auth.administratorRoles, when: [] },
    ],
  },
] satisfies ReadonlyArray<typeof Policy.Document.Encoded>
