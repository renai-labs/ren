import type { BillingInvoice, BillingPlan, BillingSummary } from "@ren/client"
import { useQuery } from "@tanstack/react-query"
import { PlansGrid } from "../../../../src/features/billing/plans-grid.js"
import { RouterContext } from "../../../../src/lib/router-context.js"
import { fail, json, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"
import type { Play } from "../../kit/play.js"
import { advanceStageClock } from "../../stage/clock.js"

const at = "/settings/billing"
const section = "Settings"
const renewal = "2026-12-15T12:00:00.000Z"
const plans: BillingPlan[] = [
  ["pro", "Pro", 5000],
  ["scale", "Scale", 15000],
  ["scale-plus", "Scale", 30000],
].map(([key, name, price], i) => ({
  key: String(key),
  name: String(name),
  priceCents: Number(price),
  creditsMicroUsd: Number(price) * 10000,
  sortOrder: i,
  tagline: null,
  badge: null,
  description: null,
}))
const planControls = {
  plan: control.account(["free", "pro", "scale"], "free", { label: "Current plan" }),
  ending: control.boolean("Cancellation scheduled", false, { when: { plan: ["pro", "scale"] } }),
  renews: control.boolean("Renewal date", true),
}
const summary = (ctx: Ctx): BillingSummary => ({
  plan: ctx.get("plan"),
  planStatus: ctx.get("plan") === "free" ? null : ctx.on("ending") ? "cancel_scheduled" : "active",
  renewsAt: ctx.is("plan", "free") || !ctx.on("renews") ? null : renewal,
  pendingPlan: null,
  availableMicroUsd: ctx.is("balance", "depleted", "none") ? 0 : 52_000_000,
  grantedMicroUsd: ctx.is("balance", "none") ? 0 : 75_000_000,
})
const payApi = (ctx: Ctx) => {
  let changed: string | undefined
  const mutate = (req: MockRequest) => {
    if (ctx.is("state", "submitting")) return pending
    if (ctx.is("state", "payment-failed"))
      return fail("UnavailableError", "The billing provider could not confirm the change.")
    if (ctx.is("state", "done") && req.body && typeof req.body === "object" && "plan" in req.body)
      changed = String(req.body.plan)
    return req.path.endsWith("subscribe") ? { checkoutUrl: "https://checkout.example.invalid" } : json(null, 204)
  }
  return {
    "GET /billing": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? fail(500)
        : () => ({ ...summary(ctx), ...(changed ? { pendingPlan: changed } : {}) }),
    "GET /billing/plans": ctx.is("data", "plans-loading") ? pending : ctx.is("data", "no-paid-plans") ? [] : plans,
    "POST /billing/subscribe": mutate,
    "POST /billing/change-plan": mutate,
    "POST /billing/cancel": mutate,
  }
}
const planStage = async (ctx: Ctx, play: Play) => {
  if (ctx.is("data", "loading", "failed", "plans-loading", "no-paid-plans") || ctx.is("state", "view")) return
  if (ctx.is("state", "tier-menu")) {
    await play.click('[aria-label="Scale monthly amount"]')
    return
  }
  if (ctx.on("ending") && !ctx.is("plan", "free")) return
  const action = ctx.is("plan", "free")
    ? "Subscribe"
    : ctx.is("state", "cancel-confirmation")
      ? "Cancel plan"
      : ctx.is("plan", "pro")
        ? "Upgrade"
        : "Downgrade"
  await play.click(`text=${action}`)
  if (ctx.is("state", "confirm", "cancel-confirmation")) return
  await play.click('[data-dialog="confirm"] [data-slot="dialog-footer"] > button:last-child')
  if (ctx.is("state", "slow")) {
    await play.find('[role="dialog"]:not([data-dialog="confirm"])')
    advanceStageClock(11 * 60_000)
    await play.find('[role="dialog"] [data-slot="dialog-footer"] button', 6000)
  }
}
const states = control.state([
  "view",
  "tier-menu",
  "confirm",
  "cancel-confirmation",
  "submitting",
  "payment-failed",
  "processing",
  "slow",
  "done",
])
function PlanGridPreview() {
  const { api } = RouterContext.useRouterContext()
  const billing = useQuery(api.billing.get.queryOptions())
  const list = useQuery(api.billing.plan.list.queryOptions())
  return (
    <PlansGrid
      billing={
        billing.data ?? {
          plan: "free",
          planStatus: null,
          pendingPlan: null,
          renewsAt: null,
          availableMicroUsd: 0,
          grantedMicroUsd: 0,
        }
      }
      plans={list.data}
      loading={list.isPending}
    />
  )
}
export const grid = story({
  title: "Subscription plans and plan-change dialogs",
  section,
  at,
  width: 1040,
  height: 700,
  source: ["packages/app/src/features/billing/plans-grid.tsx"],
  controls: { ...planControls, state: states, data: control.data(["available", "plans-loading", "no-paid-plans"]) },
  api: payApi,
  render: () => <PlanGridPreview />,
  play: planStage,
})
const statuses: BillingInvoice["status"][] = ["paid", "pending", "processing", "failed", "cancelled"]
export default story({
  title: "Billing and invoices",
  section,
  source: [
    "packages/app/src/features/billing/billing-page.tsx",
    "packages/app/src/routes/_authed/_shell/settings/_admin/billing.tsx",
  ],
  route: (ctx) => at + (ctx.is("tab", "plans") ? "?tab=plans" : ""),
  controls: {
    ...planControls,
    tab: control.select("Tab", ["billing", "plans"]),
    data: control.data(["loaded", "loading", "failed", "invoices-loading", "invoices-failed", "no-invoices"]),
    balance: control.select("Credits", ["remaining", "depleted", "none"]),
    count: control.quantity("Invoices", 5, [1, 5, 24]),
    currency: control.select("Invoice currency", ["USD", "EUR"]),
    action: control.state(
      ["view", "opening-invoice", "invoice-unavailable", "invoice-failed", "portal-pending", "portal-failed"],
      "view",
      { when: { tab: ["billing"] } },
    ),
  },
  api: (ctx) => ({
    ...payApi(ctx),
    "GET /billing/invoices": ctx.is("data", "invoices-loading")
      ? pending
      : ctx.is("data", "invoices-failed")
        ? fail(500)
        : (req: MockRequest) => {
            const total = ctx.is("data", "no-invoices") ? 0 : ctx.number("count"),
              page = Number(req.query.get("page") ?? 1),
              size = Number(req.query.get("perPage") ?? 10),
              start = (page - 1) * size
            return {
              invoices: Array.from({ length: Math.max(0, Math.min(size, total - start)) }, (_, i): BillingInvoice => ({
                id: `invoice-${start + i}`,
                number: `NW-${1200 + start + i}`,
                status: statuses[(start + i) % statuses.length]!,
                currency: ctx.get("currency"),
                amountCents: 4450 + i * 200,
                issuedAt: `2026-11-${String(1 + ((start + i) % 26)).padStart(2, "0")}T12:00:00Z`,
              })),
              nextPage: page * size < total ? page + 1 : null,
            }
          },
    "GET /billing/invoices/:id/url": ctx.is("action", "opening-invoice")
      ? pending
      : ctx.is("action", "invoice-failed")
        ? fail(500)
        : { url: null },
    "POST /billing/portal": ctx.is("action", "portal-pending") ? pending : fail(500),
  }),
  play: async (ctx, play) => {
    if (!ctx.is("tab", "billing") || ctx.is("data", "loading", "failed")) return
    if (ctx.is("action", "portal-pending", "portal-failed") && !ctx.is("plan", "free"))
      await play.click("text=Payment method")
    if (
      ctx.is("action", "opening-invoice", "invoice-unavailable", "invoice-failed") &&
      ctx.is("data", "loaded") &&
      ctx.number("count") > 0
    )
      await play.click("text=View")
  },
  presets: [
    { label: "Payment provider unavailable", values: { plan: "pro", action: "portal-failed" } },
    { label: "Cancellation scheduled", values: { plan: "scale", ending: true, tab: "plans" } },
  ],
})
