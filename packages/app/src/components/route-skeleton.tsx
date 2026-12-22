import { AppDetailSample } from "./app-detail.js"
import { AppListingSample } from "./app-list.js"
import { Loading } from "@ren/ui/loading"
import { Button, IconButton } from "@ren/ui/button"
import { Card } from "@ren/ui/card"
import { Separator } from "@ren/ui/separator"
import { Switch } from "@ren/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@ren/ui/tabs"
import { Channels } from "../lib/channels.js"
import { Routing } from "../lib/routing.js"
import { ChannelMark } from "./channel-mark.js"
import { IconCircle } from "@tabler/icons-react"
import { Checkbox } from "@ren/ui/checkbox"
import { Collapsible } from "@ren/ui/collapsible"
import { GroupHeader } from "./group-header.js"
import { ChatSkeleton, ComposerFrame, HomeFrame } from "./chat-skeleton.js"
import { PermissionRulesSample } from "./permission-rules.js"
import { Breadcrumb } from "./breadcrumb.js"
import { TaskLayout } from "./task-layout.js"
import {
  Page,
  PageActions,
  PageSkeleton,
  PageTabs,
  PageTabsList,
  Row,
  Rows,
  RowsSample,
  Section,
  TableSample,
  SectionLoading,
} from "./page.js"
import type { ComponentProps, ReactNode } from "react"
import { libraryPages, pageLayouts, settingsPages, spacePage, spacePages } from "../lib/page-layout.js"

// oxlint-disable-next-line ren/no-comments -- The frame of the real list (GroupHeader, and a row with the controls TaskRow has), so the rows land where the bars were.
function TasksSample() {
  const control = <IconButton icon={IconCircle} size="icon-sm" aria-label="Loading" />
  return (
    <div className="flex flex-col">
      {["Backlog", "In progress"].map((title) => (
        <Collapsible key={title} defaultOpen>
          <GroupHeader label={title} icon={IconCircle} count={4} />
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="flex h-(--ui-header) items-center ps-(--ui-gutter) pe-(--ui-space-xl) text-sm">
              <Checkbox className="ms-(--ui-space-xs) me-(--ui-space-sm) @max-sm/tasks:hidden" />
              {control}
              <span className="ms-(--ui-space-sm) me-(--ui-space-xs) w-[9ch] min-w-14 shrink-0 text-sm/[1] tracking-(--ui-id-tracking)">
                REN-{index + 1}
              </span>
              {control}
              <span className="ms-(--ui-space-sm) truncate ui-leading-tight font-medium">Task title for the team</span>
            </div>
          ))}
        </Collapsible>
      ))}
    </div>
  )
}

export function FactorySample() {
  return (
    <Card className="mt-4 min-h-120 flex-1 gap-0 py-0 contain-size">
      <div className="flex h-12 shrink-0 items-center justify-end border-b px-2">
        <Tabs value="flow">
          <TabsList>
            <TabsTrigger value="flow">Flow</TabsTrigger>
            <TabsTrigger value="spec">spec.yaml</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
    </Card>
  )
}

const taskSections = Object.entries({
  Properties: ["Backlog", "No priority", "No agent", "No assignee", "Set due date"],
  Links: ["Add link"],
  Labels: ["Add label"],
  Space: ["Task space"],
  Parent: ["No parent"],
})

const automationSections = Object.entries({ Properties: ["Active", "Working in", "Run history"] })

