import { Selection } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import { AgentIdentity } from "@ren/schema/agent/identity"
import { SessionModel } from "@ren/schema/session/model"
import { useQuery } from "@tanstack/react-query"
import { modelRef } from "../components/model-picker.js"
import { ChatPreferences } from "./chat-preferences.js"
import { pickerPageSize } from "./pagination.js"
import { Preference } from "./preference.js"
import { RouterContext } from "./router-context.js"

const ren = "ren"

function useMainAgents(spaceId: string | undefined) {
  const { api } = RouterContext.useRouterContext()
  const query = useQuery({
    ...api.agent.list.queryOptions({
      page: 1,
      pageSize: pickerPageSize,
      isSubagent: false,
      ...(spaceId && { spaceId }),
    }),
    enabled: spaceId !== undefined,
  })
  return {
    loading: !query.data && !query.isError && query.fetchStatus !== "paused",
    listed: query.data?.items
      .toSorted((left, right) => Number(left.name !== ren) - Number(right.name !== ren))
      .map((agent) => ({
        id: agent.organizationId === null ? null : AgentIdentity.ID.make(agent.id),
        name: agent.name,
        model: agent.settings.model && modelRef(agent.settings.model),
      })),
  }
}

// oxlint-disable-next-line ren/no-comments -- The agent, model and effort of one composer: an open chat's, or a new chat's when `running` is absent.
export function useSelection(input: {
  readonly scope: string
  readonly spaceId: string | undefined
  readonly running?: (Selection.Running & { readonly agentId?: string | null | undefined }) | undefined
  readonly models: ReadonlyArray<SessionModel.Choice>
  readonly fallback: SessionModel.Ref | undefined
}) {
  const selection = ChatReact.useSelection(input.scope)
  const efforts = Preference.usePreference(ChatPreferences.modelEffort)
  const setPreference = Preference.useSetPreference()
  const { listed, loading } = useMainAgents(input.spaceId)
  const agents = listed ?? []
  const catalog: Selection.Catalog = { models: input.models, agents, fallback: input.fallback, efforts }
  const stored = agents.find((agent) => agent.id === input.running?.agentId)
  const running = input.running && { model: input.running.model, agent: input.running.agent ?? stored?.name }
  const shown = Selection.shown(catalog, selection.entry, running)
  const names = agents.map((agent) => agent.name)
  const isKnown = Boolean(listed) && (!running || Boolean(running.agent ?? selection.entry.pick))
  const chooseAgent = (name: string) => selection.update((entry) => Selection.pickAgent(catalog, entry, running, name))
  return {
    model: shown.model,
    agent: shown.agent,
    // oxlint-disable-next-line ren/no-comments -- Whether a message has to wait for the agents, so that it goes to the picked one.
    waiting: loading && (!running || Boolean(selection.entry.pick)),
    // oxlint-disable-next-line ren/no-comments -- Ren alone is no choice. A chat that another agent runs names it, also after that agent left the space.
    agents: isKnown && [shown.agent, ...names].some((name) => name !== ren) ? names : [],
    chooseAgent,
    cycleAgent: (direction: 1 | -1) => {
      const next = names.at((names.indexOf(shown.agent) + direction + names.length) % names.length)
      if (next) chooseAgent(next)
    },
    chooseModel: (model: SessionModel.Ref, effort: string | undefined) => {
      if (effort) setPreference(ChatPreferences.modelEffort, { ...efforts, [SessionModel.key(model)]: effort })
      selection.update((entry) => Selection.pickModel(catalog, entry, running, model, effort))
    },
    effortOf: (model: SessionModel.Choice) => efforts[SessionModel.key(model)],
    // oxlint-disable-next-line ren/no-comments -- What the next message switches the chat to, read when it is sent. Without the agents, a new chat starts with Ren and an open chat goes on as it is.
    switches: (options: { readonly reverted: boolean }) => {
      const next = Selection.submission(catalog, selection.read(), running, options)
      const agent = agents.find((each) => each.name === next.agent)
      if (running && next.agent && !agent) return {}
      return {
        ...(agent && { agent: { id: agent.id, name: agent.name } }),
        ...(next.model && { model: next.model }),
      }
    },
    promote: () => Selection.promote(catalog, selection.read()),
    replace: (entry: Selection.Entry) => void selection.update(() => entry),
    read: selection.read,
  }
}
