import { createFileRoute } from "@tanstack/react-router"
import { EditorRoute } from "../../../automations/-editor.js"
import { Automations } from "../../../../../../lib/automations.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/automations/$slug")({
  head: () => ({ meta: [{ title: "Automation · Space · Ren" }] }),
  validateSearch: Automations.EditorSearch,
  wrapInSuspense: false,
  component: () => <EditorRoute scope="space" />,
})
