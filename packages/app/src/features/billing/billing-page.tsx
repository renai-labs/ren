import { useState } from "react"
import type { BillingInvoice, BillingPlan, BillingSummary as Summary } from "@ren/client"
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
// ast-grep-ignore: no-import-alias -- the styled Link from @ren/ui renders this router Link
import { Link as RouterLink } from "@tanstack/react-router"
import { Button } from "@ren/ui/button"
import { Link } from "@ren/ui/link"
import { Loading } from "@ren/ui/loading"
import { toast } from "@ren/ui/sonner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@ren/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@ren/ui/tabs"
import { formatDate, formatUtcDate } from "@ren/ui/time"
import { cn } from "cn"
import { EmptyState } from "../../components/empty-state.js"
import { LoadMore } from "../../components/load-more.js"
import { Page, TableCard, TableEmpty, TableSample, useShapeId } from "../../components/page.js"
import { errorMessage } from "../../lib/errors.js"
import { Insights } from "../../lib/insights.js"
import { Pages } from "../../lib/pages.js"
import { RouterContext } from "../../lib/router-context.js"
import { Platform } from "../../platform/platform.js"
import {
  cheapestFamily,
  formatMoney,
  freePlan,
  invoiceStatus,
  monthly,
  planName,
  planPriceCents,
  wholeDollars,
} from "./plan-cards.js"
import { CancelPlan, PlansTable } from "./plans-table.js"

const route = getRouteApi("/_authed/_shell/settings/_admin/billing")

const sample: Summary = {
  plan: freePlan,
  planStatus: null,
  renewsAt: null,
  pendingPlan: null,
  availableMicroUsd: 0,
  grantedMicroUsd: 0,
}

const microUsdPerCent = 10_000

const dollars = (microUsd: number) => formatMoney(Math.round(microUsd / microUsdPerCent), "USD")

export function BillingPage() {
  const { api } = RouterContext.useRouterContext()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const tab = search.tab ?? "billing"
  const billing = useQuery(api.billing.get.queryOptions())
  const plans = useQuery(api.billing.plan.list.queryOptions())
  const openTab = (next: string) =>
    void navigate({ search: { tab: next === "plans" ? "plans" : "billing" }, replace: true })
  const summary = billing.data ?? sample
  return (
    <Page
      title="Billing & plans"
      shape={`page-${tab}`}
      loading={billing.isPending}
      tabs={
        <Tabs value={tab} onValueChange={(value: string) => openTab(value)}>
          <TabsList aria-label="Billing & plans" className="gap-1 bg-transparent p-0 group-data-horizontal/tabs:h-6.5">
            <TabsTrigger value="billing" className="w-15 flex-none">
              Billing
            </TabsTrigger>
            <TabsTrigger value="plans" className="w-15 flex-none">
              Plans
            </TabsTrigger>
          </TabsList>
        </Tabs>
      }
    >
      <section key={tab} className={cn("flex flex-col", tab === "plans" ? "gap-8" : "gap-10 pt-2")}>
        {billing.isError ? (
          <EmptyState
            action={
              <Button variant="outline" onClick={() => void billing.refetch()}>
                Try again
              </Button>
            }
          >
            Couldn’t load billing. Check your connection and try again.
          </EmptyState>
        ) : null}
        {!billing.isError && tab === "plans" ? (
          <>
            <PlanNote billing={summary} plans={plans.data} />
            {plans.isError ? (
              <EmptyState
                action={
                  <Button variant="outline" onClick={() => void plans.refetch()}>
                    Try again
                  </Button>
                }
              >
                Couldn’t load plans. Check your connection and try again.
              </EmptyState>
            ) : (
              <PlansTable billing={summary} plans={plans.data} loading={plans.isPending} />
            )}
          </>
        ) : null}
        {!billing.isError && tab === "billing" ? (
          <>
            <PlanSummary billing={summary} plans={plans.data} onChoosePlan={() => openTab("plans")} />
            <Credits billing={summary} />
            <Invoices />
          </>
        ) : null}
      </section>
    </Page>
  )
}

