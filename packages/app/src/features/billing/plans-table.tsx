import { Fragment, useId, useState } from "react"
import type { BillingPlan, BillingSummary } from "@ren/client"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { IconCircleCheck } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@ren/ui/dialog"
import { Loading } from "@ren/ui/loading"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@ren/ui/select"
import { toast } from "@ren/ui/sonner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ren/ui/tooltip"
import { Spinner } from "@ren/ui/spinner"
import { Table } from "@ren/ui/table"
import { formatDate } from "@ren/ui/time"
import { cn } from "cn"
import { ConfirmDialog } from "../../components/confirm-dialog.js"
import { useShapeId } from "../../components/page.js"
import { IconHelp, IconIncluded } from "../../icons/plans.js"
import { errorMessage } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { Platform } from "../../platform/platform.js"
import {
  confirmCopy,
  freePlan,
  planCards,
  planName,
  planPriceCents,
  progressCopy,
  slowAfterMs,
  type PlanCard,
  type PlanTransition,
  type ProgressState,
} from "./plan-cards.js"

type Change = Exclude<PlanTransition, "cancel">

const pollEveryMs = 2_000

const samplePlans: ReadonlyArray<BillingPlan> = [5_000, 10_000].map((priceCents, index) => ({
  key: `sample_${index}`,
  name: "Team",
  priceCents,
  creditsMicroUsd: priceCents * 10_000,
  description: null,
  tagline: null,
  badge: null,
  sortOrder: index,
}))

const unavailableTeam: PlanCard = {
  key: "team",
  name: "Team",
  price: "",
  paid: true,
  status: null,
  current: false,
  tiers: null,
  action: null,
}

type Progress = { readonly target: string; readonly transition: Change; readonly startedAt: number }

export function PlansTable(props: {
  billing: BillingSummary
  plans: ReadonlyArray<BillingPlan> | undefined
  loading: boolean
}) {
  const shapeId = useShapeId("plans")
  const [chosen, setChosen] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<{ key: string; transition: PlanTransition } | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const plans = props.loading ? samplePlans : props.plans
  const all = planCards({
    billing: props.billing,
    plans,
    tier: chosen,
    formatDate,
  })
  const paid = all.filter((card) => card.paid)
  const cards = [
    ...(props.billing.plan === freePlan ? all.filter((card) => !card.paid) : []),
    ...(paid.length > 0 ? paid : [unavailableTeam]),
  ]
  return (
    <>
      <Loading id={shapeId} loading={props.loading} label="Loading plans">
        <PlansComparison
          cards={cards}
          onTier={setChosen}
          onAction={(key, transition) => setConfirming({ key, transition })}
        />
      </Loading>
      {confirming ? (
        <ConfirmPlanChange
          target={confirming}
          plans={plans}
          renewsAt={props.billing.renewsAt}
          onClose={() => setConfirming(null)}
          onStarted={setProgress}
        />
      ) : null}
      {progress ? (
        <PlanChangeProgress
          progress={progress}
          billing={props.billing}
          plans={plans}
          onClose={() => setProgress(null)}
        />
      ) : null}
    </>
  )
}

export function CancelPlan(props: { plans: ReadonlyArray<BillingPlan> | undefined; renewsAt: string | null }) {
  const [confirming, setConfirming] = useState(false)
  return (
    <>
      <Button variant="outline" onClick={() => setConfirming(true)}>
        Cancel plan
      </Button>
      {confirming ? (
        <ConfirmPlanChange
          target={{ key: freePlan, transition: "cancel" }}
          plans={props.plans}
          renewsAt={props.renewsAt}
          onClose={() => setConfirming(false)}
        />
      ) : null}
    </>
  )
}

