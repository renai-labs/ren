import { Settings } from "@ren/schema/settings"
import { Struct } from "effect"
import { TimeZonePicker } from "../../components/time-zone-picker.js"
import { useSuspenseQuery } from "@tanstack/react-query"
import { toast } from "@ren/ui/sonner"
import { InstructionsField } from "../../components/instructions-field.js"
import { DefaultModelRow, NameRow } from "../../components/preference-rows.js"
import { Page, Row, Rows, Section } from "../../components/page.js"
import { settingsPages } from "../../lib/page-layout.js"
import { ResourceAvatar } from "../../components/resource-avatar.js"
import { ResourceIconPicker } from "../../components/resource-icon-picker.js"
import { useMe } from "../../lib/use-me.js"
import { modelsProbe } from "../../lib/use-models.js"
import { useOrganizationSettings } from "../../lib/use-settings.js"
import { authKeys } from "../../lib/auth.js"
import { RouterContext } from "../../lib/router-context.js"

export function GeneralSettingsPage() {
  const { api, auth, queryClient } = RouterContext.useRouterContext()
  const organization = useMe().organization
  const models = useSuspenseQuery(api.chat.models.queryOptions({ id: modelsProbe })).data.models
  const settings = useOrganizationSettings()
  const change = async (data: { name: string } | { logo: string | null }) => {
    const result = await auth.organization.update({ organizationId: organization.id, data })
    if (result.error !== null) {
      if ("logo" in data) throw new Error(result.error.message ?? "Couldn’t change the logo")
      toast.error(result.error.message ?? "Failed to update organization")
      return
    }
    const keys = [api.me.get.queryKey(), authKeys.organization(organization.id)]
    // ast-grep-ignore: no-manual-invalidation -- the organization changes through Better Auth
    await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
  }
  return (
    <Page {...settingsPages.general}>
      <Rows>
        <Row title="Logo" description="Shown in the sidebar and wherever your organization appears.">
          <ResourceIconPicker
            label="Organization logo"
            className="rounded-lg"
            value={organization.logo}
            disabled={settings.readOnly}
            onChange={(logo) => change({ logo })}
          >
            <ResourceAvatar
              icon={organization.logo}
              fallback={organization.name.charAt(0).toUpperCase()}
              className="size-9 rounded-lg"
            />
          </ResourceIconPicker>
        </Row>
        <NameRow value={organization.name} readOnly={settings.readOnly} onCommit={(name) => change({ name })} />
        <Row title="Timezone" description="Agents, shells and new schedules use it.">
          <TimeZonePicker
            defaultZone={Settings.defaultTimezone}
            value={settings.current.timezone ?? ""}
            disabled={settings.readOnly}
            onChange={(timezone) =>
              void settings.replace(
                timezone ? { ...settings.current, timezone } : Struct.omit(settings.current, ["timezone"]),
              )
            }
          />
        </Row>
        <DefaultModelRow
          description="New chats start with it unless a space sets its own."
          models={models}
          settings={settings}
        />
      </Rows>
      <Section
        title="Instructions"
        description="Shared guidance for every agent in your organization. Spaces can add their own."
      >
        <InstructionsField
          label="Instructions"
          {...settings.instructions}
          placeholder={"# Organization instructions\n\n- Conventions every agent should follow."}
        />
      </Section>
    </Page>
  )
}
