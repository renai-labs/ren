import { createFileRoute } from "@tanstack/react-router"
import { SpaceCredentialsTab } from "../../../../../features/spaces/space-directories.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/credentials")({
  head: () => ({ meta: [{ title: "Keys · Space · Ren" }] }),
  wrapInSuspense: false,
  component: SpaceCredentialsTab,
})
