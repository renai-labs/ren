import type { ReactElement } from "react"
import type { ScheduleRunInfo, WebhookInfo, WebhookRequestInfo } from "@ren/client"
import { Webhook } from "@ren/schema/webhook"
import { keepPreviousData, useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query"
import { IconAlertTriangle, IconCircleCheck, IconCircleX, IconClock, IconMinus } from "@tabler/icons-react"
import { Array, Schema } from "effect"
import { toast } from "@ren/ui/sonner"
import { Button } from "@ren/ui/button"
import { CodeBlock, CodeBlockContent } from "@ren/ui/code-block"
import { Dropdown, DropdownActions } from "@ren/ui/dropdown-menu"
import { formatDateTime } from "@ren/ui/time"
import { RelativeTime } from "@ren/util/relative-time"
import { cn } from "cn"
import { actionButton } from "../../components/action-form.js"
import { EmptyState, RetryLoad } from "../../components/empty-state.js"
import { OptionSelect } from "../../components/option-select.js"
import { TableLoading } from "../../components/page.js"
import { ResourceTable } from "../../components/resource-table.js"
import { Automations, type Automation } from "../../lib/automations.js"
import { reportFailure } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { refreshEvery, runReasons } from "../../lib/schedules.js"
import { requestList } from "../../lib/use-automations.js"
import { useNow } from "../../lib/use-now.js"
import { Webhooks } from "../../lib/webhooks.js"

type Patch = (parser: Webhooks.ParserDraft) => Partial<Webhooks.ParserDraft>
export type ParserPatch = (patch: Patch) => void

export type RunView = {
  search: Automations.EditorSearch
  onSearch: (patch: Automations.EditorSearch, options?: { replace: boolean }) => void
  onParser: ParserPatch | undefined
}

export function WebhookCode(props: { children: string }) {
  return (
    <CodeBlock size="sm">
      <CodeBlockContent wrap>{props.children}</CodeBlockContent>
    </CodeBlock>
  )
}

const tones = {
  done: [IconCircleCheck, "text-chart-2"],
  failed: [IconCircleX, "text-destructive"],
  waiting: [IconClock, "text-muted-foreground"],
  quiet: [IconMinus, "text-muted-foreground"],
} as const

const rowAction =
  "after:absolute after:inset-0 focus-visible:ring-0 focus-visible:after:ring-3 focus-visible:after:ring-ring/50"

const timeClass = cn(
  rowAction,
  "block h-auto min-w-0 justify-start rounded-none border-0 p-0 text-left font-normal hover:bg-transparent active:not-aria-[haspopup]:scale-none",
)

const columns = ["Trigger", "Triggered", "Status", ""]

const status = ({ status: { label, tone }, detail }: Run) => {
  const [Icon, color] = tones[tone]
  return (
    <>
      <span className="flex items-center gap-2">
        <Icon aria-hidden className={cn("size-4 shrink-0", color)} />
        {label}
      </span>
      {detail ? (
        <span className="mt-1 line-clamp-2 text-xs break-words text-muted-foreground" title={detail}>
          {detail}
        </span>
      ) : null}
    </>
  )
}

type Run = ReturnType<typeof scheduleRun> | ReturnType<typeof requestRun>

function RunTable(props: {
  query: Pick<UseQueryResult, "isLoadingError" | "isPlaceholderData" | "refetch">
  runs: ReadonlyArray<Run> | undefined
  empty: ReactElement
  selected?: string | undefined
  onSelect?: (id: string) => void
  onOpen: (session: string) => void
}) {
  const now = useNow()
  const select = props.onSelect
  if (props.query.isLoadingError) return <RetryLoad resource="its runs" query={props.query} />
  if (props.runs?.length === 0) return props.empty
  const triggered = (run: Run) => {
    const at = RelativeTime.format(run.at, now)
    if (!select) return at
    return (
      <Button
        variant="ghost"
        aria-expanded={run.id === props.selected}
        onClick={() => select(run.id)}
        className={timeClass}
      >
        <span title={formatDateTime(run.at)}>{at}</span>
      </Button>
    )
  }
  const open = ({ sessionId }: Run) =>
    sessionId ? (
      <Button
        variant="link"
        className={cn("h-auto p-0 font-normal text-foreground", select ? "relative" : rowAction)}
        onClick={() => props.onOpen(sessionId)}
      >
        Open chat
      </Button>
    ) : null
  return (
    <TableLoading resource="runs" pending={!props.runs} columns={columns}>
      <ResourceTable
        rows={props.runs ?? []}
        stale={props.query.isPlaceholderData}
        headerClassName="hover:bg-transparent"
        tr={(run) => ({
          "data-state": run.id === props.selected ? "selected" : undefined,
          className: run.sessionId || select ? "relative cursor-pointer" : undefined,
        })}
        columns={{
          Trigger: { className: "align-top", cell: (run) => run.trigger },
          Triggered: { className: "align-top text-muted-foreground tabular-nums", cell: triggered },
          Status: { className: "max-w-80 align-top whitespace-normal", cell: status },
          "": { className: "text-right align-top", cell: open },
        }}
      />
    </TableLoading>
  )
}

export function RunHistory(props: RunView & { automation: Automation }) {
  const webhook = props.automation.webhook
  if (webhook) return <WebhookRuns {...props} webhook={webhook} />
  return <ScheduleRuns {...props} scheduleId={props.automation.source.id} />
}

const scheduleRun = (run: ScheduleRunInfo) => ({
  id: run.id,
  sessionId: run.sessionId,
  status: Automations.scheduleStatus[run.status],
  trigger: run.trigger === "manual" ? "Test run" : "Schedule",
  at: run.startedAt ?? run.scheduledAt,
  detail: run.status === "skipped" && run.reason ? runReasons[run.reason] : (run.error ?? undefined),
})

function ScheduleRuns(props: RunView & { scheduleId: string }) {
  const { api } = RouterContext.useRouterContext()
  const runs = useQuery({
    ...api["schedule-run"].list.queryOptions({ scheduleId: props.scheduleId, page: 1, pageSize: 50 }),
    refetchInterval: refreshEvery,
    select: (page) => page.items.map(scheduleRun).toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at)),
  })
  const empty = <EmptyState title="No runs yet">Runs from the last 30 days show here.</EmptyState>
  return <RunTable query={runs} runs={runs.data} empty={empty} onOpen={(session) => props.onSearch({ session })} />
}

