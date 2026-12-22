import { createFileRoute } from "@tanstack/react-router"
import { Routing } from "../../../../lib/routing.js"
import { CredentialsSettingsPage } from "../../../../features/credentials/credentials-page.js"

export const Route = createFileRoute("/_authed/_shell/settings/credentials")({
  head: () => ({ meta: [{ title: "Credentials · Ren" }] }),
  validateSearch: Routing.search({ tab: Routing.choice("apps", "keys"), app: Routing.text }),
  component: CredentialsSettingsPage,
})
