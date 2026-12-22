import type { BillingInvoiceStatus, BillingPlan, BillingSummary } from "@ren/client"
import { useInfiniteQuery, useMutation } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import { IconCheck, IconCircleCheck, IconInfoCircle } from "@tabler/icons-react"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { Button, buttonVariants } from "@ren/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@ren/ui/card"
import { formatCount, formatUsd } from "@ren/ui/format"
import { toast } from "@ren/ui/sonner"
import { formatDate, formatUtcDate } from "@ren/ui/time"
import { useState } from "react"
import { String } from "effect"
import { DialogFooter, DialogPanel, OpenDialog } from "@ren/ui/dialog"
import { Spinner } from "@ren/ui/spinner"
import { ActionButton } from "../../components/action-form.js"
import { CreditsCard } from "../../components/credits-card.js"
import { EmptyState, RetryLoad } from "../../components/empty-state.js"
import { NextPage } from "../../components/load-more.js"
import { Page, SectionLoading, SectionTitle, TableLoading, ViewTabs } from "../../components/page.js"
import { ResourceTable } from "../../components/resource-table.js"
import { StatusBadge, type StatusTone } from "../../components/status-badge.js"
import { errorMessage, reportFailure } from "../../lib/errors.js"
import { Insights } from "../../lib/insights.js"
import { settingsPages } from "../../lib/page-layout.js"
import { Pages } from "../../lib/pages.js"
import { RouterContext } from "../../lib/router-context.js"
import { Platform } from "../../platform/platform.js"
import { type Confirmation, useConfirmation } from "../../components/confirm-dialog.js"
import { OptionSelect } from "../../components/option-select.js"

const labels = { subscribe: "Subscribe", upgrade: "Upgrade", downgrade: "Downgrade", cancel: "Cancel plan" }
type PlanTransition = keyof typeof labels
type Plans = ReadonlyArray<BillingPlan> | undefined
type Target = { key: string; transition: PlanTransition }
type Progress = { key: string; transition: Exclude<PlanTransition, "cancel">; startedAt: number }

const freeFeatures = [
  "Bring your own Claude and ChatGPT subscriptions",
  "Agents in Slack and GitHub",
  "Session traces for every run",
]

const scaleFeatures = ["Higher monthly credit allowances", "Priority support"]

const free = { key: "free", name: "Free", priceCents: 0, creditsMicroUsd: 0 }

function planDetails(key: string, plans: Plans) {
  if (key === free.key) return free
  return plans?.find((item) => item.key === key) ?? { key, name: "Plan", priceCents: 0 }
}

function renewal(billing: BillingSummary) {
  const ending = billing.planStatus === "cancel_scheduled"
  const date = billing.renewsAt ? formatDate(billing.renewsAt) : null
  return { ending, date, verb: ending ? "Ends" : "Renews" }
}

const wholeDollars = (cents: number) => `$${formatCount(cents / 100)}`

function transitionTo(plan: typeof free, current: ReturnType<typeof planDetails>): PlanTransition {
  if (plan === free) return "cancel"
  if (current.key === free.key) return "subscribe"
  return plan.priceCents > current.priceCents ? "upgrade" : "downgrade"
}

function confirmCopy(target: Target, plans: Plans, endsOn: string | null): Confirmation {
  const transition = target.transition
  const plan = planDetails(target.key, plans)
  const label = labels[transition]
  const price = formatMoney(plan.priceCents, "USD")
  const description = {
    subscribe: `Checkout opens in a new tab. Credits arrive once the ${price} payment clears.`,
    upgrade: `${price} is charged to your saved card now. New credits arrive once it clears.`,
    downgrade: `Switches to ${price}/month on your next billing date. Nothing is charged today and current credits stay.`,
    cancel: `You keep access until ${endsOn ?? "your next billing date"}, then move to Free. Resubscribe anytime.`,
  }
  return {
    title: transition === "cancel" ? label : `${label} to ${plan.name}`,
    description: description[transition],
    action: transition === "subscribe" ? "Continue to checkout" : label,
    tone: transition === "cancel" ? "destructive" : "default",
    cancel: "Go back",
    working: "Working…",
  }
}

type ProgressState = "processing" | "slow" | "done"