export function DetailSkeleton(props: { resource: "task" | "automation" }) {
  const task = props.resource === "task"
  const layout = task ? TaskLayout : TaskLayout.automation
  const name = task ? "Task" : "Automation"
  return (
    <Loading label={`Loading ${props.resource}`} className="flex min-h-0 flex-1 flex-col">
      <Breadcrumb.Header className={TaskLayout.header}>
        <span>{name}s</span>
        <span>{name} title</span>
      </Breadcrumb.Header>
      <div className={TaskLayout.scroller}>
        <div className={TaskLayout.body}>
          <article className={layout.article}>
            <h1 className="ui-heading font-semibold">{name} title</h1>
            <p className="text-muted-foreground">{task ? "Add description…" : "Trigger"}</p>
            <Separator />
            <h2 className="text-sm font-medium">{task ? "Activity" : "Instructions"}</h2>
            <p className="text-sm text-muted-foreground">
              {task ? "Someone created the task · a while ago" : "What should Ren do?"}
            </p>
          </article>
          <aside className={layout.aside}>
            {(task ? taskSections : automationSections).map(([title, rows]) => (
              <section key={title} className="flex flex-col">
                <h2 className={TaskLayout.sectionTitle}>{title}</h2>
                {rows.map((row) => (
                  <span key={row} className="flex h-8 items-center text-sm">
                    {row}
                  </span>
                ))}
              </section>
            ))}
          </aside>
        </div>
      </div>
    </Loading>
  )
}

const placeholder = (className: string) => (
  <div className={className}>
    <span />
  </div>
)
const skeletonTools = placeholder("h-(--ui-ctl-lg) w-56")
const inboxTabs = placeholder("min-h-7")

function pills(...labels: Array<string | readonly [string, number]>) {
  return (
    <div inert className="contents">
      <Tabs value="0">
        <PageTabsList items={Object.fromEntries(labels.entries())} />
      </Tabs>
    </div>
  )
}

const instructions = placeholder("group/instructions min-h-24 rounded-xl border bg-card p-4")

function SettingsSample() {
  return (
    <>
      <Rows>
        <Row title="Logo" description="Shown in the sidebar and wherever your organization appears.">
          <span className="size-(--ui-ctl-lg) rounded-lg" />
        </Row>
        <Row title="Name">{placeholder("h-(--ui-ctl) w-32")}</Row>
        <Row title="Default model" description="New chats start with it unless a space sets its own.">
          {placeholder("h-(--ui-ctl-lg) w-36")}
        </Row>
      </Rows>
      <Section
        title="Instructions"
        description="Shared guidance for every agent in your organization. Spaces can add their own."
      >
        {instructions}
      </Section>
    </>
  )
}

const drive = ["Name", "Date modified", "File size", ""]
const apps = ["App", "Used in", "Status", ""]
const memory = ["Name", "File size", ""]
const driveTabs = pills("Files", "Artifacts")
const automationTabs = pills(["Schedules", 0], ["Webhooks", 0])
type Sample = ComponentProps<typeof PageSkeleton>
const withTools = (children: ReactNode, tabs?: ReactNode) => ({ children, tabs, actions: skeletonTools })
const tables = (count: number) => (columns: readonly string[], tabs?: ReactNode) =>
  withTools(<TableSample columns={columns} count={count} />, tabs)
const table = tables(4)
const spaceTable = tables(3)
const shared = {
  usage: { actions: placeholder("h-(--ui-ctl) w-80") },
  permissions: { children: <PermissionRulesSample /> },
}
const rows: Sample = { children: <RowsSample count={3} /> }
const spaceSamples: Readonly<Record<string, Sample>> = {
  ...shared,
  members: spaceTable(["Name", "Email", "Role", ""], pills(["Members", 0], ["Requests", 0])),
  memory: spaceTable(memory),
  drive: spaceTable(drive, driveTabs),
  credentials: spaceTable(["Secret", "Hosts", "Owner", ""]),
  repositories: spaceTable(["Repository", "Description", ""]),
  apps: spaceTable(apps, pills("Installed", "Custom")),
  channels: spaceTable(["Channel", "Provider", ""]),
  automations: spaceTable(["Automation", "Trigger", "Next run", "Status", ""], automationTabs),
  agents: spaceTable(["Name", "Type", "Model", "Source", ""]),
  inbox: {},
  factory: { children: <FactorySample /> },
  instructions: { children: instructions },
}

