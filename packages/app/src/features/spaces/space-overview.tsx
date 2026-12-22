import { Link } from "@tanstack/react-router"
import { buttonVariants } from "@ren/ui/button"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { Card, CardContent } from "@ren/ui/card"
import { formatCount } from "@ren/ui/format"
import { SessionTitle } from "@ren/chat"
import type { TaskInfo } from "@ren/client"
import { SessionPages, Tasks } from "@ren/client/react"
import { Task } from "@ren/schema/task"
import { IconAlertTriangle, IconHandStop, IconMessageCircle } from "@tabler/icons-react"
import { RelativeTime } from "@ren/util/relative-time"
import { formatDateTime } from "@ren/ui/time"
import type { ReactElement, ReactNode } from "react"
import { PageActions, Row, Rows, Section, SectionLoading } from "../../components/page.js"
import { PeriodSelect } from "../../components/period-select.js"
import { Insights } from "../../lib/insights.js"
import { chatLink } from "../../lib/navigation.js"
import { useSpace } from "./use-space.js"
import { SpaceFrame } from "./space-frame.js"
import { RetryLoad } from "../../components/empty-state.js"
import { StatGrid, trends, useComparison } from "../../components/stat.js"
import { RouterContext } from "../../lib/router-context.js"
import { useNow } from "../../lib/use-now.js"
import { BarChart } from "../../components/bar-chart.js"
import { AttentionLabel, ChatState } from "./space-inbox.js"
import { PullRequestIcon } from "../../components/pull-request-icon.js"
import { StatusGlyph } from "../../components/task-meta.js"

type Period = { spaceId: string; period: Insights.Period }

export function SpaceOverviewTab(props: { period: Insights.Period; onPeriod: (period: Insights.Period) => void }) {
  const space = useSpace()
  const period = { spaceId: space.id, period: props.period }
  return (
    <>
      <PageActions>
        <Link
          to="/spaces/$spaceId/usage"
          params={{ spaceId: space.id }}
          search={{ period: props.period }}
          className={buttonVariants({ variant: "ghost" })}
        >
          See usage
        </Link>
      </PageActions>
      <SpaceFrame.Tools>
        <PeriodSelect value={props.period} options={Insights.periods} onChange={props.onPeriod} />
      </SpaceFrame.Tools>
      <OverviewSummary {...period} />
      <OverviewActivity {...period} />
      <div className="grid items-start gap-8 lg:grid-cols-2">
        <OverviewAttention spaceId={space.id} />
        <OverviewRecent {...period} />
      </div>
    </>
  )
}

function OverviewSummary(props: Period) {
  const { current, previous } = useComparison(Insights.inputs(props, props.period, useNow()))
  return (
    <SectionLoading resource="summary" loading={current.isPending}>
      {current.isError ? (
        <Card>
          <RetryLoad resource="summary" query={current} className="items-center" />
        </Card>
      ) : (
        <StatGrid className="lg:grid-cols-4" figures={Object.values(trends(current.data, previous))} />
      )}
    </SectionLoading>
  )
}

const series = [{ label: "Tasks done", fill: "fill-chart-2", swatch: "bg-chart-2" }]

const tasks = (value: number) => `${formatCount(value)} ${value === 1 ? "task" : "tasks"}`

function OverviewActivity(props: Period) {
  const input = Insights.inputs(props, props.period, useNow()).series
  const activity = RouterContext.useRead((api) => api.insights.query, input)
  const title = `Tasks done per ${input.groupBy}`
  const bars = Insights.bars(activity.data?.rows, input.groupBy, (row) => [row.tasksDone ?? 0], {
    length: 7,
    values: (index) => [(index % 5) + 1],
  })
  return (
    <Section title={title}>
      <SectionLoading resource="activity" loading={activity.isPending}>
        <Card>
          <CardContent>
            {activity.isError ? (
              <RetryLoad resource="activity" query={activity} />
            ) : (
              <BarChart label={title} series={series} bars={bars} format={tasks} />
            )}
          </CardContent>
        </Card>
      </SectionLoading>
    </Section>
  )
}

const attentionLimit = 6
const recentLimit = 5

const byRecent = (left: { updatedAt: string }, right: { updatedAt: string }) =>
  Date.parse(right.updatedAt) - Date.parse(left.updatedAt)

type TaskList = { items: TaskInfo[] }
const waitingTasks = ({ items }: TaskList) =>
  items
    .filter((task) => Task.actionable.includes(task.status) && (task.humanReview || task.session?.state === "failed"))
    .toSorted((left, right) => Number(right.humanReview) - Number(left.humanReview) || byRecent(left, right))

