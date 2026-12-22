import { queryOptions, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { organizationOptions } from "./auth.js"
import { isRole } from "./format.js"
import { useSpaces } from "./use-spaces.js"
import { useMe } from "./use-me.js"
import { RouterContext } from "./router-context.js"

export type Member = ReturnType<typeof useMembers>["members"][number]

export function useMemberOptions() {
  const { auth } = RouterContext.useRouterContext()
  const me = useMe()
  return queryOptions({
    ...organizationOptions(auth, me.organization.id),
    select: (organization) =>
      organization.members.map((member) => ({
        id: member.userId,
        memberId: member.id,
        name: member.user.name || member.user.email,
        email: member.user.email,
        image: member.user.image ?? undefined,
        role: member.role.split(",").find(isRole) ?? ("member" as const),
      })),
  })
}

export function useMembers() {
  const members = useSuspenseQuery(useMemberOptions()).data
  const byId = new Map(members.map((member) => [member.id, member]))
  return { members, byId, member: (userId: string | null | undefined) => (userId ? byId.get(userId) : undefined) }
}

export function useRefreshMembers() {
  const { auth } = RouterContext.useRouterContext()
  const me = useMe()
  const queryClient = useQueryClient()
  return () =>
    // ast-grep-ignore: no-manual-invalidation -- members and invitations change through Better Auth
    queryClient.invalidateQueries({ queryKey: organizationOptions(auth, me.organization.id).queryKey })
}

export function useAddableSpaces() {
  const spaces = useSpaces().joined.filter((space) => space.kind === "shared" && space.canAddMember)
  const general = spaces.reduce<(typeof spaces)[number] | undefined>(
    (oldest, space) => (!oldest || space.createdAt < oldest.createdAt ? space : oldest),
    undefined,
  )
  return { spaces, general }
}
