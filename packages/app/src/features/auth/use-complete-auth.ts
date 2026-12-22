import { AuthError } from "@ren/client"
import { useNavigate } from "@tanstack/react-router"
import { continueAuthorization, destinationHref, type Destination } from "../../lib/auth.js"
import { resetSession } from "../../lib/chat.js"
import { RouterContext } from "../../lib/router-context.js"

export function useCompleteAuth(search: Destination, options?: { readonly continueAuthorization?: boolean }) {
  const { auth, platform, queryClient } = RouterContext.useRouterContext()
  const navigate = useNavigate()
  const destination = { invitationId: search.invitationId, redirect: search.redirect }
  const complete = async () => {
    if (platform.authorizationQuery) {
      if (options?.continueAuthorization === true) await continueAuthorization(auth)
      return
    }
    resetSession(queryClient)
    await navigate({ href: destinationHref({ ...destination, join: true }) })
  }
  return {
    destination,
    complete,
    verifyEmail: (email: string) => navigate({ to: "/verify-email", search: { ...destination, email } }),
  }
}

export function useEmailCode(email: string, type: "sign-in" | "email-verification", complete: () => Promise<void>) {
  const { auth } = RouterContext.useRouterContext()
  return {
    email,
    verify: async (otp: string) => {
      const input = { email, otp }
      const result = await (type === "sign-in" ? auth.signIn.emailOtp(input) : auth.emailOtp.verifyEmail(input))
      if (result.error) return AuthError.describe(result.error)
      await complete()
      return
    },
    resend: async () => {
      const result = await auth.emailOtp.sendVerificationOtp({ email, type })
      return result.error ? AuthError.describe(result.error) : undefined
    },
  }
}
