import { useSubmission } from "../../components/action-form.js"
import { AuthError } from "@ren/client"
import { useState } from "react"
import { getRouteApi } from "@tanstack/react-router"
import { FieldDescription } from "@ren/ui/field"
import { RecoveryLayout } from "../../components/auth-layout.js"
import { useAuthInput } from "./use-auth-input.js"
import { Entry, Form } from "./form.js"
import { RouterContext } from "../../lib/router-context.js"

const route = getRouteApi("/forgot-password")

export function ForgotPasswordPage() {
  const { auth } = RouterContext.useRouterContext()
  const address = useAuthInput("email", "reset-email", route.useSearch().email)
  const email = address.value
  const [sentTo, setSentTo] = useState<string>()
  const send = useSubmission(async () => {
    const result = await auth.requestPasswordReset({ email })
    if (result.error) return AuthError.describe(result.error).message
    return setSentTo(email)
  })
  return (
    <RecoveryLayout title={sentTo ? "Check your email" : "Reset your password"}>
      <output className="block empty:hidden">
        {sentTo ? (
          <div className="flex flex-col text-sm">
            <p className="text-muted-foreground">If an account exists for</p>
            <p className="font-medium break-all">{sentTo}</p>
            <p className="text-muted-foreground">you’ll get an email with a link to reset your password.</p>
          </div>
        ) : null}
      </output>
      {sentTo ? null : (
        <Form form={send} native submit="Send reset instructions" busy="Sending…">
          <FieldDescription>We’ll email you a link to choose a new password.</FieldDescription>
          <Entry binding={address} focus disabled={send.pending} />
        </Form>
      )}
    </RecoveryLayout>
  )
}
