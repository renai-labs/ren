import { createFileRoute } from "@tanstack/react-router"
import { SpaceChannelsTab } from "../../../../../features/spaces/space-directories.js"
import { Channels } from "../../../../../lib/channels.js"
import { Loader } from "../../../../../lib/loader.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/channels")({
  head: () => ({ meta: [{ title: "Channels · Space · Ren" }] }),
  loader: (options) => {
    const context = options.context
    Loader.start(
      context.queryClient.query(Channels.mappingsOptions(context.client, { spaceId: options.params.spaceId })),
      context.queryClient.query(Channels.installsOptions(context.api)),
    )
  },
  wrapInSuspense: false,
  component: SpaceChannelsTab,
})