function ConfirmPlanChange(props: {
  target: { key: string; transition: PlanTransition }
  plans: ReadonlyArray<BillingPlan> | undefined
  renewsAt: string | null
  onClose: () => void
  onStarted?: (progress: Progress) => void
}) {
  const { api } = RouterContext.useRouterContext()
  const queryClient = useQueryClient()
  const platform = Platform.usePlatform()
  const subscribe = useMutation(api.billing.subscribe.mutationOptions())
  const changePlan = useMutation(api.billing["change-plan"].mutationOptions())
  const cancel = useMutation(api.billing.cancel.mutationOptions())
  const failed = (error: unknown) => toast.error(errorMessage(error))
  const target = props.target
  const run = async () => {
    if (target.transition === "cancel") {
      await cancel.mutateAsync(undefined, { onError: failed })
      const renewsAt = queryClient.getQueryData(api.billing.get.queryOptions().queryKey)?.renewsAt
      toast.success(
        "Cancellation scheduled",
        renewsAt ? { description: `You keep access until ${formatDate(renewsAt)}.` } : undefined,
      )
      return
    }
    if (target.transition === "subscribe") {
      const checkout = await subscribe.mutateAsync({ plan: target.key }, { onError: failed })
      if (checkout.checkoutUrl) platform.openExternal(checkout.checkoutUrl)
    } else await changePlan.mutateAsync({ plan: target.key }, { onError: failed })
    props.onStarted?.({ target: target.key, transition: target.transition, startedAt: Date.now() })
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      confirmation={{
        ...confirmCopy({
          transition: target.transition,
          name: planName(target.key, props.plans),
          priceCents: planPriceCents(target.key, props.plans),
          endsOn: props.renewsAt ? formatDate(props.renewsAt) : null,
        }),
        cancel: "Go back",
        working: "Working…",
      }}
      onConfirm={run}
    />
  )
}

function progressState(
  progress: Progress,
  seen: { readonly reached: boolean; readonly checkedAt: number },
): ProgressState {
  if (seen.reached) return "done"
  return seen.checkedAt - progress.startedAt > slowAfterMs[progress.transition] ? "slow" : "processing"
}

