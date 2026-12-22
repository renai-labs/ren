import { SessionPages } from "@ren/client/react"
import { createFileRoute } from "@tanstack/react-router"
import { Routing } from "../../../../../lib/routing.js"
import { SpaceInbox } from "../../../../../features/spaces/space-inbox.js"
import { Loader } from "../../../../../lib/loader.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/")({
  head: () => ({ meta: [{ title: "Inbox · Space · Ren" }] }),
  validateSearch: Routing.search({ chats: Routing.choice("mine"), session: Routing.text }),
  loaderDeps: (options) => ({ mine: options.search.chats === "mine" }),
  loader: (options) => {
    Loader.start(
      options.context.queryClient.infiniteQuery(
        SessionPages.options(options.context.client, {
          spaceId: [options.params.spaceId],
          ...(options.deps.mine && SessionPages.own(options.context.me.user.id)),
        }),
      ),
    )
  },
  wrapInSuspense: false,
  component: Inbox,
})

function Inbox() {
  const navigate = Route.useNavigate()
  const search = Route.useSearch()
  return (
    <SpaceInbox
      key={Route.useParams().spaceId}
      mine={search.chats === "mine"}
      onMineChange={(mine) =>
        void navigate({
          search: (previous) => ({ ...previous, chats: mine ? ("mine" as const) : undefined }),
          replace: true,
        })
      }
      session={search.session}
      onSessionChange={(session, options) => void navigate(Routing.session(session, options))}
    />
  )
}
