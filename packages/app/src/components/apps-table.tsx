import type { ReactNode } from "react"
import { IconArrowUpRight, IconPlug, IconPlus, IconUserPlus } from "@tabler/icons-react"
import { AppIcon } from "./app-icon.js"
import { catalogRow, ResourceLabel } from "./app-list.js"
import { actionsColumn, ResourceTable, RowName, textColumn } from "./resource-table.js"
import { RowMenu, type RowMenuItem } from "./row-menu.js"
import { StatusBadge, type StatusTone } from "./status-badge.js"
import type { CatalogApp } from "../lib/apps.js"
import { Platform } from "../platform/platform.js"
import { plural } from "../lib/format.js"
import { Apps, type AppProfileInfo } from "@ren/client"

export type AppsTableRow = {
  app: CatalogApp
  profiles: ReadonlyArray<AppProfileInfo>
  usedIn: string
  needs?: ReadonlyArray<CatalogApp>
  bundle?: { total: number; signIn: ReadonlyArray<CatalogApp> } | undefined
  partOf?: ReadonlyArray<string>
}

function AppName(props: AppsTableRow) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <AppIcon {...props.app} />
      <ResourceLabel name={<RowName name={props.app.name} />} className="flex-initial">
        {plural(props.profiles.length, "account")}
      </ResourceLabel>
    </span>
  )
}

export type Badge = { tone: StatusTone; label: string; title?: string }

const rowBadge = ({ app, profiles, bundle, needs = [] }: AppsTableRow): Badge => {
  const status = Apps.statusOf(app, profiles)
  const names = (apps: readonly CatalogApp[]) => Apps.listNames(apps.map((each) => each.name))
  if (needs.length > 0 && (bundle || status === "connected")) {
    const title = `Needs ${names(needs)}`
    return { tone: "warn", label: needs.length === 1 ? title : `Needs ${needs.length} apps`, title }
  }
  if (bundle) {
    const waiting = bundle.signIn.length
    if (waiting === 0) return { tone: "ok", label: "Ready" }
    const verb = waiting === 1 ? "needs sign-in" : "need sign-in"
    return { tone: "warn", label: `${waiting} ${verb}`, title: `${names(bundle.signIn)} ${verb}` }
  }
  if (status === "expired" && profiles.length > 1) {
    const expired = profiles.filter((profile) => Apps.statusOf(app, [profile]) === "expired").length
    return { tone: "warn", label: `${expired} of ${profiles.length} need sign-in` }
  }
  return { tone: Apps.isReady(status) ? "ok" : "warn", label: Apps.statusLabel[status] }
}

type Actions = {
  onOpen: (appId: string) => void
  onNew: (appId: string) => void
  onAdd?: ((appId: string) => void) | undefined
  remove?: ((row: AppsTableRow) => RowMenuItem | undefined) | undefined
}

const rowMenuItems = (row: AppsTableRow, props: Actions): ReadonlyArray<RowMenuItem> => {
  const related = (apps: readonly CatalogApp[] = [], verb: string, icon: RowMenuItem["icon"]) => {
    const add = props.onAdd
    return add ? apps.map((app) => ({ label: `${verb} ${app.name}`, icon, onSelect: () => add(app.id) })) : []
  }
  const remove = props.remove?.(row)
  return [
    { label: "Open", icon: IconArrowUpRight, onSelect: () => props.onOpen(row.app.id) },
    ...(row.bundle ? [] : [{ label: "New account", icon: IconUserPlus, onSelect: () => props.onNew(row.app.id) }]),
    ...related(row.needs, "Add", IconPlus),
    ...related(row.bundle?.signIn, "Connect", IconPlug),
    ...(remove ? [remove] : []),
  ]
}

export function appRowActions(row: AppsTableRow, actions: Actions) {
  const badge = rowBadge(row)
  return {
    ...catalogRow(row.app, (app) => actions.onOpen(app.id)),
    action: <RowMenu label={`${row.app.name} actions`} items={rowMenuItems(row, actions)} />,
    attention: badge.tone !== "ok",
    attentionLabel: badge.title ?? badge.label,
    badge,
  }
}

export function AppsTable(props: Actions & { rows: AppsTableRow[]; empty: ReactNode }) {
  const platform = Platform.usePlatform()
  const rows = props.rows.map((row) => ({ id: row.app.id, row, ...appRowActions(row, props) }))
  type Row = (typeof rows)[number]
  return (
    <ResourceTable
      fixed
      empty={props.empty}
      rows={rows}
      selection={{
        label: "apps",
        name: (item) => item.row.app.name,
        copy: {
          "Copy links": (item) => `${platform.appUrl}/apps/${item.id}`,
          "Copy names": (item) => item.row.app.name,
        },
      }}
      onOpen={(item) => item.onOpen()}
      columns={{
        App: ({ row }) => <AppName {...row} />,
        "Used in": textColumn<Row>(({ row }) => row.usedIn, "w-1/3"),
        Status: {
          width: "w-1/4",
          title: (row) => row.attentionLabel,
          cell: ({ badge }) => (
            <StatusBadge tone={badge.tone} className="max-w-full justify-start">
              <span className="truncate">{badge.label}</span>
            </StatusBadge>
          ),
        },
        "": actionsColumn<Row>((row) => row.action),
      }}
    />
  )
}