function PlanChangeProgress(props: {
  progress: Progress
  billing: BillingSummary
  plans: ReadonlyArray<BillingPlan> | undefined
  onClose: () => void
}) {
  const { api } = RouterContext.useRouterContext()
  const reached = props.billing.plan === props.progress.target || props.billing.pendingPlan === props.progress.target
  const polled = useQuery({ ...api.billing.get.queryOptions(), refetchInterval: reached ? false : pollEveryMs })
  const state = progressState(props.progress, {
    reached,
    checkedAt: Math.max(polled.dataUpdatedAt, polled.errorUpdatedAt),
  })
  const copy = progressCopy(props.progress.transition, state, planName(props.progress.target, props.plans))
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && state !== "processing") props.onClose()
      }}
    >
      <DialogContent showCloseButton={state !== "processing"}>
        <DialogHeader className="items-center text-center">
          {state === "done" ? (
            <IconCircleCheck className="size-8 text-chart-2" />
          ) : (
            <Spinner className="size-6 text-muted-foreground" />
          )}
          <DialogTitle>{copy.title}</DialogTitle>
          {copy.description ? <DialogDescription>{copy.description}</DialogDescription> : null}
        </DialogHeader>
        {state === "processing" ? null : (
          <DialogFooter>
            <Button className="w-full" onClick={props.onClose}>
              Done
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

type Feature = {
  readonly label: string
  readonly help?: string
  readonly paidOnly?: boolean
}

const sections: ReadonlyArray<{ readonly title: string; readonly features: ReadonlyArray<Feature> }> = [
  { title: "Usage", features: [{ label: "Your own Claude or ChatGPT subscription" }] },
  {
    title: "Ren credits pay for",
    features: [
      {
        label: "Ren inference",
        paidOnly: true,
        help: "Use any of Ren’s 280+ models with no subscription of your own.",
      },
      {
        label: "Apps managed by Ren",
        paidOnly: true,
        help: "90+ apps, such as Firecrawl and Apollo.io, run on Ren’s accounts. No API keys needed.",
      },
      {
        label: "Browser use",
        paidOnly: true,
        help: "Agents work on websites in a cloud browser. You can watch the page and take control.",
      },
      { label: "Compute", paidOnly: true, help: "The machines your agents work on." },
      {
        label: "Image and video generation",
        paidOnly: true,
        help: "Generate images with GPT Image and Gemini, and video with Sora 2 and Veo 3, at each model’s API price.",
      },
      {
        label: "Subscription fallback",
        paidOnly: true,
        help: "When your subscription reaches its limit, calls move to Ren’s models.",
      },
    ],
  },
  {
    title: "Run and control work",
    features: [
      { label: "Chats from anywhere", help: "Start a chat from the web or mobile app, Slack, GitHub or Ren MCP." },
      { label: "Schedules" },
      { label: "Webhooks" },
      { label: "Subagents", help: "Agents call other agents as helpers for parts of a task." },
      { label: "Permissions and approvals" },
      {
        label: "Agent questions",
        help: "Ren pauses and asks when it needs a decision. Pick an answer or type your own.",
      },
    ],
  },
  {
    title: "Organize and reuse",
    features: [
      {
        label: "Spaces",
        help: "A space keeps one team’s or client’s chats, tasks, files, apps and agents together. Only its members can see it.",
      },
      { label: "Tasks" },
      { label: "Agents" },
      {
        label: "Skills",
        help: "Teach agents your team’s repeatable work. A skill is a folder of instructions, and can come from a GitHub repository.",
      },
      {
        label: "Factories",
        help: "Chain agents, such as plan, build, review and QA, so work moves from one to the next.",
      },
      {
        label: "Import your setup",
        help: "Bring repositories, instructions, agents, skills and MCP servers from Claude Code, Codex or OpenCode.",
      },
    ],
  },
  {
    title: "Context and storage",
    features: [
      { label: "Repositories" },
      {
        label: "Drive",
        help: "Files that people and agents share, for the organization and for each space. Up to 100 MB a file.",
      },
      { label: "Memory", help: "Ren keeps what it learns between chats, for the organization and for each space." },
      { label: "Instructions" },
      { label: "Databases for artifacts" },
      {
        label: "Secrets and app accounts",
        help: "Keep a secret or an app account personal, or share it with a space or the whole organization.",
      },
    ],
  },
  {
    title: "Create and share",
    features: [
      { label: "Documents, spreadsheets and PDFs" },
      { label: "Slides" },
      { label: "Dashboards, reports and small apps" },
      { label: "Shareable chat record" },
    ],
  },
  {
    title: "Models and machines",
    features: [
      { label: "280+ models from 20+ providers" },
      { label: "Your own API keys" },
      { label: "Machine sizes", help: "From 1 to 8 vCPUs and 1 to 8 GB of memory." },
      {
        label: "Custom machines",
        help: "Add your packages and build commands, and limit which hosts a machine can reach.",
      },
    ],
  },
  {
    title: "Team and developer tools",
    features: [
      { label: "Members and roles" },
      {
        label: "Shared spaces",
        help: "Everyone in a space sees its chats and results, and can use its secrets and app accounts.",
      },
      { label: "Usage", help: "See cost by space, member, agent and model, for the last 7, 30 or 90 days." },
      { label: "Activity", help: "Every step of a chat, with its inputs and outputs." },
      { label: "CLI, API and MCP server" },
      {
        label: "Infrastructure as code",
        help: "Keep your whole setup as files in Git. Review each change as a plan before it applies.",
      },
    ],
  },
  {
    title: "Apps and channels",
    features: [
      { label: "Slack" },
      { label: "GitHub" },
      { label: "Linear" },
      { label: "Telegram" },
      { label: "Email", help: "Give a space its own address that receives work and replies in the same thread." },
      { label: "350+ apps on your own accounts" },
      { label: "Your own MCP servers" },
    ],
  },
]

const column = (card: PlanCard) => cn("px-3 sm:px-6", card.paid && "border-x bg-card")

function PlansComparison(props: {
  cards: ReadonlyArray<PlanCard>
  onTier: (key: string) => void
  onAction: (key: string, transition: PlanTransition) => void
}) {
  const id = (card: PlanCard) => (card.paid ? "paid" : card.key)
  return (
    <Table
      className={cn(
        "w-full border-separate border-spacing-0 text-sm",
        props.cards.length > 1 && "min-w-120 sm:min-w-150",
      )}
    >
      <colgroup>
        <col />
        {props.cards.map((card) => (
          <col key={id(card)} className="w-36 sm:w-60" />
        ))}
      </colgroup>
      <thead>
        <tr>
          <td aria-hidden />
          {props.cards.map((card) => (
            <th
              key={id(card)}
              scope="col"
              aria-current={card.current ? "true" : undefined}
              className={cn(
                "pt-5 pb-3 text-left align-bottom font-normal",
                column(card),
                card.paid && "rounded-t-xl border-t",
              )}
            >
              <span className="flex flex-col gap-0.5">
                <span className="text-lg font-medium">{card.name}</span>
                {card.price ? (
                  <span className="flex items-baseline gap-1">
                    <span className="font-medium tabular-nums">{card.price}</span>
                    <span className="text-muted-foreground">a month</span>
                  </span>
                ) : null}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          <td aria-hidden />
          {props.cards.map((card) => (
            <td key={id(card)} className={cn("py-2.5", column(card))}>
              <PlanOption card={card} onTier={props.onTier} />
            </td>
          ))}
        </tr>
        <tr>
          <td aria-hidden />
          {props.cards.map((card) => (
            <td key={id(card)} className={cn("pt-4 pb-2", column(card))}>
              <PlanAction card={card} onAction={(transition) => props.onAction(card.key, transition)} />
            </td>
          ))}
        </tr>
      </tbody>
      {sections.map((section) => (
        <tbody key={section.title}>
          <tr>
            <th scope="rowgroup" className="pt-10 pr-4 pb-3 text-left text-md font-medium">
              {section.title}
            </th>
            {props.cards.map((card) => (
              <td aria-hidden key={id(card)} className={column(card)} />
            ))}
          </tr>
          {section.features.map((feature) => (
            <tr key={feature.label} className="group/row">
              <th scope="row" className="border-b py-2.75 pr-4 text-left font-normal group-last/row:border-b-0">
                <span className="flex items-center gap-1.5">
                  {feature.label}
                  {feature.help ? <FeatureHelp label={feature.label} help={feature.help} /> : null}
                </span>
              </th>
              {props.cards.map((card) => (
                <td key={id(card)} className={cn("border-b py-2.75 group-last/row:border-b-0", column(card))}>
                  <FeatureValue included={card.paid || !feature.paidOnly} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      ))}
      <tbody aria-hidden>
        <tr>
          <td aria-hidden className="h-5" />
          {props.cards.map((card) => (
            <td aria-hidden key={id(card)} className={cn(column(card), card.paid && "rounded-b-xl border-b")} />
          ))}
        </tr>
      </tbody>
    </Table>
  )
}

function FeatureHelp(props: { label: string; help: string }) {
  const helpId = useId()
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          // oxlint-disable-next-line react/forbid-elements -- a bare icon trigger; Button would add padding the row does not draw
          <button
            type="button"
            aria-label={`About ${props.label}`}
            aria-describedby={helpId}
            className="rounded-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        }
      >
        <IconHelp className="size-4" />
      </TooltipTrigger>
      <TooltipContent className="max-w-72">{props.help}</TooltipContent>
      <span id={helpId} hidden>
        {props.help}
      </span>
    </Tooltip>
  )
}

function FeatureValue(props: { included: boolean }) {
  return props.included ? (
    <>
      <IconIncluded className="size-4" />
      <span className="sr-only">Included</span>
    </>
  ) : (
    <>
      <span aria-hidden className="text-muted-foreground">
        –
      </span>
      <span className="sr-only">Not included</span>
    </>
  )
}

function PlanOption(props: { card: PlanCard; onTier: (key: string) => void }) {
  const card = props.card
  if (!card.paid) return <span className="text-muted-foreground">The full platform</span>
  if (!card.tiers) return null
  return (
    <Select
      items={card.tiers.flatMap((group) =>
        group.tiers.map((tier) => ({ value: tier.key, label: `${group.name} · ${tier.label}` })),
      )}
      value={card.key}
      onValueChange={(key) => props.onTier(String(key))}
    >
      <SelectTrigger aria-label="Plan and monthly amount" className="w-full tabular-nums">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {card.tiers.map((group, index) => (
          <Fragment key={group.name}>
            {index > 0 ? <SelectSeparator /> : null}
            <SelectGroup>
              <SelectLabel>{group.name}</SelectLabel>
              {group.tiers.map((tier) => (
                <SelectItem key={tier.key} value={tier.key}>
                  {tier.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </Fragment>
        ))}
      </SelectContent>
    </Select>
  )
}

function PlanAction(props: { card: PlanCard; onAction: (transition: PlanTransition) => void }) {
  const card = props.card
  if (card.action) {
    const transition = card.action.transition
    return (
      <Button
        variant={transition === "subscribe" || transition === "upgrade" ? "default" : "outline"}
        className="w-full"
        onClick={() => props.onAction(transition)}
      >
        {card.action.label}
      </Button>
    )
  }
  if (card.current)
    return (
      <Button variant="outline" className="w-full" disabled>
        Current plan
      </Button>
    )
  if (card.status) return <p className="flex h-8 items-center justify-center text-muted-foreground">{card.status}</p>
  return (
    <Button className="w-full" disabled>
      Upgrade
    </Button>
  )
}
