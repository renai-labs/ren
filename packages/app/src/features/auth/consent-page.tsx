import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
import { Auth } from "@ren/schema/auth"
import { Field, FieldLabel } from "@ren/ui/field"
import { Loading } from "@ren/ui/loading"
import { ActionButton, actionButton } from "../../components/action-form.js"
import { AuthActions, AuthAvatar, AuthLayout, FormError } from "../../components/auth-layout.js"
import { OptionSelect } from "../../components/option-select.js"
import { authorize, oauthClientOptions, organizationsOptions, useSession, type Client } from "../../lib/auth.js"
import { RouterContext } from "../../lib/router-context.js"

const route = getRouteApi("/consent")

function useConsentOrganization(auth: Client) {
  const session = useSession(auth)
  const organizations = useQuery(organizationsOptions(auth)).data ?? []
  const [chosen, setChosen] = useState<string | null>(null)
  const items = organizations.map((each) => ({ value: each.id, label: each.name }))
  const value = chosen ?? session?.session.activeOrganizationId ?? items.at(0)?.value ?? null
  return {
    email: session?.user.email ?? "",
    name: items.find((item) => item.value === value)?.label ?? "the organization you choose",
    select: { items, value, onValueChange: setChosen },
  }
}

export function ConsentPage() {
  const { auth } = RouterContext.useRouterContext()
  const clientId = route.useSearch({ select: (search) => search.client_id })
  const { select, email, name } = useConsentOrganization(auth)
  const client = useQuery(oauthClientOptions(auth, clientId))
  const answer = useMutation({
    mutationFn: (accept: boolean) => {
      const headers = { [Auth.consentOrganizationHeader]: select.value ?? "" }
      const request = auth.oauth2.consent({ accept, fetchOptions: { headers } })
      return authorize(request, "Couldn’t send your answer. Try again.")
    },
  })
  const clientName = client.data?.client_name ?? client.data?.client_id ?? "This app"
  const pending = answer.isPending
  return (
    <AuthLayout
      title={
        client.isPending ? (
          <Loading label="Loading application">Allow this application to use Ren?</Loading>
        ) : (
          `Allow ${clientName} to use Ren?`
        )
      }
      description={`${clientName} will act as you, ${email}, in ${name}. It can see and change your spaces, agents, chats and tasks.`}
    >
      <AuthAvatar name={clientName} icon={client.data?.logo_uri} small />
      {select.items.length > 1 ? (
        <Field>
          <FieldLabel>Organization</FieldLabel>
          <OptionSelect {...select} disabled={pending} className="h-10 w-full" />
        </Field>
      ) : null}
      <FormError>{answer.error?.message ?? client.error?.message}</FormError>
      <AuthActions>
        <ActionButton pending={pending} disabled={!select.value} onClick={() => answer.mutate(true)}>
          Allow
        </ActionButton>
        {actionButton("Deny", () => answer.mutate(false), { disabled: pending })}
      </AuthActions>
    </AuthLayout>
  )
}
