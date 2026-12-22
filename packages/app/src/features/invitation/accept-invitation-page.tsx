import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import type { InvitationPreview } from "@ren/client"
import { getRouteApi, useNavigate } from "@tanstack/react-router"
import { IconMailExclamation } from "@tabler/icons-react"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { toast } from "@ren/ui/sonner"
import { ActionButton, actionButton } from "../../components/action-form.js"
import { AuthActions, AuthAvatar, AuthLayout } from "../../components/auth-layout.js"
import { login, useSession } from "../../lib/auth.js"
import { resetSession } from "../../lib/chat.js"
import { openWorkspace, type InvitationFailure } from "../../lib/invitation.js"
import { RouterContext } from "../../lib/router-context.js"
import { Unavailable } from "./invitation-layout.js"

const route = getRouteApi("/invites/accept")
const labels = {
  mismatch: "Sign in with another account",
  "workspace-error": "Try opening the workspace again",
  error: "Try again",
}
const unavailable = {
  expired: { title: "This invitation has expired", description: "Ask an organization admin to send you a new one." },
  accepted: { title: "This invitation was already used", description: "Open Ren to continue." },
  unavailable: { title: "This invitation isn’t available", description: "It may have been revoked." },
  invalid: { title: "This invitation isn’t valid", description: "Check the link, or ask for a new invitation." },
}

export function AcceptInvitationPage() {
  const context = RouterContext.useRouterContext()
  const id = route.useSearch({ select: (search) => search.id ?? "" })
  const preview = useQuery({ ...context.api.invitation.preview.queryOptions({ id }), enabled: id !== "", retry: false })
  const actions = useInvitationActions(id, preview.data)
  if (!preview.isSuccess || !id)
    return (
      <Unavailable
        preview={preview}
        loading={id && "Join your team"}
        action="Accept invitation"
        title="We couldn’t open this invitation"
        description="Check the link and try again. If the problem continues, ask the sender for a new invitation."
      />
    )
  const { state, organization, inviter } = preview.data
  if (state !== "pending" || !organization)
    return <Unavailable {...unavailable[state === "pending" ? "invalid" : state]} />
  const invitedBy = inviter?.name ?? inviter?.email
  return (
    <AuthLayout
      title={`You’ve been invited to join ${organization.name}`}
      description={invitedBy ? `Invited by ${invitedBy}` : ""}
    >
      <AuthAvatar name={organization.name} />
      {actions}
    </AuthLayout>
  )
}

function useInvitationActions(id: string, preview: InvitationPreview | undefined) {
  const context = RouterContext.useRouterContext()
  const session = useSession(context.auth)
  const redirect = route.useSearch({ select: (search) => search.redirect })
  const navigate = useNavigate()
  const [action, setAction] = useState<"accepting" | "declining">()
  const [failure, setFailure] = useState<InvitationFailure | undefined>(route.useLoaderData().failure)
  const kind = failure?.kind
  const destination = { invitationId: id, redirect }
  const join = async () => {
    if (kind === "mismatch") {
      await context.auth.signOut()
      context.platform.analytics?.reset()
      resetSession(context.queryClient)
      return navigate(login(destination))
    }
    if (kind === "workspace-error" && preview?.organization) {
      const outcome = await openWorkspace(context, { organizationId: preview.organization.id, redirect })
      if (outcome.kind === "opened") return navigate({ href: outcome.href })
      return setFailure(outcome)
    }
    setFailure(undefined)
    if (!session) return navigate({ to: "/signup", search: destination })
    setAction("accepting")
    await navigate({ to: "/invites/accept", search: { id, join: true, redirect }, replace: true })
    setAction(undefined)
  }
  const decline = async () => {
    setAction("declining")
    const result = await context.auth.organization.rejectInvitation({ invitationId: id })
    if (result.error) {
      setAction(undefined)
      toast.error("Couldn’t decline invitation", { description: result.error.message ?? "Try again." })
      return
    }
    resetSession(context.queryClient)
    await navigate({ href: redirect ?? "/" })
  }
  const email = session?.user.email
  const mismatch = kind === "mismatch"
  const pending = action === "accepting"
  const label = pending ? "Joining…" : "Continue to join"
  const secondary = action === "declining" ? "Declining…" : "No thanks, continue to Ren"
  const disabled = kind !== "workspace-error" && action === "declining"
  return (
    <>
      {failure ? <InvitationError failure={failure} email={email ?? ""} /> : null}
      <AuthActions>
        <ActionButton pending={pending} disabled={disabled} onClick={() => void join()}>
          {kind ? labels[kind] : label}
        </ActionButton>
        {email !== undefined && !mismatch
          ? actionButton(secondary, () => void decline(), { disabled: Boolean(action) })
          : actionButton("No thanks, return to homepage", () => void navigate({ to: "/" }))}
      </AuthActions>
    </>
  )
}

function InvitationError({ failure, email }: { failure: InvitationFailure; email: string }) {
  const mismatch = failure.kind === "mismatch"
  const title = mismatch
    ? "This invitation is for another email address"
    : "We couldn’t finish joining the organization"
  return (
    <Alert>
      <IconMailExclamation />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {mismatch ? `You’re signed in as ${email}. Sign in with the invited account to continue.` : failure.message}
      </AlertDescription>
    </Alert>
  )
}
