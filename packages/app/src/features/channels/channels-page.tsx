import { Link } from "@tanstack/react-router"
import { IconChevronRight } from "@tabler/icons-react"
import { EmptyState } from "../../components/empty-state.js"
import { Page, Row, Rows } from "../../components/page.js"
import { settingsPages } from "../../lib/page-layout.js"
import { Channels } from "../../lib/channels.js"
import { RouterContext } from "../../lib/router-context.js"

export function ChannelsSettingsPage() {
  const catalog = Channels.useCatalog(RouterContext.useRouterContext().api)
  const rows = Object.values(catalog).filter((row) => row.install ?? row.offered)
  return (
    <Page {...settingsPages.channels}>
      {rows.length === 0 ? <EmptyState>No channels are set up on this server yet.</EmptyState> : null}
      {rows.map(({ section, id, title, install, Mark }) => (
        <Rows key={id} title={section}>
          <Row
            title={title}
            media={<Mark className="size-6" />}
            description={
              install ? (
                <span>
                  <span className="text-chart-2">Connected</span> · {install.name}
                </span>
              ) : (
                "Not connected"
              )
            }
            render={<Link to="/settings/channels/$provider" params={{ provider: id }} />}
          >
            <span className="flex items-center gap-1 text-muted-foreground">
              {install ? "Configure" : null}
              <IconChevronRight className="size-4" />
            </span>
          </Row>
        </Rows>
      ))}
    </Page>
  )
}
