import { Onboarding } from "@ren/schema/onboarding"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ForbiddenError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"
import { Primitive } from "../primitive.js"

export const OnboardingGroup = HttpApiGroup.make("onboarding")
  .add(
    Primitive.described(
      HttpApiEndpoint.get("onboarding.get", "/onboarding", {
        success: Onboarding.Info,
        error: ForbiddenError,
      }),
      "Get the onboarding checklists",
      "Return the organization’s checklist and the caller’s own one. Each lists every step in order, with the time it was first completed, and when the checklist was hidden.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.post("onboarding.complete", "/onboarding/complete", {
        payload: Onboarding.CompleteInput,
        success: Onboarding.Info,
        error: ForbiddenError,
      }),
      "Mark a personal onboarding step done",
      "Mark one of the caller’s own steps done that Ren cannot see happen, such as starring Ren on GitHub or importing memory from another agent. Only those steps are accepted, and none pays a reward. Marking it again keeps the first time.",
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.post("onboarding.dismiss", "/onboarding/dismiss", {
        payload: Onboarding.DismissInput,
        success: Onboarding.Info,
        error: ForbiddenError,
      }),
      "Hide an onboarding checklist",
      "Hide the organization’s checklist for every member, which only admins do, or the caller’s own one for the caller. Steps still complete after it. Hiding it again keeps the first time.",
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "internal")
  .annotateMerge(OpenApi.annotations({ title: "onboarding" }))
