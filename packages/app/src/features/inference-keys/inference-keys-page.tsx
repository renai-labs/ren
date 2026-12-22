import { Search } from "@ren/schema/search"
import type { RenInference } from "@ren/schema/ren-inference"
import { RelativeTime } from "@ren/util/relative-time"
import { useState, type ReactNode } from "react"
import type { RenInferenceKey, RenInferenceKeyStatus, RenInferenceKeyUsage } from "@ren/client"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import { IconArrowLeft, IconPlus, IconRefresh, IconTrash } from "@tabler/icons-react"
import { Alert, AlertDescription } from "@ren/ui/alert"
import { Button } from "@ren/ui/button"
import { DialogPanel, OpenDialog } from "@ren/ui/dialog"
import { formatCount, formatTokens } from "@ren/ui/format"
import { TableCell, TableRow } from "@ren/ui/table"
import { formatShortDate } from "@ren/ui/time"
import { Tip } from "@ren/ui/tooltip"
import { cn } from "cn"
import { InputField, useFieldError } from "../../components/action-form.js"
import { Copyable, CopyResult, IssueForm } from "../../components/copyable.js"
import { KeyCell, keyMenu } from "../../components/credentials-table.js"
import { EmptyState } from "../../components/empty-state.js"
import { pageBack, DataTable, Page, ViewTabs } from "../../components/page.js"
import { PeriodSelect } from "../../components/period-select.js"
import { ResourceTable, RowLabel } from "../../components/resource-table.js"
import { applyToRows } from "../../components/row-selection.js"
import { Stat } from "../../components/stat.js"
import { StatusBadge } from "../../components/status-badge.js"
import { ClearFilters, ToolbarSearch } from "../../components/toolbar-search.js"
import { canAdministerOptions } from "../../lib/auth.js"
import { feedback } from "../../lib/errors.js"
import { SessionModel } from "@ren/schema/session/model"
import { Insights } from "../../lib/insights.js"
import { Loader } from "../../lib/loader.js"
import { settingsPages } from "../../lib/page-layout.js"
import { RouterContext } from "../../lib/router-context.js"
import { useMe } from "../../lib/use-me.js"
import { useMemberOptions } from "../../lib/use-members.js"
import { useModels } from "../../lib/use-models.js"
import { useNow } from "../../lib/use-now.js"

const route = getRouteApi("/_authed/_shell/settings/providers/keys")

const periods: ReadonlyArray<{ readonly value: RenInference.Period; readonly label: string }> = Insights.periods

const tokens = [
  ["inputTokens", "Input"],
  ["outputTokens", "Output"],
  ["reasoningTokens", "Reasoning"],
  ["cacheReadTokens", "Cache read"],
  ["cacheWriteTokens", "Cache write"],
] as const

const usageColumns = [
  "Model",
  "Paid by",
  ...["Calls", ...tokens.map((token) => token[1]), "Cost"].map((label) => ({ label, className: "text-right" })),
]

const charge = (microUsd: number) =>
  microUsd ? Insights.money(microUsd) : <span className="text-muted-foreground">$0.00</span>

function KeyUsage(props: {
  usage: RenInferenceKeyUsage | undefined
  period: RenInference.Period
  modelNames: ReadonlyMap<string, string>
}) {
  const usage = props.usage
  if (!usage)
    return (
      <p className="px-4 py-6 text-center text-sm text-muted-foreground">
        {`No calls in the last ${Insights.daysOf(props.period)} days.`}
      </p>
    )
  const own = usage.models.reduce((sum, line) => (line.payer === "customer" ? sum + line.calls : sum), 0)
  const subscription = own > 0 && `${Math.round((own / usage.calls) * 100)}% on your subscription`
  const failure = Insights.failureRate(usage.failed, usage.calls)
  const total = usage.models.reduce(
    (sum, line) => sum + line.inputTokens + line.outputTokens + line.cacheReadTokens + line.cacheWriteTokens,
    0,
  )
  return (
    <div className="flex flex-col gap-4 rounded-lg bg-muted/50 p-4">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Charged" value={Insights.money(usage.charged)} />
        <Stat label="Calls" value={formatCount(usage.calls)} detail={subscription} />
        <Stat label="Failed" value={formatCount(usage.failed)} detail={failure} />
        <Stat label="Tokens" value={formatTokens(total)} />
      </div>
      <DataTable headerClassName="hover:bg-transparent" columns={usageColumns}>
        {usage.models.map((line) => (
          <TableRow key={`${line.model}:${line.payer}`} className="hover:bg-transparent">
            <TableCell>
              <RowLabel code={line.model}>{props.modelNames.get(line.model) ?? line.model}</RowLabel>
            </TableCell>
            <TableCell className="text-muted-foreground">
              {line.payer === "customer" ? "Your subscription" : "Ren credits"}
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(line.calls)}</TableCell>
            {tokens.map(([key]) => (
              <TableCell key={key} className="text-right tabular-nums">
                {line[key] === 0 ? "—" : formatTokens(line[key])}
              </TableCell>
            ))}
            <TableCell className="text-right font-medium tabular-nums">{charge(line.cost)}</TableCell>
          </TableRow>
        ))}
      </DataTable>
      <p className="text-xs text-muted-foreground">
        Calls on your own Claude or ChatGPT subscription are not charged. Input excludes cache reads and writes.
      </p>
    </div>
  )
}