const any = "any"
const isOutcome = Schema.is(Webhook.RequestOutcome)
const outcomeItems = [
  { value: any, label: "Any outcome" },
  ...Webhook.RequestOutcome.literals.map((value) => ({ value, label: Webhooks.outcomes[value].label })),
]

const requestRun = (request: WebhookRequestInfo) => {
  const outcome = Webhooks.outcomes[request.outcome]
  return {
    id: request.id,
    sessionId: request.sessionId,
    trigger: "Webhook",
    at: request.receivedAt,
    detail: request.reason ?? undefined,
    status: request.broken ? { label: `${outcome.label}, broken`, tone: "failed" as const } : outcome,
  }
}

function WebhookRuns(props: RunView & { webhook: WebhookInfo }) {
  const { api } = RouterContext.useRouterContext()
  const search = props.search
  const outcome = isOutcome(search.outcome) ? search.outcome : undefined
  const requests = useQuery({ ...requestList(api, props.webhook.id, outcome), placeholderData: keepPreviousData })
  const items = requests.data?.items ?? []
  const selected = items.find((item) => item.id === search.request)
  const rejected = Array.takeWhile(items, (item) => item.outcome === "rejected").length
  const replace = (patch: Automations.EditorSearch) => props.onSearch(patch, { replace: true })
  const empty = (
    <EmptyState title="Waiting for the first request">
      Paste the URL in the other app and send a test request.
    </EmptyState>
  )
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <OptionSelect
          aria-label="Outcome"
          items={outcomeItems}
          value={outcome ?? any}
          onValueChange={(value) => replace({ outcome: value === any ? undefined : value })}
          className="w-44"
        />
        <Replay webhook={props.webhook} />
      </div>
      {rejected >= 3 ? (
        <p className="flex items-center gap-2 text-sm text-destructive">
          <IconAlertTriangle className="size-4" />
          {rejected} requests in a row had a wrong signature. Replace the signing secret.
        </p>
      ) : null}
      <RunTable
        query={requests}
        runs={requests.data?.items.map(requestRun)}
        empty={empty}
        selected={selected?.id}
        onSelect={(id) => replace({ request: id === selected?.id ? undefined : id })}
        onOpen={(session) => props.onSearch({ session })}
      />
      {selected ? <RequestDetail request={selected} onParser={props.onParser} /> : null}
    </div>
  )
}

