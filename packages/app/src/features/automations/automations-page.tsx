import { Link, linkOptions, useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router"
import {
  IconClock,
  IconWebhook,
  IconCode,
  IconCopy,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react"
import { cn } from "cn"
import { buttonVariants } from "@ren/ui/button"
import { TableCell, TableRow } from "@ren/ui/table"
import { Tabs, TabsContent } from "@ren/ui/tabs"
import { RelativeTime } from "@ren/util/relative-time"
import { localTimeZone } from "@ren/ui/time"
import { AppIcon } from "../../components/app-icon.js"
import { EmptyState, LoadFailure } from "../../components/empty-state.js"
import { rowLink } from "../../components/file-table.js"
import { NextPage } from "../../components/load-more.js"
import {
  DataTable,
  Page,
  PageActions,
  PageTabs,
  PageTabsList,
  TableCard,
  TableSample,
  SectionLoading,
} from "../../components/page.js"
import { RowMenu, type RowMenuItem } from "../../components/row-menu.js"
import { applyToRows, RowCheck, RowSelection } from "../../components/row-selection.js"
import { SpaceLabel } from "../../components/space-label.js"
import { Automations, type Automation } from "../../lib/automations.js"
import { pageLayouts } from "../../lib/page-layout.js"
import { RouterContext } from "../../lib/router-context.js"
import { describe } from "../../lib/schedules.js"
import { editorLink, useAutomationActions, useAutomationLists, type Saved } from "../../lib/use-automations.js"
import { useNow } from "../../lib/use-now.js"
import { Webhooks } from "../../lib/webhooks.js"

function NewAutomationButton(props: { spaceId: string | undefined }) {
  const link = props.spaceId
    ? editorLink({ spaceId: props.spaceId, slug: Automations.newSlug }, { scoped: true })
    : linkOptions({ to: "/automations/new" })
  return (
    <Link {...link} className={buttonVariants()}>
      <IconPlus data-icon="inline-start" />
      New automation
    </Link>
  )
}

const dots = { attention: "bg-chart-3", active: "bg-chart-2", off: "bg-muted-foreground/40" } as const

function AppLogo(props: { appId: string; name: string }) {
  const app = RouterContext.useRead((api) => api.app.get, { idOrSlug: props.appId })
  return <AppIcon name={props.name} icon={app.data?.icon} size="sm" className="shrink-0" />
}

type Actions = ReturnType<typeof useAutomationActions>

export function AutomationMenu(props: {
  automation: Automation
  actions: Actions
  editor?: { name: string; changed: boolean; onOpen: (saved: Saved) => void; onDeleted: () => void }
}) {
  const { automation, actions, editor } = props
  const name = editor?.name ?? automation.name
  const items: RowMenuItem[] = []
  if (!editor) {
    const active = automation.active
    items.push({
      label: active ? "Turn off" : "Turn on",
      icon: active ? IconPlayerPause : IconPlayerPlay,
      disabled: !Automations.canSwitch(automation),
      onSelect: () => actions.setActive(automation),
    })
    items.push({ label: "Test now", icon: IconPlayerPlay, onSelect: () => actions.test(automation) })
  }
  if (!editor?.changed)
    items.push({ label: "Duplicate", icon: IconCopy, onSelect: () => actions.duplicate(automation, editor?.onOpen) })
  items.push({ label: "Copy as JSON", icon: IconCode, onSelect: () => actions.copyJson(automation) })
  const confirm = {
    title: `Delete ${name}?`,
    description: `Its ${editor ? "triggers stop" : "trigger stops"} and its webhook URL stops working. Chats it started stay.`,
    action: "Delete",
  }
  const remove = () => actions.remove(automation).then(editor?.onDeleted)
  items.push({ label: "Delete", icon: IconTrash, onSelect: remove, confirm })
  return (
    <RowMenu label={`${name} actions`} className={editor ? undefined : "flex text-muted-foreground"} items={items} />
  )
}

function AutomationRow(props: {
  automation: Automation
  scoped: boolean
  now: number
  actions: Actions
  zone: string
}) {
  const automation = props.automation
  const status = Automations.statusOf(automation)
  const { schedule, webhook } = automation
  const preset = webhook?.preset
  const Icon = schedule ? IconClock : IconWebhook
  const next = schedule?.status === "active" && schedule.nextRunAt
  const last = webhook?.lastRequest
  const desktopCell = (value: React.ReactNode, className?: string) => (
    <TableCell className={cn("text-muted-foreground max-md:hidden", className)}>{value}</TableCell>
  )
  const request = last
    ? `${Webhooks.outcomes[last.outcome].label} ${RelativeTime.format(last.receivedAt, props.now)}`
    : "—"
  return (
    <TableRow className="relative cursor-pointer">
      <TableCell className="max-w-80 max-md:max-w-40">
        <RowCheck id={automation.source.id} name={automation.name} />
        <span className="flex min-w-0 items-center gap-3">
          {preset ? (
            <AppLogo appId={preset.appId} name={preset.appName} />
          ) : (
            <Icon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <Link {...editorLink(automation.source, props)} className={rowLink}>
            {automation.name}
          </Link>
        </span>
      </TableCell>
      {props.scoped ? null : desktopCell(<SpaceLabel spaceId={automation.source.spaceId} />, "max-w-48")}
      {schedule ? desktopCell(describe(schedule.when, props.zone), "max-w-56 truncate") : desktopCell(request)}
      {schedule ? (
        <TableCell className="text-muted-foreground tabular-nums">
          {next ? RelativeTime.format(next, props.now) : "—"}
        </TableCell>
      ) : null}
      <TableCell>
        <span className="flex items-center gap-2">
          <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dots[status.tone])} />
          {status.label}
        </span>
      </TableCell>
      <TableCell>
        <span className="relative flex justify-end">
          <AutomationMenu automation={automation} actions={props.actions} />
        </span>
      </TableCell>
    </TableRow>
  )
}

const desktop = (label: string) => ({ label, className: "max-md:hidden" })

function AutomationsList(props: {
  spaceId: string | undefined
  kind: Automations.ListKind
  onKind: (kind: unknown) => void
}) {
  const { kind, spaceId } = props
  const { platform } = RouterContext.useRouterContext()
  const lists = useAutomationLists(spaceId)
  const list = lists[kind]
  const items = list.data?.items
  const tabs = {
    schedules: ["Schedules", lists.schedules.data?.total],
    webhooks: ["Webhooks", lists.webhooks.data?.total],
  } as const
  const scoped = spaceId !== undefined
  const schedules = kind === "schedules"
  const row = { scoped, now: useNow(), actions: useAutomationActions(), zone: schedules ? localTimeZone() : "" }
  const columns = [
    "Name",
    ...(scoped ? [] : [desktop("Space")]),
    ...(schedules ? [desktop("Frequency"), "Next run"] : [desktop("Last request")]),
    "Status",
    { label: "", className: "w-10" },
  ]
  const table = () => {
    if (!items)
      return <TableSample columns={columns.map((column) => (typeof column === "string" ? column : column.label))} />
    if (!items.length)
      return (
        <EmptyState
          page
          icon={schedules ? <IconClock /> : <IconWebhook />}
          title={`No ${kind} yet`}
          action={<NewAutomationButton spaceId={spaceId} />}
        >
          {schedules ? "Run an agent at set times." : "Run an agent when another app sends a request."}
        </EmptyState>
      )
    return (
      <RowSelection
        label={kind}
        name={(item) => item.name}
        rows={items}
        id={(item) => item.source.id}
        copy={{ "Copy links": ({ source }) => `${platform.appUrl}/automations/${source.spaceId}/${source.slug}` }}
        actions={(selected) => {
          const options: RowMenuItem[] = []
          for (const active of [true, false]) {
            const changing = selected.filter((item) => item.active !== active)
            if (!changing.length || !changing.every(Automations.canSwitch)) continue
            options.push({
              label: active ? "Turn on" : "Turn off",
              icon: active ? IconPlayerPlay : IconPlayerPause,
              onSelect: () =>
                applyToRows(
                  changing,
                  (item) => row.actions.switchActive(item.source, { active }),
                  active ? "Automations turned on" : "Automations turned off",
                ),
            })
          }
          return options
        }}
        remove={{
          action: "Delete",
          description: schedules
            ? "Scheduled runs stop. Existing chats stay."
            : "Webhook URLs stop working. Existing chats stay.",
          run: (selected) => applyToRows(selected, (item) => row.actions.archive(item.source), "Automations deleted"),
        }}
      >
        <TableCard scroll>
          <DataTable data-selectable="" headerClassName="hover:bg-transparent" columns={columns}>
            {items.map((automation) => (
              <AutomationRow key={automation.source.id} automation={automation} {...row} />
            ))}
          </DataTable>
        </TableCard>
      </RowSelection>
    )
  }
  return (
    <Tabs value={kind} onValueChange={props.onKind} className="min-h-0 flex-1">
      <PageTabs>
        <PageTabsList items={tabs} />
      </PageTabs>
      <PageActions>
        <NewAutomationButton spaceId={spaceId} />
      </PageActions>
      <TabsContent value={kind} className="flex min-h-0 flex-1 flex-col">
        {list.isError && !items ? (
          <LoadFailure resource="automations" onRetry={() => void list.refetch()} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-4">
            <SectionLoading resource={kind} loading={!items} className="flex min-h-0 flex-1 flex-col">
              {table()}
            </SectionLoading>
            <NextPage list={list} />
          </div>
        )}
      </TabsContent>
    </Tabs>
  )
}

const globalList = "/_authed/_shell/automations/"
const spaceList = "/_authed/_shell/spaces/$spaceId/automations/"

function List(props: { from: typeof globalList | typeof spaceList }) {
  const from = props.from
  const params = useParams({ from })
  const spaceId = "spaceId" in params ? params.spaceId : undefined
  const kind = useSearch({ from, select: (search) => search.kind })
  const navigate = useNavigate({ from: useRouter().routesById[from].fullPath })
  return (
    <AutomationsList
      spaceId={spaceId}
      kind={kind ?? "schedules"}
      onKind={(kind) => void navigate({ search: { kind: kind === "webhooks" ? "webhooks" : undefined } })}
    />
  )
}

export function AutomationsPage() {
  return (
    <div data-screen="automations" className="contents">
      <Page {...pageLayouts.automations} title="Automations">
        <List from={globalList} />
      </Page>
    </div>
  )
}

export function SpaceAutomationsTab() {
  return <List from={spaceList} />
}
