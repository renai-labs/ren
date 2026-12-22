export * as Agents from "./agents.js"

import type { AgentInfo } from "@ren/client"
import { SessionModel } from "@ren/schema/session/model"
import { pickerPageSize } from "./pagination.js"
import type { Runtime } from "./runtime.js"

export const link = (spaceId: string, agentId: string) =>
  ({ to: "/spaces/$spaceId/agents/$agentId", params: { spaceId, agentId } }) as const

export const listOptions = (api: Runtime.Context["api"], spaceId: string) =>
  api.agent.list.queryOptions({ spaceId, page: 1, pageSize: pickerPageSize })

export const pickerOptions = (api: Runtime.Context["api"], spaceId?: string) =>
  api.agent.list.queryOptions({ page: 1, pageSize: pickerPageSize, isSubagent: false, ...(spaceId && { spaceId }) })

export const inheritedModel = (agent: Pick<AgentInfo, "isSubagent">) =>
  agent.isSubagent ? "Parent agent’s model" : "Space default"

export function modelLookup(models: ReadonlyArray<SessionModel.Choice>) {
  const choices = new Map(models.map((model) => [SessionModel.key(model), model]))
  return (model: AgentInfo["settings"]["model"]) =>
    model && choices.get(SessionModel.key({ providerID: model.endpointId, id: model.modelId }))
}

export const source = (agent: AgentInfo, spaceId: string, spaceName: (id: string) => string | undefined) => {
  if (agent.ownerSpaceId === null) return "Built-in"
  if (agent.ownerSpaceId === spaceId) return "This space"
  return `Shared from ${spaceName(agent.ownerSpaceId) ?? "another space"}`
}

export const archiveConfirmation = (agent: AgentInfo) => ({
  title: `Archive “${agent.name}”?`,
  description:
    "Schedules that use it pause, webhook requests to it are skipped, open chats fall back to Ren, it leaves the factory.",
  action: "Archive",
})