function CreateKeyDialog(props: { onClose: () => void }) {
  const create = RouterContext.useAction((api) => api["ren-inference"].key.create, { gcTime: 0 })
  const validation = useFieldError()
  const created = create.data
  return (
    <OpenDialog onClose={props.onClose}>
      <DialogPanel
        title={created ? "Copy your key" : "Create inference key"}
        description={
          created
            ? "Use the key and the base URL in Claude Code, Codex or your script."
            : settingsPages.inferenceKeys.description
        }
      >
        {created ? (
          <>
            <Alert>
              <AlertDescription>
                Ren shows this key only once. Store it somewhere safe before you close.
              </AlertDescription>
            </Alert>
            <CopyResult>
              <Copyable id="created-key" label="Key" value={created.secret} />
              <Copyable id="created-base-url" label="Base URL" value={created.baseUrl} />
            </CopyResult>
          </>
        ) : (
          <IssueForm
            action={create}
            choices={["never", "7d", "30d", "1y"]}
            initial="never"
            submit="Create key"
            hint="After it expires, calls with the key fail."
            onSubmit={(expiresIn, form, read) => {
              const name = read("name")
              if (!name) return validation.reject(form, "key-name", "Enter a name.")
              create.mutate({ name, expiresIn })
            }}
          >
            <InputField
              {...validation.input("key-name")}
              name="name"
              label="Name"
              maxLength={64}
              placeholder="Work laptop"
            />
          </IssueForm>
        )}
      </DialogPanel>
    </OpenDialog>
  )
}

const statuses: Record<RenInferenceKeyStatus, ReactNode> = {
  active: <StatusBadge tone="ok">Active</StatusBadge>,
  revoked: <StatusBadge tone="neutral">Revoked</StatusBadge>,
  expired: <StatusBadge tone="neutral">Expired</StatusBadge>,
  revoke_pending: (
    <Tip
      label="Ren couldn’t revoke the key yet, so it still works. Ren tries again every 5 minutes."
      className="max-w-64"
    >
      <Button variant="ghost" size="sm" className="relative z-10 h-auto p-0">
        <StatusBadge tone="warn">Revoking</StatusBadge>
      </Button>
    </Tip>
  ),
}

const sampleKeys: ReadonlyArray<RenInferenceKey> = Array.from({ length: 3 }, (_, index) => ({
  id: `sample-${index}`,
  name: "Work laptop",
  prefix: "sk-ren-0000",
  status: "active",
  owner: { memberId: "mem_sample", name: "Member" },
  expiresAt: null,
  lastUsedAt: null,
  createdAt: new Date(0).toISOString(),
  canRevoke: false,
}))

const byKey = (rows: RenInferenceKeyUsage[]) => new Map(rows.map((row) => [row.keyId, row]))

function useFilters() {
  const navigate = route.useNavigate()
  const { search, onSearchChange: update } = Insights.bindSearch(route.useSearch(), (options) => void navigate(options))
  const setQuery = (q: string) => update({ q: q || undefined })
  return { ...search, period: search.period ?? Insights.defaultPeriod, update, setQuery }
}

