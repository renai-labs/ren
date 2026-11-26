import { AppDetailSample } from "./app-detail.js"
import { AppListingSample } from "./app-list.js"
import { Loading } from "@ren/ui/loading"
import { Button } from "@ren/ui/button"
import { Card } from "@ren/ui/card"
import { Separator } from "@ren/ui/separator"
import { Switch } from "@ren/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@ren/ui/tabs"
import { Channels } from "../lib/channels.js"
import { Routing } from "../lib/routing.js"
import { inboxColumns } from "../lib/sessions.js"
import { ChannelMark } from "./channel-mark.js"
import { Textarea } from "@ren/ui/textarea"
import { IconCircle, IconChevronDown } from "@tabler/icons-react"
import { ChatSkeleton, ComposerFrame } from "./chat-skeleton.js"
import { Logomark } from "../icons/logomark.js"
import { PersonAvatar } from "./person-avatar.js"
import { PermissionRulesSample } from "./permission-rules.js"
import { Breadcrumb } from "./breadcrumb.js"
import { TaskLayout } from "./task-layout.js"
import {
  Page,
  PageActions,
  PageSkeleton,
  PageTabs,
  PageTabsList,
  PageTabsTrigger,
  Row,
  Rows,
  RowsSample,
  Section,
  TableSample,
  useShapeId,
  type PageWidth,
} from "./page.js"
import { Tabs } from "@ren/ui/tabs"
import type { ReactNode } from "react"
import { DarkUi } from "../lib/dark-ui.js"

type SpaceSection = { title: string; description?: (space: string) => string; width?: PageWidth }

export const spaceSections: Readonly<Record<string, SpaceSection>> & { readonly inbox: SpaceSection } = {
  inbox: { title: "Inbox", width: "full" },
  overview: { title: "Overview", width: "wide" },
  tasks: { title: "Tasks", width: "full" },
  drive: { title: "Drive", width: "full" },
  automations: { title: "Automations", width: "full" },
  agents: { title: "Agents", description: (space) => `Agents that work in ${space}.` },
  factory: {
    title: "Factory",
    description: (space) => `How tasks move between the agents in ${space}.`,
    width: "full",
  },
  instructions: { title: "Instructions", description: (space) => `Guidance every agent follows in ${space}.` },
  memory: {
    title: "Memory",
    description: (space) => `What agents remember between chats in ${space}.`,
    width: "full",
  },
  permissions: {
    title: "Permissions",
    description: (space) => `Tools agents in ${space} can use, and which ones ask first.`,
  },
  settings: {
    title: "Settings",
    description: (space) => `The name, description and default model of ${space}.`,
  },
  compute: { title: "Compute", description: (space) => `Machines for ${space}’s brain and tools.` },
  usage: { title: "Usage", width: "wide" },
  members: { title: "Members", description: (space) => `People who can use ${space}.` },
  apps: { title: "Apps", description: (space) => `Apps every chat in ${space} can use.` },
  repositories: { title: "Repositories", description: (space) => `Repositories Ren can read in ${space}.` },
  channels: { title: "Channels", description: (space) => `Where people mention @Ren to work in ${space}.` },
  credentials: { title: "Secrets", description: (space) => `Secrets every chat in ${space} can use.` },
}

export const deepSpaceDescriptions: Readonly<Record<string, (space: string) => string>> = {
  drive: (space) => `Files the chats in ${space} made or were given.`,
  usage: (space) => `What ${space} spent on models, machines and tools.`,
}

export const deepSpaceWidths: Readonly<Record<string, PageWidth>> = {
  inbox: "full",
  overview: "full",
  tasks: "full",
  drive: "column",
  automations: "full",
  agents: "full",
  factory: "full",
  memory: "column",
  apps: "column",
  channels: "column",
  credentials: "column",
  repositories: "column",
  members: "column",
  instructions: "settings",
  permissions: "column",
  compute: "settings",
  usage: "column",
  settings: "settings",
}

