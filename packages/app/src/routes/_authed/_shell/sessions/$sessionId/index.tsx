import { createFileRoute } from "@tanstack/react-router"
import { Session } from "@ren/schema/session"
import { Routing } from "../../../../../lib/routing.js"
import { ChatPage } from "../../../../../features/session/chat-page.js"
import { startingChat } from "../../../../../lib/chat.js"
import { ChatQueries } from "../../../../../lib/chat-queries.js"
import { Loader } from "../../../../../lib/loader.js"

export const Route = createFileRoute("/_authed/_shell/sessions/$sessionId/")({
  head: () => ({ meta: [{ title: "Chat · Ren" }] }),
  validateSearch: Routing.search({ child: Routing.text }),
  loader: (options) => {
    const context = options.context
    const idOrSlug = options.params.sessionId
    if (startingChat(Session.ID.make(idOrSlug))?.done !== false)
      Loader.start(context.queryClient.query(context.api.session.get.queryOptions({ idOrSlug })))
    Loader.start(...ChatQueries.start(context, context.me.organization?.id))
  },
  component: ChatPage,
})
