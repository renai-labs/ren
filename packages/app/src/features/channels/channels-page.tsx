import { useSuspenseQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { IconChevronRight } from "@tabler/icons-react"
import { ChannelMark } from "../../components/channel-mark.js"
import { Page, Row, Rows, Section } from "../../components/page.js"
import { pageLayouts } from "../../lib/page-layout.js"
import { Channels } from "../../lib/channels.js"
import { RouterContext } from "../../lib/router-context.js"

export function ChannelsSettingsPage() {
  const { api } = RouterContext.useRouterContext()
  const installs = useSuspenseQuery(Channels.installsOptions(api)).data.items
  const offered = useSuspenseQuery(api["channel-connect"]["channel-provider"].list.queryOptions()).data.items
  const installedBy = new Map(installs.map((install) => [install.provider, install]))
  const offeredIds = new Set(offered.map((provider) => provider.id))
  const sections = Channels.sections
    .map((section) => ({
      title: section.title,
      rows: section.providers
        .map((id) => ({
          provider: Channels.byId[id],
          installed: installedBy.get(id),
          offered: offeredIds.has(id),
        }))
        .filter((row) => row.installed !== undefined || row.offered),
    }))
    .filter((section) => section.rows.length > 0)
  return (
    <Page {...pageLayouts.channels} title="Channels" description="Invoke Ren from where your team already works.">
      {sections.length === 0 ? (
        <p data-slot="settings-empty" className="rounded-xl border py-8 text-center text-sm text-muted-foreground">
          No channels are set up on this server yet.
        </p>
      ) : null}
      {sections.map((section) => (
        <Section key={section.title} title={section.title}>
          <Rows>
            {section.rows.map((row) => (
              <Row
                key={row.provider.id}
                title={row.provider.title}
                media={<ChannelMark provider={row.provider.id} className="size-6" />}
                description={
                  row.installed ? (
                    <span>
                      <span className="text-chart-2">Connected</span> · {row.installed.name}
                    </span>
                  ) : (
                    "Not connected"
                  )
                }
                render={<Link to="/settings/channels/$provider" params={{ provider: row.provider.id }} />}
              >
                <span className="flex items-center gap-1 text-muted-foreground">
                  {row.installed ? "Configure" : null}
                  <IconChevronRight className="size-4" />
                </span>
              </Row>
            ))}
          </Rows>
        </Section>
      ))}
    </Page>
  )
}
