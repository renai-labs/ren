import { useId, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  IconLayoutGridAdd,
  IconBrain,
  IconBrowser,
  IconBuildingFactory2,
  IconCheck,
  IconCircleCheck,
  IconClock,
  IconChevronDown,
  IconConfettiFilled,
  IconListCheck,
  IconStarFilled,
  IconServer,
  IconTerminal2,
  IconUsers,
  IconWebhook,
  type Icon,
} from "@tabler/icons-react"
import type { OnboardingReward, OnboardingStep } from "@ren/client"
import { buttonVariants } from "@ren/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@ren/ui/collapsible"
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@ren/ui/item"
import { Skeleton } from "@ren/ui/skeleton"
import { cn } from "cn"
import { AppIcon } from "../../components/app-icon.js"
import { ChannelMark } from "../../components/channel-mark.js"
import { EmptyState } from "../../components/empty-state.js"
import { Page } from "../../components/page.js"
import { AppRegistryLists } from "../../lib/app-registry.js"
import { canAdministerOptions } from "../../lib/auth.js"
import { OnboardingSteps } from "../../lib/onboarding-steps.js"
import { RouterContext } from "../../lib/router-context.js"
import { useOnboarding } from "../../lib/use-onboarding.js"
import { StepAction } from "./step-action.js"
import { StepHints } from "./step-hints.js"

const row =
  "flex-nowrap gap-3 rounded-none text-left focus-visible:ring-inset enabled:hover:bg-muted/50 disabled:cursor-progress [a]:hover:bg-muted/50"

const taskRow = cn(row, "min-h-16 items-center px-4 py-3")

const partRow = cn(row, "min-h-10 py-2 pr-4 pl-12")

const stepIcons: Partial<Record<OnboardingStep, Icon>> = {
  "github.starred": IconStarFilled,
  "apps.connected": IconLayoutGridAdd,
  "memory.imported": IconBrain,
  "member.joined": IconUsers,
  "artifact.created": IconBrowser,
  "schedule.created": IconClock,
  "webhook.created": IconWebhook,
  "factory.created": IconBuildingFactory2,
  "custom-app.created": IconServer,
  "iac.applied": IconTerminal2,
}

export function OnboardingPage() {
  const { api, auth } = RouterContext.useRouterContext()
  const onboarding = useOnboarding()
  const failed = useQuery(api.onboarding.get.queryOptions()).isError
  const admin = useQuery(canAdministerOptions(auth)).data ?? false
  const states = onboarding?.states ?? OnboardingSteps.states(OnboardingSteps.sample, { admin })
  const progress = onboarding?.progress ?? OnboardingSteps.progress(states)
  return (
    <Page
      title="Onboarding"
      description={
        !onboarding || progress.availableMicroUsd > 0
          ? "Finish each step to earn Ren credits."
          : "Set up Ren for you and your team."
      }
      loading={!onboarding && !failed}
    >
      {failed ? (
        <EmptyState title="Couldn’t load onboarding">Reload the page to try again.</EmptyState>
      ) : (
        <div className="flex flex-col gap-8">
          <Summary states={states} progress={progress} />
          <Checklist states={states} />
        </div>
      )}
    </Page>
  )
}

function Summary(props: {
  states: ReadonlyArray<OnboardingSteps.State>
  progress: ReturnType<typeof OnboardingSteps.progress>
}) {
  const progress = props.progress
  const complete = progress.done === progress.total
  const next = props.states.find((state) => !state.done && state.task.action)
  return (
    <section aria-label="Progress" className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p className="flex items-center gap-2 text-sm font-medium">
            {complete ? (
              <IconConfettiFilled aria-hidden className="size-4 text-[color-mix(in_oklab,var(--chart-1)_65%,white)]" />
            ) : null}
            {complete ? "Onboarding complete" : `${progress.done} of ${progress.total} steps done`}
          </p>
          {progress.availableMicroUsd > 0 ? (
            <p className="text-sm text-muted-foreground tabular-nums">
              {progress.earnedMicroUsd === 0 ? (
                <>Earn up to {OnboardingSteps.usd(progress.availableMicroUsd)} in credits</>
              ) : (
                <>
                  <span className="font-medium text-foreground">{OnboardingSteps.usd(progress.earnedMicroUsd)}</span> of{" "}
                  {OnboardingSteps.usd(progress.availableMicroUsd)} in credits earned
                </>
              )}
            </p>
          ) : null}
        </div>
        <div aria-hidden className="flex gap-1">
          {props.states.map((state, index) => (
            <span
              key={state.task.step}
              className={cn(
                "h-1.5 min-w-0 flex-1 rounded-full transition-colors duration-300 ease-out motion-reduce:transition-none",
                index < progress.done ? "bg-[color-mix(in_oklab,var(--chart-1)_65%,white)]" : "bg-muted",
              )}
            />
          ))}
        </div>
      </div>
      {next && !complete ? (
        <div className="border-t">
          <h2 className="px-4 pt-3 text-xs font-medium text-muted-foreground">Up next</h2>
          <TaskRow state={next} featured />
        </div>
      ) : null}
    </section>
  )
}

