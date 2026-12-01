import { useQuery } from "@tanstack/react-query"
import { canAdministerOptions } from "./auth.js"
import { OnboardingSteps } from "./onboarding-steps.js"
import { RouterContext } from "./router-context.js"

export function useOnboarding() {
  const { api, auth } = RouterContext.useRouterContext()
  const permission = useQuery(canAdministerOptions(auth))
  const admin = permission.isError ? false : permission.data
  const info = useQuery(api.onboarding.get.queryOptions()).data
  if (!info || admin === undefined) return null
  const states = OnboardingSteps.states(info, { admin })
  return {
    info,
    states,
    progress: OnboardingSteps.progress(states),
    shown: OnboardingSteps.progress(OnboardingSteps.states(info, { admin: admin && !info.organization.dismissedAt })),
  }
}