function PlanNote(props: { billing: Summary; plans: ReadonlyArray<BillingPlan> | undefined }) {
  return (
    <p className="text-sm text-muted-foreground">
      You are on the <span className="text-foreground">{planName(props.billing.plan, props.plans)} plan</span>. Already
      pay for Claude or ChatGPT? Connect those subscriptions under{" "}
      <Link appearance="content" render={<RouterLink to="/settings/providers" />}>
        Providers
      </Link>
      .
    </p>
  )
}

function PlanSummary(props: {
  billing: Summary
  plans: ReadonlyArray<BillingPlan> | undefined
  onChoosePlan: () => void
}) {
  const paid = props.billing.plan !== freePlan
  const family = cheapestFamily(props.plans)
  const date = props.billing.renewsAt ? formatDate(props.billing.renewsAt) : null
  const ending = props.billing.planStatus === "cancel_scheduled"
  const name = planName(props.billing.plan, props.plans)
  const upgrade = family ? `Upgrade to ${family.name}` : "Upgrade"
  const detail = paid
    ? date && `${ending ? "Ends" : "Renews"} ${date}`
    : family && `${family.name} adds Ren credits every month, from ${wholeDollars(family.fromCents)}.`
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-card py-2.75 pr-2.75 pl-6">
      <p className="flex min-w-0 grow flex-wrap items-center gap-x-2 text-sm">
        <span className="font-medium">
          {paid ? `${name}, ${monthly(planPriceCents(props.billing.plan, props.plans))}` : name}
        </span>
        {detail ? <span className="text-muted-foreground">{detail}</span> : null}
      </p>
      <div className="flex items-center gap-2">
        {paid && !ending ? <CancelPlan plans={props.plans} renewsAt={props.billing.renewsAt} /> : null}
        <Button onClick={props.onChoosePlan}>{paid ? "Upgrade plan" : upgrade}</Button>
      </div>
    </div>
  )
}

const spendParts = [
  { label: "Models", swatch: "bg-spend-models", micro: (row: Spend) => row.models },
  { label: "Machine time", swatch: "bg-spend-compute", micro: (row: Spend) => row.compute },
  { label: "Apps managed by Ren", swatch: "bg-spend-tools", micro: (row: Spend) => row.tools },
]

type Spend = { readonly models: number; readonly compute: number; readonly tools: number }

const noSpend: Spend = { models: 0, compute: 0, tools: 0 }

function cycleStart(renewsAt: string) {
  const start = new Date(renewsAt)
  start.setUTCMonth(start.getUTCMonth() - 1)
  return start.toISOString()
}

