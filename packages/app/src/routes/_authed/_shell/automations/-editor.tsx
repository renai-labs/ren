import { useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router"
import { SessionSheet } from "../../../../components/session-sheet.js"
import { AutomationEditor } from "../../../../features/automations/automation-editor.js"
import { Automations } from "../../../../lib/automations.js"
import { Routing } from "../../../../lib/routing.js"

const routes = {
  new: "/_authed/_shell/automations/new",
  organization: "/_authed/_shell/automations/$spaceId/$slug",
  space: "/_authed/_shell/spaces/$spaceId/automations/$slug",
} as const

export function EditorRoute(props: { scope: keyof typeof routes }) {
  const from = routes[props.scope]
  const params = useParams({ from })
  const search = useSearch({ from })
  const navigate = useNavigate({ from: useRouter().routesById[from].fullPath })
  const address = "slug" in params ? params : undefined
  return (
    <>
      <AutomationEditor
        key={address && `${address.spaceId}/${address.slug}`}
        spaceId={address?.spaceId}
        slug={address?.slug ?? Automations.newSlug}
        scoped={props.scope === "space"}
        search={search}
        onSearch={(patch, options) => void navigate({ ...options, search: (previous) => ({ ...previous, ...patch }) })}
      />
      {address ? (
        <SessionSheet
          sessionId={search.session}
          onClose={() => void navigate(Routing.closeRun)}
          title="Automation run"
          description="The chat this run started. Reply to continue it."
        />
      ) : null}
    </>
  )
}
