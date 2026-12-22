import { useNavigate } from "@tanstack/react-router"
import { useMutation, type UseQueryResult } from "@tanstack/react-query"
import { Button } from "@ren/ui/button"
import { toast } from "@ren/ui/sonner"
import { ActionButton } from "../../components/action-form.js"
import { AuthLayout, FormError } from "../../components/auth-layout.js"
import { AuthSkeleton } from "../../components/auth-skeleton.js"
import { errorMessage } from "../../lib/errors.js"
import { openWorkspace, type JoinedSpace } from "../../lib/invitation.js"
import { RouterContext } from "../../lib/router-context.js"

export function JoinButton(props: {
  token: string
  name: string
  resource: "join-link" | "organization-join-link"
  member?: JoinedSpace | undefined
}) {
  const context = RouterContext.useRouterContext()
  const navigate = useNavigate()
  const accept = useMutation(context.api[props.resource].accept.mutationOptions())
  const member = props.member
  const join = useMutation({
    mutationFn: async () => {
      const { organizationId, spaceId } = member ?? accept.data ?? (await accept.mutateAsync({ token: props.token }))
      const outcome = await openWorkspace(context, { organizationId, spaceId })
      if (outcome.kind !== "opened") throw new Error(outcome.message)
      if (!member) toast.success(`Joined ${props.name}`)
      await navigate({ href: outcome.href })
    },
  })
  const label = props.resource === "join-link" ? "Join" : `Join ${props.name}`
  const action = member ? `Open ${props.name}` : label
  return (
    <>
      {join.error ? <FormError>{errorMessage(join.error)}</FormError> : null}
      <ActionButton pending={join.isPending || join.isSuccess} onClick={() => join.mutate()}>
        {join.error ? "Try again" : action}
      </ActionButton>
    </>
  )
}

export function Unavailable(props: {
  title?: string
  description?: string
  preview?: Pick<UseQueryResult, "isPending" | "refetch">
  loading?: string
  action?: string
}) {
  const navigate = useNavigate()
  const retry = props.preview?.refetch
  if (props.preview?.isPending && props.loading)
    return <AuthSkeleton title={props.loading} fields={[]} action={props.action ?? "Join"} />
  return (
    <AuthLayout
      title={props.title ?? "We couldn’t open this link"}
      description={props.description ?? "Check your connection and try again."}
    >
      <Button onClick={() => void (retry ? retry() : navigate({ to: "/" }))}>{retry ? "Try again" : "Open Ren"}</Button>
    </AuthLayout>
  )
}
