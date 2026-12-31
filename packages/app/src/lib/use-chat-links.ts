import type { SessionLinksInfo } from "@ren/client"
import type { Session } from "@ren/schema/session"
import { useQuery } from "@tanstack/react-query"
import { RouterContext } from "./router-context.js"

const noLinks: SessionLinksInfo = { tasks: [], pullRequests: [], issues: [], threads: [] }

export function useChatLinks(sessionId: Session.ID) {
  const { api } = RouterContext.useRouterContext()
  const linked = useQuery(api.link.session.links.queryOptions({ id: sessionId }))
  const links = linked.data ?? noLinks
  const pulled = useQuery({
    ...api.link.session.pullRequests.queryOptions({ id: sessionId }),
    enabled: links.pullRequests.length > 0,
  })
  return {
    links,
    pulls: new Map(pulled.data?.map((pull) => [pull.url, pull])),
    refresh: () => {
      void linked.refetch()
      if (links.pullRequests.length > 0) void pulled.refetch()
    },
  }
}
