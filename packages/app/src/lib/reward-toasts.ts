export * as RewardToasts from "./reward-toasts.js"

import type { OnboardingInfo } from "@ren/client"
import type { RenQuery } from "@ren/client/react"
import type { QueryClient } from "@tanstack/react-query"
import { Option, Schema } from "effect"
import { createElement } from "react"
import { IconConfettiFilled } from "@tabler/icons-react"
import { toast } from "@ren/ui/sonner"
import type { Platform } from "../platform/platform.js"
import { Auth } from "./auth.js"
import { OnboardingSteps } from "./onboarding-steps.js"

interface Context {
  readonly queryClient: QueryClient
  readonly api: ReturnType<typeof RenQuery.make>
}

const Snapshot = Schema.Struct({
  earned: Schema.Record(Schema.String, Schema.Number),
  complete: Schema.Boolean,
  admin: Schema.Boolean,
})
type Snapshot = typeof Snapshot.Type

const SnapshotJson = Schema.fromJsonString(Snapshot)

const storageKey = "onboarding.before"

const confetti = createElement(IconConfettiFilled, {
  className: "size-4 text-[color-mix(in_oklab,var(--chart-1)_65%,white)]",
})

const snapshotOf = (info: OnboardingInfo, options: { readonly admin: boolean }): Snapshot => {
  const progress = OnboardingSteps.progress(OnboardingSteps.states(info, options))
  return {
    earned: Object.fromEntries(
      [...info.organization.steps, ...info.personal.steps].map((state) => [state.step, state.earnedByCallerMicroUsd]),
    ),
    complete: progress.done === progress.total,
    admin: options.admin,
  }
}

export function snapshot(context: Context) {
  const info = context.queryClient.getQueryData(context.api.onboarding.get.queryOptions().queryKey)
  return info && snapshotOf(info, { admin: context.queryClient.getQueryData(Auth.authKeys.canAdminister()) === true })
}

export async function announce(context: Context, before: Snapshot | undefined) {
  if (!before) return
  const after = await context.queryClient
    .query({ ...context.api.onboarding.get.queryOptions(), staleTime: 0 })
    .catch(() => undefined)
  if (!after) return
  const now = snapshotOf(after, { admin: before.admin })
  const gained = Object.keys(now.earned).flatMap((step) => {
    const amount = (now.earned[step] ?? 0) - (before.earned[step] ?? 0)
    return amount > 0 ? [{ step, amount }] : []
  })
  const total = gained.reduce((sum, each) => sum + each.amount, 0)
  if (total === 0) return
  const organization =
    context.queryClient.getQueryData(context.api.me.get.queryOptions().queryKey)?.organization?.name ??
    "Your organization"
  const earned = `${organization} earned ${OnboardingSteps.usd(total)} in credits`
  if (now.complete && !before.complete)
    return void toast.success("Onboarding complete", { icon: confetti, description: `${earned}.` })
  toast.success(earned, {
    icon: confetti,
    description: gained.map((each) => OnboardingSteps.title(each.step)).join(", "),
  })
}

export function remember(context: Context & { readonly platform: Platform.Info }) {
  const before = snapshot(context)
  if (before) context.platform.windowStorage?.set(storageKey, Schema.encodeSync(SnapshotJson)(before))
}

export function announceReturn(context: Context & { readonly platform: Platform.Info }) {
  const stored = context.platform.windowStorage?.get(storageKey)
  context.platform.windowStorage?.remove(storageKey)
  if (stored === undefined) return
  void announce(context, Option.getOrUndefined(Schema.decodeUnknownOption(SnapshotJson)(stored)))
}