function progressCopy(transition: Progress["transition"], state: ProgressState, name: string) {
  if (state === "done")
    return transition === "downgrade"
      ? { title: "Downgrade scheduled", description: `${name} starts on your next billing date.` }
      : { title: `You’re on ${name}`, description: "Credits have been added." }
  if (state === "slow")
    return transition === "subscribe"
      ? { title: "Still waiting for checkout", description: "Close this to pick a plan again." }
      : { title: "Still processing", description: "Your bank is slower than usual. This updates on its own." }
  if (transition === "subscribe")
    return { title: "Waiting for payment", description: "Finish checkout in the tab that opened." }
  return transition === "downgrade"
    ? { title: "Scheduling your change", description: undefined }
    : { title: "Charging your card", description: "Usually under a minute." }
}

const invoiceTones: Record<BillingInvoiceStatus, StatusTone> = {
  paid: "ok",
  pending: "neutral",
  processing: "neutral",
  failed: "error",
  cancelled: "error",
}

const formatMoney = (cents: number, currency: string) =>
  currency === "USD" ? formatUsd(cents / 100, { compact: false }) : `${(cents / 100).toFixed(2)} ${currency}`

const route = getRouteApi("/_authed/_shell/settings/_admin/billing")
const tabs = { billing: "Billing", plans: "Plans" }

const sample: BillingSummary = {
  plan: free.key,
  planStatus: null,
  renewsAt: null,
  pendingPlan: null,
  availableMicroUsd: 0,
  grantedMicroUsd: 0,
}

export function BillingPage() {
  const tab = route.useSearch({ select: (search) => search.tab ?? "billing" })
  const navigate = route.useNavigate()
  const billing = RouterContext.useRead((api) => api.billing.get, undefined)
  const plans = RouterContext.useRead((api) => api.billing.plan.list, undefined)
  const openTab = (tab: keyof typeof tabs) => void navigate({ search: { tab }, replace: true })
  const summary = billing.data ?? sample
  const content =
    tab === "plans" ? (
      <PlansGrid billing={summary} plans={plans.data} loading={plans.isPending} />
    ) : (
      <>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <PlanCard billing={summary} plans={plans.data} onChoosePlan={() => openTab("plans")} />
          <CreditsCard billing={summary} />
        </div>
        <SectionTitle>Invoices</SectionTitle>
        <Invoices />
      </>
    )
  return (
    <Page
      {...settingsPages.billing}
      loading={billing.isPending}
      tabs={<ViewTabs label="Billing & plans" value={tab} onChange={openTab} items={tabs} />}
    >
      <Alert>
        <IconInfoCircle />
        <AlertTitle>Already pay for Claude or ChatGPT?</AlertTitle>
        <AlertDescription>
          Connect those subscriptions under Providers. Plans here add Ren credits for everything else.
        </AlertDescription>
        <AlertAction className="static col-start-2 mt-2 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:self-center">
          <Link to="/settings/providers" className={buttonVariants({ variant: "secondary", size: "sm" })}>
            Go to Providers
          </Link>
        </AlertAction>
      </Alert>
      <section key={tab} data-screen="billing" aria-live="polite" className="flex flex-col gap-(--ui-space-2xl)">
        {billing.isError ? <EmptyState>Couldn’t load billing.</EmptyState> : content}
      </section>
    </Page>
  )
}

function PlanCard(props: { billing: BillingSummary; plans: Plans; onChoosePlan: () => void }) {
  const platform = Platform.usePlatform()
  const portal = RouterContext.useAction((api) => api.billing.portal)
  const openPortal = () =>
    portal.mutate(undefined, {
      onSuccess: (link) => {
        if (link.url) platform.openExternal(link.url)
      },
      onError: reportFailure("Couldn’t open the billing portal"),
    })
  const paid = props.billing.plan !== free.key
  const plan = planDetails(props.billing.plan, props.plans)
  const term = renewal(props.billing)
  const date = term.date && `${term.verb.toLowerCase()} ${term.date}`
  const detail = [paid ? `${wholeDollars(plan.priceCents)} / month` : null, date].filter(Boolean).join(" · ")
  return (
    <Card>
      <CardHeader>
        <CardDescription>Plan</CardDescription>
        <CardTitle className="text-xl">{plan.name}</CardTitle>
        {detail ? <CardDescription>{detail}</CardDescription> : null}
      </CardHeader>
      <CardFooter className="mt-auto gap-2">
        <Button variant={paid ? "secondary" : "default"} size="sm" onClick={props.onChoosePlan}>
          {paid ? "Change plan" : "Upgrade"}
        </Button>
        {paid ? (
          <ActionButton variant="secondary" size="sm" pending={portal.isPending} onClick={openPortal}>
            Payment method
          </ActionButton>
        ) : null}
      </CardFooter>
    </Card>
  )
}