const editors: Readonly<Record<string, (detail: string) => ReactNode>> = {
  tasks: () => <DetailSkeleton resource="task" />,
  automations: () => <DetailSkeleton resource="automation" />,
  agents: (detail) => (
    <Loading label="Loading agent" className="flex min-h-0 flex-1 flex-col">
      <Page
        {...pageLayouts.agentEditor}
        back={<span>Back to agents</span>}
        media={detail === "new" ? null : placeholder("size-9 shrink-0 rounded-lg bg-muted")}
        title={detail === "new" ? "New agent" : "Agent"}
        description="Instructions and model for this agent."
      >
        {instructions}
        <RowsSample count={3} />
      </Page>
    </Loading>
  ),
}

export function SpaceSectionSkeleton() {
  return <SpaceRouteSkeleton path={Routing.useRenderedPath()} embedded />
}

function SpaceRouteSkeleton(props: { path: string; embedded?: boolean }) {
  const parts = props.path.split("/")
  const tab = parts.at(3) ?? "inbox"
  const detail = parts.at(4)
  const editor = editors[tab]
  if (detail && editor) return editor(detail)
  if (tab === "tasks") return <PageSkeleton {...tasks} />
  const section = spacePage(tab, "this space")
  const { tabs, actions: tools, children } = spaceSamples[tab] ?? rows
  const actions = section.bar ? undefined : tools
  if (props.embedded)
    return (
      <SectionLoading resource="space">
        {tabs ? <PageTabs>{tabs}</PageTabs> : null}
        {actions ? <PageActions>{actions}</PageActions> : null}
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-8">{children}</div>
        </div>
      </SectionLoading>
    )
  return (
    <div data-screen={`space-${tab}`} className="contents">
      <PageSkeleton {...section.page} tabs={tab === "inbox" ? inboxTabs : tabs} actions={actions}>
        {children}
      </PageSkeleton>
    </div>
  )
}

const tasks = {
  ...pageLayouts.tasks,
  title: spacePages.tasks.title,
  actions: <div className="min-h-(--ui-ctl)" />,
  tabs: pills("All", "Active", "Backlog", "Needs review", "My tasks"),
  children: <TasksSample />,
}
const mainPages: Readonly<Record<string, Sample>> = {
  "/tasks": tasks,
  "/drive": { ...libraryPages.drive, ...table(drive, driveTabs) },
  "/spaces": {
    ...pageLayouts.spaces,
    title: "Spaces",
    tabs: pills("Your spaces", "All spaces"),
    children: <TableSample columns={["Name", "Members", "Updated", ""]} />,
  },
  "/automations": {
    ...pageLayouts.automations,
    title: spacePages.automations.title,
    tabs: automationTabs,
    children: <TableSample columns={["Name", "Space", "Frequency", "Next run", "Status", ""]} />,
  },
  "/apps": {
    ...libraryPages.apps,
    ...withTools(<AppListingSample />, pills("All", "Managed", "Organization", "Installed")),
  },
}

export function RouteSkeleton() {
  const path = Routing.useRenderedPath()
  if (path.startsWith("/sessions/")) return <ChatSkeleton />
  if (path.startsWith("/tasks/")) return <DetailSkeleton resource="task" />
  if (path.startsWith("/automations/")) return <DetailSkeleton resource="automation" />
  if (path.startsWith("/spaces/")) return <SpaceRouteSkeleton path={path} />
  if (path.startsWith("/apps/")) return <AppDetailSample />
  if (path.startsWith("/settings")) return <SettingsPageSkeleton path={path} />
  const page = mainPages[path === "/drive/artifacts" ? "/drive" : path]
  if (page) return <PageSkeleton key={path} {...page} />
  return (
    <HomeFrame>
      <ComposerFrame />
    </HomeFrame>
  )
}

