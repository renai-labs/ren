import { createFileRoute } from "@tanstack/react-router"
import { SpaceUsageTab } from "../../../../../features/usage/usage-pages.js"
import { loadUsage, usage } from "../../-scoped.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/usage")({
  head: () => ({ meta: [{ title: "Usage · Space · Ren" }] }),
  ...usage,
  loader: (options) => loadUsage(options.context, options.deps.search, options.params.spaceId),
  wrapInSuspense: false,
  component: Usage,
})

function Usage() {
  const spaceId = Route.useParams().spaceId
  return <SpaceUsageTab key={spaceId} spaceId={spaceId} />
}
