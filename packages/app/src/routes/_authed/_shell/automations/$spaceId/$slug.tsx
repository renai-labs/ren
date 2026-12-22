import { createFileRoute } from "@tanstack/react-router"
import { EditorRoute } from "../-editor.js"
import { Automations } from "../../../../../lib/automations.js"

export const Route = createFileRoute("/_authed/_shell/automations/$spaceId/$slug")({
  head: () => ({ meta: [{ title: "Automation · Ren" }] }),
  validateSearch: Automations.EditorSearch,
  component: () => <EditorRoute scope="organization" />,
})
