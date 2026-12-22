import { getRouteApi } from "@tanstack/react-router"
import { RouterContext } from "../../lib/router-context.js"
import { Account } from "./form.js"
import { useAuthInput } from "./use-auth-input.js"
import { useCompleteAuth } from "./use-complete-auth.js"

const route = getRouteApi("/signup")

export function SignupPage() {
  const flow = useCompleteAuth(route.useSearch(), { continueAuthorization: true })
  const id = flow.destination.invitationId
  const options = { enabled: Boolean(id), retry: false }
  const invitation = RouterContext.useRead((api) => api.invitation.preview, { id: id ?? "" }, options).data
  const organization = invitation?.state === "pending" ? invitation.organization?.name : undefined
  const name = useAuthInput("name", "signup-name")
  return <Account {...flow} name={name} organization={organization} />
}