function KeysTable(props: {
  keys: ReadonlyArray<RenInferenceKey>
  filters: ReturnType<typeof useFilters>
  admin: boolean
  refetch: () => Promise<unknown>
}) {
  const service = RouterContext.useRouterContext().api["ren-inference"].key
  const write = RouterContext.useWrite()
  const { period, update, setQuery } = props.filters
  const query = props.filters.q?.trim() ?? ""
  const now = useNow()
  const userId = useMe().user.id
  const members = useQuery({ ...useMemberOptions(), enabled: props.admin, ...Loader.required })
  const self = members.data?.find((member) => member.id === userId)?.memberId
  const owner = (key: RenInferenceKey) => (key.owner.memberId === self ? "You" : (key.owner.name ?? "—"))
  const usage = useQuery({
    ...service.usage.queryOptions({ period }),
    placeholderData: keepPreviousData,
    select: byKey,
  })
  const modelNames = new Map(
    useModels().models.flatMap((model) => [
      [model.id, model.name],
      [SessionModel.key(model), model.name],
    ]),
  )
  const open = (key: RenInferenceKey) => key.id === props.filters.key
  const actions = (key: RenInferenceKey) => {
    if (!key.canRevoke) return []
    const retry = key.status === "revoke_pending"
    const result = feedback(`${key.name} revoked`, `Couldn’t revoke ${key.name}`)
    const onSelect = () =>
      write(service.revoke, { id: key.id }).then(result.onSuccess, (error: unknown) => {
        result.onError(error)
        void props.refetch()
        if (!retry) throw error
      })
    if (retry) return [{ label: "Retry revoke", icon: IconRefresh, onSelect }]
    const confirm = {
      title: `Revoke ${key.name}?`,
      description: `Anything that uses ${key.name} stops working at once. You can’t undo this.`,
      action: "Revoke",
    }
    return [{ label: "Revoke", icon: IconTrash, onSelect, confirm }]
  }
  return (
    <ResourceTable
      fixed
      selection={{
        label: "inference keys",
        name: (key) => key.name,
        copy: { "Copy names": (key) => key.name },
        remove: {
          action: "Revoke",
          allowed: (key) => key.canRevoke && key.status === "active",
          description: "Anything using these keys stops working at once. You can’t undo this.",
          run: (keys) =>
            applyToRows(keys, (key) => write(service.revoke, { id: key.id }), "Keys revoked").then(() =>
              props.refetch(),
            ),
        },
      }}
      headerClassName="hover:bg-transparent"
      rows={props.keys.filter((key) =>
        Search.matches(query, key.name, key.prefix, props.admin ? owner(key) : undefined),
      )}
      columns={{
        Key: (key) => (
          <KeyCell item={key} expanded={open(key)} onClick={() => update({ key: open(key) ? undefined : key.id })} />
        ),
        Owner: props.admin && { width: "w-36", className: "truncate text-muted-foreground", cell: owner },
        "Last used": {
          width: "w-32",
          className: "text-muted-foreground",
          cell: (key) => (key.lastUsedAt ? RelativeTime.format(key.lastUsedAt, now) : "Never used"),
        },
        Expires: {
          width: "w-28",
          cell: ({ expiresAt }) => {
            const date = expiresAt ? formatShortDate(expiresAt) : "Never"
            const future = expiresAt !== null && Date.parse(expiresAt) > now
            return (
              <span title={future ? date : undefined} className="text-muted-foreground">
                {future ? RelativeTime.format(expiresAt, now) : date}
              </span>
            )
          },
        },
        Charged: {
          width: "w-28 text-right",
          className: "text-right tabular-nums",
          cell: (key) => charge(usage.data?.get(key.id)?.charged ?? 0),
        },
        Status: { width: "w-28", cell: (key) => statuses[key.status] },
        "": keyMenu(actions),
      }}
      tr={(key) => ({
        "data-state": open(key) ? "selected" : undefined,
        className: cn("relative cursor-pointer", open(key) && "hover:bg-muted/50"),
      })}
      after={(key, span) =>
        open(key) ? (
          <TableRow className="hover:bg-transparent">
            <TableCell id={`usage-${key.id}`} colSpan={span} className="pt-0 whitespace-normal">
              <KeyUsage usage={usage.data?.get(key.id)} period={period} modelNames={modelNames} />
            </TableCell>
          </TableRow>
        ) : null
      }
      empty={
        query ? (
          <ClearFilters message={`No keys match “${query}”.`} label="Clear search" onClear={() => setQuery("")} />
        ) : (
          "No active keys. Switch to All to see revoked and expired keys."
        )
      }
    />
  )
}

export function InferenceKeysPage() {
  const filters = useFilters()
  const { status = "active", period, update, setQuery, q = "" } = filters
  const access = useQuery({ ...canAdministerOptions(RouterContext.useRouterContext().auth), ...Loader.required })
  const admin = access.data === true
  const [creating, setCreating] = useState(false)
  const list = RouterContext.useRead((api) => api["ren-inference"].key.list, undefined, Loader.required)
  const keys = access.isPending ? sampleKeys : (list.data?.keys ?? sampleKeys)
  const live = keys.filter((key) => key.status === "active" || key.status === "revoke_pending")
  return (
    <Page
      {...settingsPages.inferenceKeys}
      loading={access.isPending || list.isPending}
      back={
        <Link to="/settings/providers" className={pageBack}>
          <IconArrowLeft />
          Back to providers
        </Link>
      }
      tabs={
        <ViewTabs
          label="Key status"
          value={status}
          onChange={(status) => update({ status })}
          items={{ active: ["Active", live.length], all: ["All", keys.length] }}
        />
      }
      actions={
        <div className="flex min-w-0 flex-auto flex-wrap items-center justify-end gap-(--ui-space-sm) @max-2xl/head:[--search-grow:1] @max-lg/head:[&>[data-slot=select-trigger]]:flex-1 @max-lg/head:[&>[data-toolbar-search]]:basis-full">
          <ToolbarSearch label={admin ? "Search keys or owners" : "Search keys"} value={q} onChange={setQuery} />
          <PeriodSelect {...Insights.periodControl(period, periods, update)} />
          <Button onClick={() => setCreating(true)}>
            <IconPlus data-icon="inline-start" />
            Create key
          </Button>
        </div>
      }
    >
      {keys.length === 0 ? (
        <EmptyState title="No inference keys yet">
          Create a key to call Ren’s models from Claude Code, Codex or a script.
        </EmptyState>
      ) : (
        <KeysTable keys={status === "all" ? keys : live} filters={filters} admin={admin} refetch={list.refetch} />
      )}
      {creating ? <CreateKeyDialog onClose={() => setCreating(false)} /> : null}
    </Page>
  )
}