function Invoices() {
  const { client } = RouterContext.useRouterContext()
  const invoices = useInfiniteQuery(Pages.invoices(client))
  const rows = invoices.data?.pages.flatMap((page) => page.invoices) ?? []
  const empty = invoices.isLoadingError ? (
    <RetryLoad resource="invoices" query={invoices} className="items-center" />
  ) : (
    "No invoices yet."
  )
  return (
    <section aria-label="Invoices" className="flex flex-col gap-3">
      <TableLoading
        resource="invoices"
        pending={invoices.isPending}
        columns={["Invoice", "Status", "Amount", ""]}
        count={2}
      >
        <ResourceTable
          rows={rows}
          empty={empty}
          columns={{
            Invoice: { className: "tabular-nums", cell: (row) => formatUtcDate(row.issuedAt) },
            Status: (row) => <StatusBadge tone={invoiceTones[row.status]}>{String.capitalize(row.status)}</StatusBadge>,
            Amount: {
              width: "text-right",
              className: "text-right tabular-nums",
              cell: (row) => formatMoney(row.amountCents, row.currency),
            },
            Open: { width: "w-20", hidden: true, className: "text-right", cell: (row) => <ViewInvoice id={row.id} /> },
          }}
        />
      </TableLoading>
      <NextPage list={invoices} />
    </section>
  )
}

function ViewInvoice(props: { id: string }) {
  const { api, queryClient, platform } = RouterContext.useRouterContext()
  const open = useMutation({
    mutationFn: async () => {
      const link = await queryClient.query(api.billing.invoice.url.queryOptions({ id: props.id }))
      if (link.url) platform.openExternal(link.url)
      else toast.error("This invoice isn’t available to view")
    },
    onError: reportFailure("Couldn’t open this invoice"),
  })
  return (
    <ActionButton variant="ghost" size="sm" pending={open.isPending} onClick={() => open.mutate()}>
      View
    </ActionButton>
  )
}

const samplePlans: ReadonlyArray<BillingPlan> = ["Pro", "Scale"].map((name, index) => ({
  key: `sample_${index}`,
  name,
  priceCents: 15_000,
  creditsMicroUsd: 150_000_000,
  description: null,
  tagline: null,
  badge: null,
  sortOrder: index,
}))