function Replay(props: { webhook: WebhookInfo }) {
  const { api } = RouterContext.useRouterContext()
  const { id, mode } = props.webhook
  const waiting = useQueries({
    queries: Webhooks.replayable.map((value) => requestList(api, id, value, 1)),
    combine: (counts) => counts.reduce((sum, count) => sum + (count.data?.total ?? 0), 0),
  })
  const replay = RouterContext.useAction((api) => api.webhook.replay)
  const replayAll = async (total: number): Promise<number> => {
    const result = await replay.mutateAsync({ id })
    const count = total + result.replayed
    return result.remaining > 0 && result.replayed > 0 ? replayAll(count) : count
  }
  const send = () =>
    void replayAll(0).then(
      (count) => toast.success(`${count} requests went to their sessions`),
      reportFailure("Couldn’t replay the requests"),
    )
  return actionButton(`Replay ${waiting}`, send, {
    variant: "outline",
    disabled: waiting === 0 || mode !== "live" || replay.isPending,
    title: mode === "live" ? undefined : "Turn the webhook on to replay",
  })
}

const fromJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

function RequestDetail(props: { request: WebhookRequestInfo; onParser: RunView["onParser"] }) {
  const { api, client } = RouterContext.useRouterContext()
  const id = props.request.id
  const detail = useQuery({
    queryKey: [...api["webhook-request"].get.mutationKey(), id] as const,
    queryFn: () => client["webhook-request"].get({ id }),
  })
  if (detail.isLoadingError) return <RetryLoad resource="request details" query={detail} />
  const data = detail.data
  const parsed = fromJson(data?.body)
  return (
    <div className="grid gap-6 rounded-xl border p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="flex min-w-0 flex-col gap-2">
        <span className="text-sm font-medium">Headers</span>
        <dl className="flex flex-col gap-1 font-mono text-xs">
          {Object.entries(data?.headers ?? {}).map(([name, value]) => (
            <div key={name} className="flex min-w-0 gap-1">
              <dt className="shrink-0 text-muted-foreground">{name}:</dt>
              <dd className="truncate" title={value}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <span className="text-sm font-medium">Body · {Webhooks.sizeOf(props.request.bodyBytes)}</span>
        <div className="max-h-96 overflow-auto overscroll-contain font-mono text-xs">
          {parsed._tag === "Some" ? (
            <JsonValue value={parsed.value} path="body" onParser={props.onParser} />
          ) : (
            <WebhookCode>{data ? (data.body ?? "(not kept)") : "…"}</WebhookCode>
          )}
        </div>
      </div>
    </div>
  )
}

function JsonValue(props: { value: unknown; path: string; onParser: RunView["onParser"] }) {
  const value = props.value
  if (typeof value === "object" && value !== null)
    return (
      <ul className="flex flex-col gap-0.5 border-l pl-3">
        {Object.entries(value).map(([key, child]: [string, unknown]) => (
          <li key={key} className="flex min-w-0 flex-col">
            <span className="text-muted-foreground">{key}</span>
            <JsonValue value={child} path={Webhooks.childPath(props.path, key)} onParser={props.onParser} />
          </li>
        ))}
      </ul>
    )
  const text = typeof value === "string" ? value : JSON.stringify(value)
  const onParser = props.onParser
  if (!onParser) return <span className="px-1">{text}</span>
  const option = (label: string, message: string, patch: Patch) => ({
    label,
    onClick: () => {
      onParser(patch)
      toast.success(`${message}. Save to keep it.`)
    },
  })
  const assign = (key: "threadKey" | "title") => {
    const label = Webhooks.paths[key][0]
    return option(`Use as ${label.toLowerCase()}`, `${label} set`, () => ({ [key]: props.path }))
  }
  const condition = option("Add as condition", "Condition added", (parser) =>
    Webhooks.withCondition(parser, props.path, text),
  )
  const trigger = <Button variant="ghost" size="sm" className="h-auto justify-start px-1 py-0 font-mono text-xs" />
  return (
    <Dropdown trigger={trigger} label={text}>
      <DropdownActions items={[condition, assign("threadKey"), assign("title")]} />
    </Dropdown>
  )
}
