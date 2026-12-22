import { Page } from "../../components/page.js"
import { settingsPages } from "../../lib/page-layout.js"
import { PermissionRules } from "../../components/permission-rules.js"
import { useOrganizationSettings } from "../../lib/use-settings.js"

export function PermissionsSettingsPage() {
  const settings = useOrganizationSettings("Couldn’t save the permissions")
  return (
    <Page {...settingsPages.permissions}>
      <PermissionRules {...settings.permissions} scopeName="Your organization" />
    </Page>
  )
}