const sections = [
  { checklist: "personal", title: "For you" },
  { checklist: "organization", title: "For your organization" },
] as const

function Checklist(props: { states: ReadonlyArray<OnboardingSteps.State> }) {
  const open = props.states.filter((state) => !state.done)
  const done = props.states.filter((state) => state.done)
  const shared = props.states.some((state) => state.checklist === "organization")
  return (
    <div className="flex flex-col gap-8">
      {!shared && open.length > 0 ? <Steps states={open} /> : null}
      {shared
        ? sections.map((section) => {
            const all = props.states.filter((state) => state.checklist === section.checklist)
            const left = open.filter((state) => state.checklist === section.checklist)
            if (left.length === 0) return null
            return (
              <section
                key={section.checklist}
                aria-labelledby={`onboarding-${section.checklist}`}
                className="grid gap-3"
              >
                <h2 id={`onboarding-${section.checklist}`} className="flex items-center gap-1.5 text-sm font-medium">
                  {section.title}
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {all.length - left.length} of {all.length}
                  </span>
                </h2>
                <Steps states={left} />
              </section>
            )
          })
        : null}
      {done.length > 0 ? (
        <Collapsible defaultOpen={open.length === 0}>
          <CollapsibleTrigger className="group/done -ml-1 flex items-center gap-1.5 rounded-md px-1 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            Completed
            <span className="font-normal tabular-nums">{done.length}</span>
            <IconChevronDown
              aria-hidden
              className="size-4 transition-transform duration-200 ease-out group-data-panel-open/done:rotate-180 motion-reduce:transition-none"
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
            <div className="pt-3">
              <Steps states={done} />
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  )
}

function Steps(props: { states: ReadonlyArray<OnboardingSteps.State> }) {
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card">
      {props.states.map((state) => (
        <li key={state.task.step}>{state.parts.length > 0 ? <GroupRow state={state} /> : <TaskRow state={state} />}</li>
      ))}
    </ul>
  )
}

function StepMark(props: { state: OnboardingSteps.State }) {
  const task = props.state.task
  const Glyph = stepIcons[task.step]
  return (
    <ItemMedia className="size-5 text-muted-foreground group-has-[[data-slot=item-description]]/item:translate-y-0 group-has-[[data-slot=item-description]]/item:self-center">
      {props.state.done ? <IconCircleCheck aria-hidden className="size-5 text-chart-2" /> : null}
      {!props.state.done && task.action?.kind === "channel" ? (
        <ChannelMark provider={task.action.provider} className="size-5" />
      ) : null}
      {!props.state.done && Glyph ? <Glyph aria-hidden className="size-5" /> : null}
      <span className="sr-only">{props.state.done ? "Done:" : "To do:"}</span>
    </ItemMedia>
  )
}

function Reward(props: { reward: OnboardingReward | null; earnedMicroUsd: number; done: boolean }) {
  const reward = props.reward
  const earned = props.done || !reward
  const amount = earned ? props.earnedMicroUsd : reward.microUsd * (reward.upTo ?? 1)
  if (amount === 0) return null
  return (
    <span
      className={cn("font-normal whitespace-nowrap tabular-nums", earned ? "text-chart-2" : "text-muted-foreground")}
    >
      <span aria-hidden className="mr-2 text-muted-foreground/60">
        ·
      </span>
      <span className="sr-only">{earned ? "Earned " : "Earn "}</span>
      {!earned && reward.upTo ? "Up to " : "+"}
      {OnboardingSteps.usd(amount)}
    </span>
  )
}

function TaskText(props: {
  state: OnboardingSteps.State
  count?: string | undefined
  detailsId?: string | undefined
  children?: ReactNode
}) {
  return (
    <ItemContent className="min-w-0 gap-0.5">
      <ItemTitle className="flex-wrap gap-x-2 gap-y-0 leading-5">
        {props.state.task.title}
        <span id={props.detailsId} className="contents">
          {props.count ? (
            <span className="font-normal whitespace-nowrap text-muted-foreground tabular-nums">{props.count}</span>
          ) : null}
          <Reward reward={props.state.reward} earnedMicroUsd={props.state.earnedMicroUsd} done={props.state.done} />
        </span>
      </ItemTitle>
      <ItemDescription className="line-clamp-none text-xs text-pretty">{props.state.task.description}</ItemDescription>
      {props.children}
    </ItemContent>
  )
}

function ActionHint(props: {
  icon: Icon
  featured?: boolean | undefined
  className?: string | undefined
  children: ReactNode
}) {
  return (
    <span
      className={buttonVariants({
        variant: props.featured ? "default" : "secondary",
        size: "sm",
        className: cn(
          "pointer-events-none -my-0.75 shrink-0",
          props.className,
          !props.featured &&
            "transition-opacity duration-150 ease-out motion-reduce:transition-none max-sm:hidden pointer-fine:opacity-0 pointer-fine:group-hover/item:opacity-100 pointer-fine:group-focus-visible/item:opacity-100",
        ),
      })}
    >
      <props.icon data-icon="inline-start" />
      {props.children}
    </span>
  )
}

function TaskRow(props: { state: OnboardingSteps.State; featured?: boolean | undefined }) {
  const state = props.state
  const action = state.task.action
  if (action && (!state.done || action.kind === "invite")) {
    const hint = StepHints.byKind[action.kind]
    return (
      <StepAction action={action} label={state.task.title} className={taskRow}>
        <StepMark state={state} />
        <TaskText state={state}>
          {props.featured ? (
            <ActionHint icon={hint.icon} featured className="mt-2.5 mb-0 w-fit sm:hidden">
              {hint.label}
            </ActionHint>
          ) : null}
        </TaskText>
        <ActionHint icon={hint.icon} featured={props.featured} className="max-sm:hidden">
          {hint.label}
        </ActionHint>
      </StepAction>
    )
  }
  return (
    <Item className={taskRow}>
      <StepMark state={state} />
      <TaskText state={state} />
    </Item>
  )
}

function GroupRow(props: { state: OnboardingSteps.State }) {
  const state = props.state
  const needed = state.task.needed ?? state.parts.length
  const partsDone = state.parts.filter((part) => part.done).length
  const count = needed > 1 ? `${Math.min(partsDone, needed)} of ${needed}` : undefined
  const detailsId = useId()
  return (
    <Collapsible defaultOpen={!state.done}>
      <Item
        render={<CollapsibleTrigger aria-label={state.task.title} aria-describedby={detailsId} />}
        className={taskRow}
      >
        <StepMark state={state} />
        <TaskText state={state} count={count} detailsId={detailsId} />
        <ActionHint icon={IconListCheck}>
          <span className="group-data-panel-open/item:hidden">Show steps</span>
          <span className="hidden group-data-panel-open/item:inline">Hide steps</span>
        </ActionHint>
      </Item>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <ul aria-label={`Steps for ${state.task.title}`} className="pb-2">
          {state.parts.map((part) => (
            <li key={part.part.step}>
              <PartRow part={part} />
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

function PartRow(props: { part: OnboardingSteps.PartState }) {
  const { api } = RouterContext.useRouterContext()
  const registry = useQuery(AppRegistryLists.bySlugs(api, OnboardingSteps.appSlugs))
  const part = props.part.part
  const done = props.part.done
  const app = registry.data?.items.find((each) => each.slug === part.slug)
  const content = (
    <>
      <ItemMedia>
        {registry.isPending ? (
          <Skeleton className="size-5 rounded-md" />
        ) : (
          <AppIcon name={app?.name ?? part.title} description={app?.description} icon={app?.icon} size="sm" />
        )}
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className={cn("font-normal", done && "text-muted-foreground")}>
          {part.title}
          <Reward reward={props.part.reward} earnedMicroUsd={props.part.earnedMicroUsd} done={done} />
        </ItemTitle>
      </ItemContent>
      {done ? (
        <span className="flex items-center gap-1 text-xs text-chart-2">
          <IconCheck aria-hidden className="size-3.5" />
          Done
        </span>
      ) : (
        <ActionHint icon={StepHints.byKind.app.icon}>{StepHints.byKind.app.label}</ActionHint>
      )}
    </>
  )
  if (done) return <Item className={partRow}>{content}</Item>
  return (
    <StepAction action={{ kind: "app", slug: part.slug }} label={`Connect ${part.title}`} className={partRow}>
      {content}
    </StepAction>
  )
}