const doneTasks = ({ items }: TaskList) =>
  items
    .filter((task) => task.status === "done")
    .toSorted(byRecent)
    .slice(0, recentLimit)

function useOverviewTasks(spaceId: string, select: (tasks: TaskList) => TaskInfo[]) {
  const { client } = RouterContext.useRouterContext()
  return useQuery({ ...Tasks.all(client, Tasks.listInput(undefined, spaceId)), select })
}

const taskRow = (spaceId: string, task: TaskInfo, end: ReactNode, detail?: string) => (
  <Row
    key={task.id}
    title={task.title}
    media={<StatusGlyph status={task.status} />}
    description={
      <>
        <span className="font-mono">{task.identifier}</span>
        {detail === undefined ? null : ` · ${detail}`}
      </>
    }
    render={<Link to="/spaces/$spaceId/tasks/$taskId" params={{ spaceId, taskId: task.id }} />}
  >
    {end}
  </Row>
)

const needsReview = <AttentionLabel icon={IconHandStop} label="Needs review" className="text-chart-3" />
const failed = <AttentionLabel icon={IconAlertTriangle} label="Failed" className="text-destructive" />

const overviewLink = (spaceId: string, to: "/spaces/$spaceId" | "/spaces/$spaceId/tasks", label: string) => (
  <Link to={to} params={{ spaceId }} className={buttonVariants({ variant: "ghost", size: "sm" })}>
    {label}
  </Link>
)

function OverviewAttention({ spaceId }: { spaceId: string }) {
  const { client } = RouterContext.useRouterContext()
  const now = useNow()
  const tasks = useOverviewTasks(spaceId, waitingTasks)
  const running = useInfiniteQuery(SessionPages.options(client, { spaceId: [spaceId], status: "busy" }))
  const waiting = tasks.data ?? []
  const page = running.data?.pages.at(0)
  const total = waiting.length + (page?.total ?? 0)
  const rows = waiting
    .slice(0, attentionLimit)
    .map((task) =>
      task.humanReview
        ? taskRow(spaceId, task, needsReview, task.humanReviewReason ?? "Waiting for your review")
        : taskRow(spaceId, task, failed, "The agent’s last run failed"),
    )
  if (rows.length < attentionLimit && page) {
    const chats = page.items.toSorted(byRecent).slice(0, attentionLimit - rows.length)
    rows.push(
      ...chats.map((chat) => (
        <Row
          key={chat.id}
          title={SessionTitle.display(chat.title)}
          media={<IconMessageCircle className="size-4 text-muted-foreground" />}
          description={`Chat · ${RelativeTime.format(chat.updatedAt, now)}`}
          render={<Link {...chatLink(chat.id)} />}
        >
          <ChatState chat={chat} />
        </Row>
      )),
    )
  }
  const pending = tasks.isPending || running.isPending
  const to = waiting.length > attentionLimit ? "/spaces/$spaceId/tasks" : "/spaces/$spaceId"
  return (
    <Section title="Needs you" action={total > attentionLimit ? overviewLink(spaceId, to, `See all ${total}`) : null}>
      <SectionLoading resource="what needs you" loading={pending}>
        <OverviewRows empty="Nothing needs you right now.">{rows}</OverviewRows>
      </SectionLoading>
    </Section>
  )
}

function OverviewRecent({ spaceId, period }: Period) {
  const now = useNow()
  const since = Date.parse(Insights.windows(period, now).current.from)
  const tasks = useOverviewTasks(spaceId, doneTasks)
  const days = Insights.daysOf(period)
  const rows = (tasks.data ?? [])
    .filter((task) => Date.parse(task.updatedAt) >= since)
    .map((task) =>
      taskRow(
        spaceId,
        task,
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
          {task.links.some((link) => link.kind === "github_pr") ? (
            <span title="Has a pull request">
              <PullRequestIcon state={undefined} className="size-4" />
              <span className="sr-only">Has a pull request</span>
            </span>
          ) : null}
          <span title={formatDateTime(task.updatedAt)}>{RelativeTime.format(task.updatedAt, now)}</span>
        </span>,
      ),
    )
  return (
    <Section title="Recently done" action={overviewLink(spaceId, "/spaces/$spaceId/tasks", "See all tasks")}>
      <SectionLoading resource="finished tasks" loading={tasks.isPending}>
        <OverviewRows empty={`No tasks finished in the last ${days} days.`}>{rows}</OverviewRows>
      </SectionLoading>
    </Section>
  )
}

function OverviewRows(props: { empty: string; children: ReactElement[] }) {
  if (props.children.length === 0) return <SpaceFrame.Empty className="bg-card">{props.empty}</SpaceFrame.Empty>
  return <Rows>{props.children}</Rows>
}