const providers = Object.values(Channels.byId)
const settingsHeaders = new Map(Object.entries(settingsPages))
function SettingsPageSkeleton(props: { path: string }) {
  const parts = props.path.split("/")
  const section = props.path === "/settings/providers/keys" ? "inferenceKeys" : (parts.at(2) ?? "preferences")
  const provider = providers.find((provider) => provider.id === parts.at(3))
  if (section === "channels" && provider)
    return (
      <PageSkeleton
        title={provider.title}
        {...pageLayouts.channelMappings}
        media={<ChannelMark provider={provider.id} className="size-8" />}
        back={
          <Button variant="ghost" size="sm">
            Back to channels
          </Button>
        }
      >
        <TableSample columns={["Channel", "Space", "Status", ""]} />
      </PageSkeleton>
    )
  const header: Sample = settingsHeaders.get(section) ?? { title: "Settings", width: "settings" }
  return <PageSkeleton {...header} {...settings[section]} />
}

function PreferencesSample() {
  const row = (title: string, value: ReactNode, description?: string) => (
    <Row key={title} title={title} description={description}>
      {typeof value === "string" ? <span className="text-sm">{value}</span> : value}
    </Row>
  )
  const choice = (title: string, value: string, description?: string) =>
    row(title, <Button variant="outline">{value}</Button>, description)
  const action = (title: string, label: string) => (
    <Row title={title}>
      <Button variant="outline" size="sm">
        {label}
      </Button>
    </Row>
  )
  return (
    <div className="flex flex-col gap-8">
      <Rows>
        {row("Name", "Team member")}
        {row("Email", "name@company.com", "Contact support to change.")}
      </Rows>
      <Rows title="Appearance">{choice("Theme", "Dark")}</Rows>
      <Rows title="Typography">{[choice("Interface font", "SF Pro"), choice("Code font", "IBM Plex Mono")]}</Rows>
      <Rows title="Timeline">
        {[
          choice("Timeline detail", "Compact"),
          choice("Timeline width", "Comfortable"),
          choice("Background activity", "Left", "Running subagents and shells, above the composer."),
        ]}
      </Rows>
      <Rows title="Chats">{choice("Messages sent while Ren works", "Steer")}</Rows>
      <Rows title="Notifications">
        {["Ren finishes", "Permissions", "Questions", "Errors", "Play a sound"].map((title) =>
          row(title, <Switch aria-label={title} />, "When Ren is done."),
        )}
      </Rows>
      <Rows title="Security">{action("Password", "Change password")}</Rows>
      <Rows title="Organization">{action("Organization", "Leave organization")}</Rows>
    </div>
  )
}

const settings: Readonly<Record<string, Sample>> = {
  ...shared,
  preferences: { children: <PreferencesSample /> },
  general: { children: <SettingsSample /> },
  machines: withTools(rows.children),
  inferenceKeys: table(["Key", "Last used", "Expires", "Charged", "Status", ""], pills(["Active", 0], ["All", 0])),
  members: table(
    ["Name", "Email", "Role", "Spaces", ""],
    pills(["Members", 0], ["Invitations", 0], ["Invite links", 0]),
  ),
  credentials: table(apps, pills("Apps", ["Secrets", 0])),
  memory: table(memory),
  providers: {
    tabs: pills(["Anthropic", 0], ["OpenAI", 0]),
    actions: skeletonTools,
    children: (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {Array.from({ length: 2 }, (_, index) => (
          <Card key={index} className="gap-3 border px-4 ring-0">
            <span className="text-sm font-medium">Team subscription</span>
            <span className="text-xs text-muted-foreground">Connected</span>
            <p className="text-xs text-muted-foreground">Usage appears after the first request.</p>
          </Card>
        ))}
      </div>
    ),
  },
  channels: {
    children: (
      <div className="flex flex-col gap-8">
        {providers.map(({ id, section, title }) => (
          <Rows key={id} title={section}>
            <Row
              title={title}
              media={<ChannelMark provider={id} className="size-6" />}
              description="Connection status"
            />
          </Rows>
        ))}
      </div>
    ),
  },
}