function PlansGrid(props: { billing: BillingSummary; plans: Plans; loading: boolean }) {
  const { api, platform, queryClient } = RouterContext.useRouterContext()
  const write = RouterContext.useWrite()
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({})
  const [progress, setProgress] = useState<Progress>()
  const plans = props.loading ? samplePlans : props.plans
  const billing = props.billing
  const { date, ending, verb } = renewal(billing)
  const active = planDetails(billing.plan, plans)
  const sorted = (plans ?? []).toSorted((a, b) => a.sortOrder - b.sortOrder)
  const families = [[free.name, [free]] as const, ...Map.groupBy(sorted, (plan) => plan.name)]
  const change = async ({ key, transition }: Target) => {
    if (transition === "cancel") {
      await write(api.billing.cancel, undefined)
      const renewsAt = queryClient.getQueryData(api.billing.get.queryOptions().queryKey)?.renewsAt
      toast.success(
        "Cancellation scheduled",
        renewsAt ? { description: `You keep access until ${formatDate(renewsAt)}.` } : undefined,
      )
      return
    }
    if (transition === "subscribe") {
      const checkout = await write(api.billing.subscribe, { plan: key })
      if (checkout.checkoutUrl) platform.openExternal(checkout.checkoutUrl)
    } else await write(api.billing["change-plan"], { plan: key })
    setProgress({ key, transition, startedAt: Date.now() })
  }
  const [ask, dialog] = useConfirmation<Target>((target) => ({
    confirmation: confirmCopy(target, plans, date),
    onConfirm: () =>
      change(target).catch((error: unknown) => {
        toast.error(errorMessage(error))
        throw error
      }),
  }))
  const footer = (plan: typeof free, { current }: { current: boolean }) => {
    if (current)
      return (
        <>
          <Button variant="outline" size="sm" className="w-full" disabled>
            <IconCheck data-icon="inline-start" />
            Current plan
          </Button>
          {date ? <p className="text-center text-xs text-muted-foreground">{`${verb} ${date}`}</p> : null}
        </>
      )
    if (ending)
      return (
        <p className="text-center text-sm text-muted-foreground">{plan === free && date ? `Starts ${date}` : null}</p>
      )
    const transition = transitionTo(plan, active)
    return (
      <Button variant="secondary" size="sm" className="w-full" onClick={() => ask({ key: plan.key, transition })}>
        {labels[transition]}
      </Button>
    )
  }
  const options = families.map(([name, tiers], index) => {
    const selected = Object.hasOwn(chosen, name) ? chosen[name] : billing.plan
    const plan = tiers.find((tier) => tier.key === selected) ?? tiers.at(0)
    if (!plan) return null
    const current = plan.key === billing.plan
    const isFree = plan === free
    const features = isFree
      ? freeFeatures
      : [
          `${wholeDollars(Insights.dollars(plan.creditsMicroUsd) * 100)} in credits every month`,
          ...(index > 1 ? scaleFeatures : []),
        ]
    return (
      <Card
        key={name}
        aria-label={`${name} plan`}
        {...(current && { "aria-current": true, className: "bg-transparent" })}
      >
        <CardHeader className="gap-2">
          <CardTitle className="text-base">{name}</CardTitle>
          {tiers.length > 1 ? (
            <OptionSelect
              items={tiers.map((tier) => ({ value: tier.key, label: `${wholeDollars(tier.priceCents)}/month` }))}
              value={plan.key}
              onValueChange={(value) => setChosen((previous) => ({ ...previous, [name]: value }))}
              aria-label={`${name} monthly amount`}
              className="w-full tabular-nums"
            />
          ) : (
            <p className="text-xl font-medium tabular-nums">
              {isFree ? free.name : wholeDollars(plan.priceCents)}
              {isFree ? null : <span className="font-normal text-muted-foreground">/month</span>}
            </p>
          )}
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            {isFree ? "Includes:" : `Everything in ${families[index - 1]?.[0]}, plus:`}
          </p>
          <ul className="flex flex-col gap-3">
            {features.map((feature) => (
              <li key={feature} className="flex items-start gap-2 text-sm">
                <IconCheck className="mt-0.5 size-4 shrink-0" />
                <span>{feature}</span>
              </li>
            ))}
          </ul>
        </CardContent>
        <CardFooter className="flex-col gap-2">{footer(plan, { current })}</CardFooter>
      </Card>
    )
  })
  return (
    <>
      <SectionLoading resource="plans" loading={props.loading}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">{options}</div>
      </SectionLoading>
      {dialog}
      {progress ? (
        <PlanChangeProgress
          progress={progress}
          billing={props.billing}
          name={planDetails(progress.key, plans).name}
          onClose={() => setProgress(undefined)}
        />
      ) : null}
    </>
  )
}

function PlanChangeProgress(props: { progress: Progress; billing: BillingSummary; name: string; onClose: () => void }) {
  const { key, startedAt, transition } = props.progress
  const reached = props.billing.plan === key || props.billing.pendingPlan === key
  const polled = RouterContext.useRead((api) => api.billing.get, undefined, {
    refetchInterval: reached ? false : 2_000,
  })
  const slowAfter = transition === "subscribe" ? 10 * 60_000 : 90_000
  const elapsed = Math.max(polled.dataUpdatedAt, polled.errorUpdatedAt) - startedAt
  const waiting = elapsed > slowAfter ? "slow" : "processing"
  const state = reached ? "done" : waiting
  const pending = state === "processing"
  return (
    <OpenDialog pending={pending} onClose={props.onClose}>
      <DialogPanel
        {...progressCopy(transition, state, props.name)}
        showCloseButton={!pending}
        headerClassName="items-center text-center"
        headerStart={
          reached ? (
            <IconCircleCheck className="size-8 text-chart-2" />
          ) : (
            <Spinner className="size-6 text-muted-foreground" />
          )
        }
      >
        {pending ? null : (
          <DialogFooter>
            <Button className="w-full" onClick={props.onClose}>
              Done
            </Button>
          </DialogFooter>
        )}
      </DialogPanel>
    </OpenDialog>
  )
}
