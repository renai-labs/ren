import { getRouteApi } from "@tanstack/react-router"
import { CodeVerification, RecoveryLayout } from "../../components/auth-layout.js"
import { useCompleteAuth, useEmailCode } from "./use-complete-auth.js"

const route = getRouteApi("/verify-email")

export function VerifyEmailPage() {
  const search = route.useSearch()
  const { destination, complete } = useCompleteAuth(search, { continueAuthorization: true })
  const code = useEmailCode(search.email ?? "", "email-verification", complete)
  return (
    <RecoveryLayout title="Verify your email" destination={destination}>
      <CodeVerification {...code} />
    </RecoveryLayout>
  )
}
