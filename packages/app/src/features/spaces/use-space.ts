import { useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
import type { AgentPage } from "@ren/client"
import { Agents } from "../../lib/agents.js"
import { RouterContext } from "../../lib/router-context.js"

const route = getRouteApi("/_authed/_shell/spaces/$spaceId")

export function useSpace() {
  const params = route.useParams()
  return useSuspenseQuery(RouterContext.useDetail((api) => api.space, params.spaceId)).data
}

export const spaceAgentsOptions = Agents.pickerOptions

const indexAgents = ({ items }: AgentPage) => ({
  names: new Map(items.map((agent) => [agent.id, agent.name])),
  descriptions: new Map(items.map((agent) => [agent.name, agent.description])),
  ids: new Map(items.map((agent) => [agent.name, agent.id])),
})

export type FactoryAgents = ReturnType<typeof indexAgents>

export function useFactoryAgents(spaceId: string) {
  const { api } = RouterContext.useRouterContext()
  return useQuery({ ...spaceAgentsOptions(api, spaceId), select: indexAgents })
}
