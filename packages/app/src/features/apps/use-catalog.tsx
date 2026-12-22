import { IconPlus } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { AppRow, catalogRow, useOpenApp } from "../../components/app-list.js"
import { needsAttention, type CatalogApp } from "../../lib/apps.js"
import { useAppProfiles } from "../../lib/use-app-profiles.js"

export function useCatalogRows(apps: readonly CatalogApp[], onAdd: (app: CatalogApp) => void) {
  const open = useOpenApp()
  const ids = apps.map((app) => app.id)
  const profiles = useAppProfiles(ids, { enabled: ids.length > 0 })
  return (app: CatalogApp) => {
    const label = `Add ${app.name} to a space`
    const action = (
      <Button variant="secondary" size="sm" data-app-add="" aria-label={label} onClick={() => onAdd(app)}>
        <IconPlus data-icon="inline-start" />
        Add
      </Button>
    )
    const attention = needsAttention(profiles.of(app.id))
    return <AppRow key={app.id} {...catalogRow(app, open)} attention={attention} action={action} />
  }
}
