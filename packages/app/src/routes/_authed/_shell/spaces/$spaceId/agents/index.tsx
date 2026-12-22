import { createFileRoute } from "@tanstack/react-router"
import { AgentsView } from "../../../../../../features/agents/agent-page.js"
import { SpaceFrame } from "../../../../../../features/spaces/space-frame.js"
import { Agents } from "../../../../../../lib/agents.js"
import { Loader } from "../../../../../../lib/loader.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/agents/")({
  head: () => ({ meta: [{ title: "Agents · Space · Ren" }] }),
  loader: Loader.byParam("spaceId", Agents.listOptions),
  wrapInSuspense: false,
  component: SpaceAgents,
})

function SpaceAgents() {
  return <AgentsView spaceId={Route.useParams().spaceId} Tools={SpaceFrame.Tools} />
}