function Credits(props: { billing: Summary }) {
  const { api } = RouterContext.useRouterContext()
  const shapeId = useShapeId("credits-spend")
  const granted = props.billing.grantedMicroUsd
  const available = Math.max(props.billing.availableMicroUsd, 0)
  const depleted = granted > 0 && props.billing.availableMicroUsd <= 0
  const renewsAt = granted > 0 ? props.billing.renewsAt : null
  const spend = useQuery({
    ...api.insights.query.queryOptions(
      Insights.input({}, { from: renewsAt ? cycleStart(renewsAt) : "", to: renewsAt ?? "" }, "none", {
        payer: "ren",
      }),
    ),
    enabled: renewsAt !== null,
  })
  const used = spend.data?.rows.at(0)?.cost ?? noSpend
  const share = (micro: number) => (granted > 0 ? Math.min((Math.max(micro, 0) / granted) * 100, 100) : 0)
  return (
    <section aria-label="Ren credits" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-0.5">
          <p className="text-sm text-muted-foreground">Ren credits</p>
          <p className="flex items-baseline gap-2">
            <span className={cn("text-display font-medium tabular-nums", depleted && "text-destructive")}>
              {dollars(available)}
            </span>
            <span className="text-sm text-muted-foreground">
              {granted > 0 ? `of ${dollars(granted)} remaining` : "remaining"}
            </span>
          </p>
        </div>
        <Link appearance="quiet" className="text-sm font-medium" render={<RouterLink to="/settings/usage" />}>
          View usage
        </Link>
      </div>
      <div aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-sm">
        {renewsAt
          ? spendParts.map((part) => (
              // oxlint-disable-next-line react/forbid-dom-props -- each part's width is its share of the spend
              <div key={part.label} className={part.swatch} style={{ width: `${share(part.micro(used))}%` }} />
            ))
          : null}
        <div className="min-w-px flex-1 bg-secondary" />
      </div>
      {renewsAt ? (
        <Loading id={shapeId} loading={spend.isPending} label="Loading credit use">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
            <p className="text-muted-foreground">Used</p>
            <dl className="flex flex-wrap items-center gap-x-6 gap-y-1">
              {spendParts.map((part) => (
                <div key={part.label} className="flex items-center gap-1.5">
                  <dt className="flex items-center gap-1.5 text-muted-foreground">
                    <span aria-hidden className={cn("size-2 rounded-full", part.swatch)} />
                    {part.label}
                  </dt>
                  <dd className="font-medium tabular-nums">{dollars(part.micro(used))}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Loading>
      ) : null}
    </section>
  )
}

function invoicesNotice(status: "pending" | "error" | "success", count: number) {
  if (status === "pending") return null
  if (status === "error") return "Couldn’t load invoices. Check your connection and try again."
  if (count === 0) return "No invoices yet."
  return null
}

function Invoices() {
  const { api, client } = RouterContext.useRouterContext()
  const queryClient = useQueryClient()
  const platform = Platform.usePlatform()
  const invoices = useInfiniteQuery(Pages.invoices(client))
  const [opening, setOpening] = useState<string | null>(null)
  const rows = invoices.data?.pages.flatMap((page) => page.invoices) ?? []
  const notice = invoicesNotice(invoices.status, rows.length)
  const shapeId = useShapeId("invoices")
  const open = (id: string) => {
    setOpening(id)
    void queryClient
      .query(api.billing.invoice.url.queryOptions({ id }))
      .then(
        (link) => {
          if (link.url) platform.openExternal(link.url)
          else toast.error("This invoice isn’t available to view")
        },
        (error: unknown) => toast.error("Couldn’t open this invoice", { description: errorMessage(error) }),
      )
      .finally(() => setOpening(null))
  }
  return (
    <section aria-labelledby="invoices-heading" className="flex flex-col gap-3">
      <h2 id="invoices-heading" className="text-md font-medium">
        Invoices
      </h2>
      <Loading id={shapeId} loading={invoices.isPending} label="Loading invoices">
        {invoices.isPending ? (
          <TableSample columns={["Invoice", "Status", "Amount"]} count={2} />
        ) : (
          <InvoiceTable
            rows={rows}
            notice={notice}
            opening={opening}
            onOpen={open}
            onRetry={invoices.isError ? () => void invoices.refetch() : undefined}
          />
        )}
      </Loading>
      <LoadMore
        more={invoices.hasNextPage}
        loading={invoices.isFetchingNextPage}
        onMore={() => void invoices.fetchNextPage()}
      />
    </section>
  )
}

function InvoiceTable(props: {
  rows: ReadonlyArray<BillingInvoice>
  notice: string | null
  onRetry: (() => void) | undefined
  opening: string | null
  onOpen: (id: string) => void
}) {
  return (
    <TableCard className="[&_td]:px-2 sm:[&_td]:px-4 [&_th]:px-2 sm:[&_th]:px-4">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Invoice</TableHead>
            <TableHead className="sm:w-50">Status</TableHead>
            <TableHead className="sm:w-56">Amount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.notice ? (
            <TableEmpty columns={3}>
              <span className="flex flex-col items-center gap-3">
                {props.notice}
                {props.onRetry ? (
                  <Button variant="outline" size="sm" onClick={props.onRetry}>
                    Try again
                  </Button>
                ) : null}
              </span>
            </TableEmpty>
          ) : null}
          {props.rows.map((invoice) => (
            <TableRow key={invoice.id}>
              <TableCell>
                {/* oxlint-disable-next-line react/forbid-elements -- the date is underlined text that opens the invoice; Button would restyle it */}
                <button
                  type="button"
                  disabled={props.opening === invoice.id}
                  onClick={() => props.onOpen(invoice.id)}
                  className="rounded-xs tabular-nums underline decoration-border underline-offset-4 outline-none hover:decoration-current focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                >
                  {formatUtcDate(invoice.issuedAt)}
                  <span className="sr-only">, open invoice</span>
                </button>
              </TableCell>
              <TableCell className="text-muted-foreground">{invoiceStatus(invoice.status).label}</TableCell>
              <TableCell className="text-muted-foreground tabular-nums">
                {formatMoney(invoice.amountCents, invoice.currency)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  )
}
