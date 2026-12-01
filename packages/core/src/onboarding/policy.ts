export * as OnboardingPolicy from "./policy.js"

import type { Policy } from "@ren/schema/policy"
import { SpacePolicy } from "../space/policy.js"

const resource = "onboarding"

export const actions = {
  dismissOrganization: `${resource}.dismiss-organization`,
} as const

export const documents = [
  {
    resource,
    rules: [
      { actions: [actions.dismissOrganization], effect: "allow", roles: SpacePolicy.administratorRoles, when: [] },
    ],
  },
] satisfies ReadonlyArray<typeof Policy.Document.Encoded>
