import { useSubmission } from "../../components/action-form.js"
import { AuthError } from "@ren/client"
import { useState } from "react"
import { getRouteApi, useNavigate } from "@tanstack/react-router"
import { Button } from "@ren/ui/button"
import { FieldDescription } from "@ren/ui/field"
import { RecoveryLayout } from "../../components/auth-layout.js"
import { useAuthInput } from "./use-auth-input.js"
import { Entry, Form } from "./form.js"
import { RouterContext } from "../../lib/router-context.js"

const route = getRouteApi("/reset-password")

export function ResetPasswordPage() {
  const { auth } = RouterContext.useRouterContext()
  const search = route.useSearch()
  const navigate = useNavigate()
  const password = useAuthInput("reset", "new-password")
  const confirm = useAuthInput("confirm", "confirm-password")
  const [expired, setExpired] = useState(!search.token || search.error !== undefined)
  const save = useSubmission(async () => {
    const result = await auth.resetPassword({ newPassword: password.value, token: search.token ?? "" })
    if (!result.error) return navigate({ to: "/login" })
    if (result.error.code === "INVALID_TOKEN") return setExpired(true)
    return AuthError.describe(result.error).message
  })
  const requestNew = () => void navigate({ to: "/forgot-password" })
  if (expired)
    return (
      <RecoveryLayout title="This link has expired">
        <div className="flex flex-col gap-4">
          <FieldDescription>
            This reset link has expired or was already used. Request a new one to continue.
          </FieldDescription>
          <Button className="h-10 w-full" onClick={requestNew}>
            Request a new link
          </Button>
        </div>
      </RecoveryLayout>
    )
  return (
    <RecoveryLayout title="Choose a new password">
      <Form form={save} password={password} confirm={confirm} submit="Save password" busy="Saving…">
        <Entry binding={password} focus disabled={save.pending} />
        <Entry binding={confirm} disabled={save.pending} />
      </Form>
    </RecoveryLayout>
  )
}
