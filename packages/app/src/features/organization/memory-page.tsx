import { getRouteApi } from "@tanstack/react-router"
import { MemoryFiles } from "../../components/memory-files.js"
import { Page } from "../../components/page.js"
import { settingsPages } from "../../lib/page-layout.js"

const route = getRouteApi("/_authed/_shell/settings/memory")

export function MemorySettingsPage() {
  const search = route.useSearch()
  return (
    <Page {...settingsPages.memory}>
      <MemoryFiles key={search.folder ?? ""} folder={search.folder ?? ""} file={search.file} />
    </Page>
  )
}