export function TasksSample() {
  return (
    <div className="flex flex-col">
      {["Backlog", "In progress"].map((title) => (
        <div key={title}>
          <div className="flex h-9 items-center gap-2 rounded-lg bg-muted pr-2 pl-1 text-sm">
            <Button variant="ghost" size="icon-sm" aria-label={`Toggle ${title}`}>
              <IconChevronDown />
            </Button>
            <IconCircle className="size-4" />
            <h2 className="truncate font-medium">{title}</h2>
            <span className="text-xs text-muted-foreground tabular-nums">4</span>
          </div>
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="flex h-11 items-center gap-2 rounded-lg px-2 text-sm">
              <span className="mx-1 size-3.5" />
              <span className="ml-2 min-w-20 shrink-0 font-mono text-xs text-muted-foreground">REN-{index + 1}</span>
              <IconCircle className="size-4" />
              <span className="ml-2 min-w-0 truncate font-medium">Task title for the team</span>
            </div>
          ))}
        </div>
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

const taskSections = [
  { title: "Properties", rows: ["Backlog", "No priority", "No agent", "No assignee", "Set due date"] },
  { title: "Links", rows: ["Add link"] },
  { title: "Labels", rows: ["Add label"] },
  { title: "Space", rows: ["Task space"] },
  { title: "Parent", rows: ["No parent"] },
]

function TaskSkeleton() {
  return (
    <Loading label="Loading task" className="flex min-h-0 flex-1 flex-col">
      <Breadcrumb.Header className={TaskLayout.header}>
        <span>Tasks</span>
        <span>Task title</span>
      </Breadcrumb.Header>
      <div className={TaskLayout.scroller}>
        <div className={TaskLayout.body}>
          <article className={TaskLayout.article}>
            <h1 className="text-2xl font-semibold">Task title</h1>
            <p className="text-muted-foreground">Add description…</p>
            <Separator />
            <h2 className="text-sm font-medium">Activity</h2>
            <p className="text-sm text-muted-foreground">Someone created the task · a while ago</p>
          </article>
          <aside className={TaskLayout.aside}>
            {taskSections.map((section) => (
              <section key={section.title} className="flex flex-col">
                <h2 className={TaskLayout.sectionTitle}>{section.title}</h2>
                {section.rows.map((row) => (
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

const deepSpacePills: Readonly<Record<string, ReadonlyArray<string>>> = {
  members: ["Members", "Requests"],
  apps: ["Installed", "Custom"],
  drive: ["Files", "Artifacts"],
  automations: ["Schedules", "Webhooks"],
}

const deepSpaceTools = new Set([
  "members",
  "apps",
  "drive",
  "memory",
  "usage",
  "credentials",
  "channels",
  "repositories",
])

const skeletonTools = (
  <div className="h-8 w-56">
    <span />
  </div>
)

function SkeletonPills(props: { labels: ReadonlyArray<string> }) {
  return (
    <div inert className="contents">
      <Tabs value={props.labels.at(0)}>
        <PageTabsList>
          {props.labels.map((label) => (
            <PageTabsTrigger key={label} value={label}>
              {label}
            </PageTabsTrigger>
          ))}
        </PageTabsList>
      </Tabs>
    </div>
  )
}

function TasksSkeleton() {
  const deep = DarkUi.useDarkUi()
  return (
    <PageSkeleton
      title="Tasks"
      width="full"
      shape="tasks-first-load"
      actions={<div className="min-h-8" />}
      tabs={deep ? <SkeletonPills labels={["All", "Active", "Backlog", "Needs review", "My tasks"]} /> : undefined}
    >
      <TasksSample />
    </PageSkeleton>
  )
}

function SettingsSample() {
  return (
    <>
      <Rows>
        {[
          <Row key="name" title="Name">
            <span className="flex items-center gap-3">
              <PersonAvatar name="Organization" />
              <span className="text-sm">Organization</span>
            </span>
          </Row>,
          <Row key="model" title="Default model" description="New chats start with it unless a space sets its own.">
            <Button variant="ghost">
              Choose model
              <IconChevronDown />
            </Button>
          </Row>,
        ]}
      </Rows>
      <Section
        title="Instructions"
        description="Shared guidance for every agent in your organization. Spaces can add their own."
      >
        <Textarea
          readOnly
          aria-label="Instructions"
          placeholder="Instructions for your agents"
          className="min-h-110 rounded-xl bg-card p-4 dark:bg-card"
        />
        <p className="text-xs text-muted-foreground">Changes save automatically.</p>
      </Section>
    </>
  )
}

function SpaceSectionSample(props: { section: string }) {
  const deep = DarkUi.useDarkUi()
  const table = (columns: ReadonlyArray<string>) => <TableSample columns={columns} count={3} />
  if (props.section === "permissions") return <PermissionRulesSample />
  if (props.section === "members") return table(["Name", "Email", deep ? "Role" : "Status", ""])
  if (deep && props.section === "memory") return table(["Name", "File size", ""])
  if (deep && props.section === "drive") return table(["Name", "Date modified", "File size", ""])
  if (props.section === "credentials") return table(["Secret", "Hosts", "Owner", ""])
  if (props.section === "repositories") return table(["Repository", "Description", ""])
  if (props.section === "apps") return table(["App", "Used in", "Status", ""])
  if (props.section === "automations") return table(["Automation", "Trigger", "Next run", "Status", ""])
  if (props.section === "channels") return table(["Channel", "Provider", ""])
  if (props.section === "agents") return table(["Name", "Type", "Model", "Source", ""])
  if (props.section === "factory") return <FactorySample />
  if (props.section === "inbox") return table(inboxColumns)
  if (props.section === "instructions")
    return (
      <Textarea
        readOnly
        aria-label="Space instructions"
        placeholder="Instructions for your agents"
        className="min-h-110 rounded-xl bg-card p-4 dark:bg-card"
      />
    )
  return <RowsSample count={2} />
}

export function SpaceSectionSkeleton() {
  const deep = DarkUi.useDarkUi()
  const path = Routing.useRenderedPath()
  const shapeId = useShapeId("page")
  const parts = path.split("/")
  if (parts.at(3) === "tasks") return parts.at(4) ? <TaskSkeleton /> : <TasksSkeleton />
  const pills = deep ? deepSpacePills[parts.at(3) ?? "inbox"] : undefined
  return (
    <Loading id={shapeId} label="Loading space">
      {pills ? (
        <PageTabs>
          <SkeletonPills labels={pills} />
        </PageTabs>
      ) : null}
      {deep && deepSpaceTools.has(parts.at(3) ?? "inbox") ? <PageActions>{skeletonTools}</PageActions> : null}
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-8">
          <SpaceSectionSample section={parts.at(3) ?? "inbox"} />
        </div>
      </div>
    </Loading>
  )
}

function SpaceRouteSkeleton(props: { path: ReadonlyArray<string> }) {
  const deep = DarkUi.useDarkUi()
  const tab = props.path.at(3) ?? "inbox"
  if (tab === "tasks") return props.path.at(4) ? <TaskSkeleton /> : <TasksSkeleton />
  const section = spaceSections[tab] ?? spaceSections.inbox
  const width = deepSpaceWidths[tab] ?? section.width
  const pills = deepSpacePills[tab]
  const inboxTabs =
    tab === "inbox" ? (
      <div className="min-h-7">
        <span />
      </div>
    ) : null
  if (deep)
    return (
      <div data-screen={`space-${tab}`} className="contents">
        {width === "full" ? (
          <Page title={section.title} width="full" tabs={pills ? <SkeletonPills labels={pills} /> : inboxTabs} loading>
            <SpaceSectionSample section={tab} />
          </Page>
        ) : (
          <Page
            title={section.title}
            description={(deepSpaceDescriptions[tab] ?? section.description)?.("this space")}
            width={width}
            tabs={pills ? <SkeletonPills labels={pills} /> : undefined}
            actions={deepSpaceTools.has(tab) ? skeletonTools : undefined}
            loading
          >
            <SpaceSectionSample section={tab} />
          </Page>
        )}
      </div>
    )
  return (
    <Page title={section.title} description={section.description?.("this space")} width={section.width} loading>
      <SpaceSectionSample section={tab} />
    </Page>
  )
}

export function RouteSkeleton() {
  const path = Routing.useRenderedPath()
  const deep = DarkUi.useDarkUi()
  if (path.startsWith("/sessions/")) return <ChatSkeleton />
  if (path.startsWith("/tasks/")) return <TaskSkeleton />
  if (deep && (path === "/drive" || path === "/drive/artifacts"))
    return (
      <PageSkeleton
        title="Drive"
        description="Files every chat in your organization can read."
        width="wide"
        tabs={<SkeletonPills labels={["Files", "Artifacts"]} />}
        actions={skeletonTools}
      >
        <TableSample columns={["Name", "Date modified", "File size", ""]} />
      </PageSkeleton>
    )
  if (path === "/drive") return <PageSkeleton title="Drive" width="full" />
  if (path === "/drive/artifacts") return <PageSkeleton title="Artifacts" width="full" />
  if (path.startsWith("/spaces/")) return <SpaceRouteSkeleton path={path.split("/")} />
  if (path === "/spaces")
    return (
      <PageSkeleton title="Spaces" description="Each space gives a team its own credentials, apps and agents.">
        <TableSample columns={["Space", "Description", "Members", ""]} />
      </PageSkeleton>
    )
  if (path === "/tasks") return <TasksSkeleton />
  if (deep && path === "/automations")
    return (
      <PageSkeleton title="Automations" width="full" tabs={<SkeletonPills labels={["Schedules", "Webhooks"]} />}>
        <TableSample columns={["Name", "Space", "Frequency", "Next run", "Status", ""]} />
      </PageSkeleton>
    )
  if (path === "/automations")
    return (
      <PageSkeleton
        title="Automations"
        description="Agents that run on a schedule, or when another app sends a request."
      >
        <TableSample columns={["Automation", "Trigger", "Next run", "Status", ""]} />
      </PageSkeleton>
    )
  if (path.startsWith("/apps/")) return <AppDetailSample />
  if (path === "/apps")
    return (
      <PageSkeleton
        title="Apps"
        width="wide"
        tabs={deep ? <SkeletonPills labels={["All", "Managed", "Organization", "Installed"]} /> : undefined}
        actions={deep ? skeletonTools : <div className="h-8 w-56" />}
        description="Apps give Ren new tools. Add one to a space and every chat there can use it."
      >
        <AppListingSample />
      </PageSkeleton>
    )
  if (path.startsWith("/settings")) return <SettingsPageSkeleton />
  return <HomeSkeleton />
}

function HomeSkeleton() {
  const deep = DarkUi.useDarkUi()
  if (deep)
    return (
      <div data-slot="chat-home" className="relative flex min-h-0 flex-1 flex-col">
        <header data-slot="page-bar">
          <Breadcrumb.Root ancestors={[{ key: "space", content: <span>Space</span> }]}>
            <h1 data-slot="page-title">New chat</h1>
          </Breadcrumb.Root>
        </header>
        <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center px-6">
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <Logomark
              outline
              className="h-[min(40vh,--spacing(84))] w-auto shrink-0 -translate-y-1/4 mask-b-from-25% mask-b-to-72% text-foreground/10"
            />
          </div>
          <div data-slot="chat-home-column" className="relative flex w-full flex-col">
            <ComposerFrame />
          </div>
        </div>
      </div>
    )
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center px-6 pt-4">
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <Logomark
          outline
          className="h-[min(40vh,--spacing(84))] w-auto shrink-0 -translate-y-1/4 mask-b-from-25% mask-b-to-72% text-foreground/10"
        />
      </div>
      <div className="relative flex w-full max-w-3xl flex-col gap-2">
        <Button variant="ghost" className="justify-start" disabled>
          Choose space
          <IconChevronDown />
        </Button>
        <ComposerFrame />
      </div>
    </div>
  )
}

function SettingsPageSkeleton() {
  const deep = DarkUi.useDarkUi()
  const path = Routing.useRenderedPath()
  const section = path.split("/").at(2) ?? "preferences"
  const provider = Object.values(Channels.byId).find((provider) => provider.id === path.split("/").at(3))
  if (section === "channels" && provider)
    return (
      <Page
        title={provider.title}
        media={<ChannelMark provider={provider.id} className="size-8" />}
        back={
          <Button variant="ghost" size="sm">
            Back to channels
          </Button>
        }
        loading
      >
        <TableSample columns={["Channel", "Space", "Status", ""]} />
      </Page>
    )
  const titles: Readonly<Record<string, string>> = {
    preferences: "Preferences",
    general: "General",
    members: "Members",
    credentials: "Credentials",
    memory: "Memory",
    providers: "Providers",
    channels: "Channels",
    billing: "Billing & plans",
    usage: "Usage",
    permissions: "Permissions",
  }
  let body = <RowsSample />
  if (section === "members") body = <TableSample columns={["Name", "Email", "Role", ""]} />
  if (section === "general") body = <SettingsSample />
  if (section === "credentials") body = <TableSample columns={["App", "Used in", "Status", ""]} />
  if (section === "providers")
    body = (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {Array.from({ length: 2 }, (_, index) => (
          <Card key={index} className="gap-3 border px-4 ring-0">
            <span className="text-sm font-medium">Team subscription</span>
            <span className="text-xs text-muted-foreground">Connected</span>
            <p className="text-xs text-muted-foreground">Usage appears after the first request.</p>
          </Card>
        ))}
      </div>
    )
  if (section === "channels")
    body = (
      <div className="flex flex-col gap-8">
        {Channels.sections.map((section) => (
          <Section key={section.title} title={section.title}>
            <Rows>
              {section.providers.map((id) => (
                <Row
                  key={id}
                  title={Channels.byId[id].title}
                  media={<ChannelMark provider={id} className="size-6" />}
                  description="Connection status"
                />
              ))}
            </Rows>
          </Section>
        ))}
      </div>
    )
  if (section === "preferences")
    body = (
      <div className="flex flex-col gap-8">
        <Rows>
          {[
            <Row key="name" title="Name">
              <span className="text-sm">Team member</span>
            </Row>,
            <Row key="email" title="Email" description="Contact support to change.">
              <span className="text-sm">name@company.com</span>
            </Row>,
          ]}
        </Rows>
        <Section title="Appearance">
          <Rows>
            {[
              <Row key="theme" title="Theme">
                <Button variant="outline">Dark</Button>
              </Row>,
            ]}
          </Rows>
        </Section>
        <Section title="Typography">
          <Rows>
            {[
              <Row key="ui-font" title="Interface font">
                <Button variant="outline">SF Pro</Button>
              </Row>,
              <Row key="code-font" title="Code font">
                <Button variant="outline">IBM Plex Mono</Button>
              </Row>,
            ]}
          </Rows>
        </Section>
        <Section title="Timeline">
          <Rows>
            {[
              <Row key="detail" title="Timeline detail">
                <Button variant="outline">Compact</Button>
              </Row>,
              <Row key="width" title="Timeline width">
                <Button variant="outline">Comfortable</Button>
              </Row>,
              <Row
                key="background"
                title="Background activity"
                description="Running subagents and shells, above the composer."
              >
                <Button variant="outline">Left</Button>
              </Row>,
            ]}
          </Rows>
        </Section>
        <Section title="Chats">
          <Rows>
            {[
              <Row key="delivery" title="Messages sent while Ren works">
                <Button variant="outline">Steer</Button>
              </Row>,
            ]}
          </Rows>
        </Section>
        <Section title="Notifications">
          <Rows>
            {["Ren finishes", "Permissions", "Questions", "Errors", "Play a sound"].map((title) => (
              <Row key={title} title={title} description="When Ren is done.">
                <Switch aria-label={title} />
              </Row>
            ))}
          </Rows>
        </Section>
        <Section title="Security">
          <Rows>
            {[
              <Row key="password" title="Password">
                <Button variant="outline" size="sm">
                  Change password
                </Button>
              </Row>,
            ]}
          </Rows>
        </Section>
        <Section title="Organization">
          <Rows>
            {[
              <Row key="organization" title="Organization">
                <Button variant="outline" size="sm">
                  Leave organization
                </Button>
              </Row>,
            ]}
          </Rows>
        </Section>
      </div>
    )
  const descriptions: Readonly<Record<string, string>> = {
    members: "Everyone in your organization.",
    providers: "Subscriptions your agents run on.",
    credentials: "App accounts and secrets you can use.",
    channels: "Invoke Ren from where your team already works.",
    permissions: "What agents in every space may do, and what they ask first.",
  }
  if (deep) {
    const views: Readonly<Record<string, ReadonlyArray<string>>> = {
      members: ["Members", "Invitations", "Invite links"],
      credentials: ["Apps", "Secrets"],
    }
    const pills = views[section]
    const samples: Readonly<Record<string, ReactNode>> = {
      members: <TableSample columns={["Name", "Email", "Role", "Spaces", ""]} />,
      memory: <TableSample columns={["Name", "File size", ""]} />,
      permissions: <PermissionRulesSample />,
    }
    return (
      <Page
        title={titles[section] ?? "Settings"}
        description={
          {
            ...descriptions,
            preferences: "Your profile, and how Ren looks and works for you.",
            general: "Your organization’s name, logo, default model and instructions.",
            memory: "What every chat in your organization remembers.",
            usage: "What your organization spent, by space, member and model.",
            billing: "Your plan, credits and invoices.",
          }[section]
        }
        width={section === "general" || section === "preferences" ? "settings" : "wide"}
        tabs={pills ? <SkeletonPills labels={pills} /> : undefined}
        actions={["members", "credentials", "memory", "usage"].includes(section) ? skeletonTools : undefined}
        loading
      >
        {samples[section] ?? body}
      </Page>
    )
  }
  return (
    <Page
      title={titles[section] ?? "Settings"}
      description={descriptions[section]}
      tabs={
        ["members", "credentials", "permissions"].includes(section) ? (
          <div className="min-h-8">
            <span />
          </div>
        ) : undefined
      }
      loading
    >
      {body}
    </Page>
  )
}
