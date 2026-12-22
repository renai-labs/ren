import { createFileRoute } from "@tanstack/react-router"
import { Routing } from "../../../lib/routing.js"
import { useMutation } from "@tanstack/react-query"
import { Onboarding } from "@ren/schema/onboarding"
import { Schema } from "effect"
import { RouterContext } from "../../../lib/router-context.js"
import { HomePage } from "../../../features/session/home-page.js"
import { pickerPageSize } from "../../../lib/pagination.js"
import { ChatQueries } from "../../../lib/chat-queries.js"
import { Loader } from "../../../lib/loader.js"
import { Drafts } from "../../../lib/drafts.js"

export const Route = createFileRoute("/_authed/_shell/")({
  validateSearch: Routing.search({
    spaceId: Routing.text,
    prompt: Routing.text,
    artifact: Routing.text,
    artifactName: Routing.text,
    draft: Routing.text,
    onboarding: Schema.optional(Onboarding.ReportedStep),
  }),
  head: () => ({ meta: [{ title: "New chat · Ren" }] }),
  loader: (options) => {
    const context = options.context
    Loader.start(
      context.queryClient.query(context.api.space.list.queryOptions({ page: 1, pageSize: pickerPageSize })),
      ...ChatQueries.start(context, context.me.organization?.id),
    )
  },
  component: HomeRoute,
})

function HomeRoute() {
  const search = Route.useSearch()
  const complete = useMutation(RouterContext.useRouterContext().api.onboarding.complete.mutationOptions())
  const step = search.onboarding
  let draftKey = search.spaceId ? Drafts.space(search.spaceId) : Drafts.fresh
  if (search.prompt) draftKey = `new.space.${search.spaceId ?? ""}.artifact.${search.artifact ?? "create"}`
  if (search.draft) draftKey = Drafts.named(search.spaceId, search.draft)
  return (
    <HomePage
      key={[search.spaceId, search.artifact, search.prompt, search.draft].join(":")}
      draftKey={draftKey}
      onStarted={step && (() => complete.mutate({ step }))}
      initialDraft={Drafts.prefilled(search.prompt ?? "")}
      artifact={
        search.artifact && search.artifactName ? { id: search.artifact, title: search.artifactName } : undefined
      }
    />
  )
}
