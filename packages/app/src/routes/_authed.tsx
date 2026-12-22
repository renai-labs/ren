import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import { AppBoot } from "../components/app-boot.js"
import { authKeys, sessionOptions } from "../lib/auth.js"
import { Loader } from "../lib/loader.js"

export const Route = createFileRoute("/_authed")({
  beforeLoad: async (options) => {
    const queryClient = options.context.queryClient
    const location = options.location
    const profile = options.context.api.me.get.queryOptions()
    // oxlint-disable-next-line ren/no-comments -- A reload paints from the profile the last page load kept, while the session and the profile load behind it. Runtime runs this guard again when that session turns out to be gone.
    const cached =
      queryClient.getQueryData(authKeys.session()) === undefined
        ? queryClient.getQueryData(profile.queryKey)
        : undefined
    const kept = cached?.organization ? cached : undefined
    const session = queryClient.query(sessionOptions(options.context.auth))
    const loaded = queryClient.query(profile)
    Loader.start(session, loaded)
    if (!kept && !(await session)) throw redirect({ to: "/login", search: { redirect: location.href } })
    const me = kept ?? (await loaded)
    if (me.organization || location.pathname === "/organizations/new") return { me }
    const invitations = await queryClient.query({
      queryKey: authKeys.invitations(),
      queryFn: () => options.context.auth.organization.listUserInvitations(),
    })
    const pending = invitations.data?.find((invitation) => invitation.status === "pending")
    if (pending) throw redirect({ to: "/invites/accept", search: { id: pending.id, redirect: location.href } })
    throw redirect({ to: "/organizations/new" })
  },
  pendingComponent: AppBoot,
  component: Outlet,
})
