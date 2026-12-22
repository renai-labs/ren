import { useQuery } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
import { OrganizationInviteLink } from "@ren/schema/organization-invite-link"
import { AuthAvatar, AuthLayout } from "../../components/auth-layout.js"
import { RouterContext } from "../../lib/router-context.js"
import { JoinButton, Unavailable } from "./invitation-layout.js"
import { OrganizationJoinPage } from "./organization-join-page.js"

const route = getRouteApi("/join/$token")

function JoinSpace(props: { token: string }) {
  const link = RouterContext.useRouterContext().api["join-link"]
  const preview = useQuery({ ...link.preview.queryOptions(props), retry: false })
  if (!preview.isSuccess) return <Unavailable preview={preview} loading="Join a space" />
  const { state, organization, space } = preview.data
  if (state === "outside")
    return (
      <Unavailable
        title={`This link is for people in ${organization?.name ?? "another organization"}`}
        description="Ask an admin to invite you."
      />
    )
  if (!organization || !space)
    return <Unavailable title="This link no longer works" description="Ask a member of the space for a new link." />
  const member = state === "member" ? { organizationId: organization.id, spaceId: space.id } : undefined
  const title = member ? `You’re already in ${space.name}` : `Join ${space.name}`
  return (
    <AuthLayout title={title} description={organization.name}>
      {member ? null : <AuthAvatar name={space.name} />}
      <JoinButton key={props.token} {...props} name={space.name} resource="join-link" member={member} />
    </AuthLayout>
  )
}

export function JoinLinkPage() {
  const token = route.useParams().token
  const Page = token.startsWith(OrganizationInviteLink.tokenPrefix) ? OrganizationJoinPage : JoinSpace
  return <Page token={token} />
}
