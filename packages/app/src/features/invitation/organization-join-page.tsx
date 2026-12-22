import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { buttonVariants } from "@ren/ui/button"
import { AccountFooter, AuthActions, AuthAvatar, AuthLayout, GoogleButton } from "../../components/auth-layout.js"
import { useSession } from "../../lib/auth.js"
import { RouterContext } from "../../lib/router-context.js"
import { JoinButton, Unavailable } from "./invitation-layout.js"

const unavailable = {
  expired: "This link has expired",
  revoked: "This link was revoked",
  invalid: "We couldn’t find this link",
}

export function OrganizationJoinPage(props: { token: string }) {
  const { api, auth } = RouterContext.useRouterContext()
  const session = useSession(auth)
  const preview = useQuery({ ...api["organization-join-link"].preview.queryOptions(props), retry: false })
  if (!preview.isSuccess) return <Unavailable preview={preview} loading="Join an organization" />
  const { state, organization, inviter, spaces } = preview.data
  if (state !== "pending" || !organization)
    return (
      <Unavailable
        title={unavailable[state === "pending" ? "invalid" : state]}
        description={organization ? `Ask an admin of ${organization.name} for a new link.` : "Ask for a new link."}
      />
    )
  const destination = { redirect: `/join/${props.token}` }
  const remember = () => auth.$fetch("/join-link/remember", { method: "POST", body: { token: props.token } })
  const onClick = () => void remember()
  return (
    <AuthLayout
      title={`Join ${organization.name}`}
      description={inviter ? `${inviter.name} invited you` : "You’re invited"}
      legal={session ? "browse" : "signup"}
      footer={session ? null : <AccountFooter to="/login" destination={destination} onClick={onClick} />}
    >
      <AuthAvatar name={organization.name} />
      {spaces.length ? (
        <p className="text-center text-sm text-muted-foreground">
          You’ll join {spaces.map((space) => space.name).join(", ")}
        </p>
      ) : null}
      {session ? (
        <JoinButton key={props.token} {...props} name={organization.name} resource="organization-join-link" />
      ) : (
        <AuthActions>
          <GoogleButton destination={destination} before={remember} />
          <Link to="/signup" search={destination} onClick={onClick} className={signup}>
            Sign up with email
          </Link>
        </AuthActions>
      )}
    </AuthLayout>
  )
}

const signup = buttonVariants({ variant: "secondary", className: "h-10 w-full" })
