export * as Automations from "./automations.js"

import type { ScheduleInfo, ScheduleRunStatus, WebhookInfo } from "@ren/client"
import { Primitive } from "@ren/schema/primitive"
import { Session } from "@ren/schema/session"
import { Slug } from "@ren/util/slug"
import { Equal, Struct } from "effect"
import { Routing } from "./routing.js"
import { cadenceOf, scheduleOf, type Cadence } from "./schedules.js"
import { Webhooks } from "./webhooks.js"

import { startCadence } from "./schedules.js"
export { startCadence }

export const Search = Routing.search({ kind: Routing.choice("schedules", "webhooks"), schedule: Routing.text })
export type Search = typeof Search.Type

export const EditorSearch = Routing.search({
  trigger: Routing.choice("schedule", "webhook"),
  tab: Routing.choice("settings", "runs"),
  space: Routing.text,
  session: Routing.text,
  request: Routing.text,
  outcome: Routing.text,
})
export type EditorSearch = typeof EditorSearch.Type

export const newSlug = "new"

export type ListKind = NonNullable<Search["kind"]>

// oxlint-disable-next-line ren/no-comments -- The chats that people start. Runs of schedules and webhooks show in each automation's run history; search leaves them out, and the chat list shows them only when its filter asks for them.
export const chatOrigins: ReadonlyArray<Session.Origin> = Session.Origin.literals.filter(
  (origin) => origin !== "schedule" && origin !== "webhook",
)

// oxlint-disable-next-line ren/no-comments -- An automation is one schedule or one webhook of a space: a name, the instructions for the agent and its one trigger.
export type Automation = ReturnType<typeof ofTrigger>

export const presetLabel = (preset: { appName: string; name: string }) => `${preset.appName} · ${preset.name}`

export type Source = ScheduleInfo | WebhookInfo

export const ofTrigger = (source: Source) =>
  "preset" in source
    ? {
        source,
        name: source.preset ? presetLabel({ appName: source.preset.appName, name: source.name }) : source.name,
        active: source.mode === "live",
        webhook: source,
        schedule: undefined,
      }
    : { source, name: source.name, active: source.status === "active", schedule: source, webhook: undefined }

export const canSwitch = ({ active, schedule, webhook }: Automation) =>
  active || (webhook ? Webhooks.canGoLive(webhook) : schedule.status === "paused")

export const statusOf = (automation: Automation) => {
  if ((automation.schedule?.pausedReason ?? "user") !== "user" || automation.webhook?.modeReason)
    return { label: "Needs attention", tone: "attention" as const }
  if (automation.active) return { label: "Active", tone: "active" as const }
  return { label: "Off", tone: "off" as const }
}

type PresetRef = Readonly<Pick<NonNullable<WebhookInfo["preset"]>, "appId" | "preset">>

export type Trigger =
  | { readonly kind: "schedule"; readonly cadence: Cadence; readonly preset?: never }
  | { readonly kind: "webhook"; readonly preset: PresetRef | null; readonly cadence?: never }

export interface Draft {
  readonly name: string
  readonly message: string
  readonly agent: string
  readonly spaceId: string
  readonly active: boolean
  readonly trigger: Trigger | undefined
  readonly target: ScheduleInfo["target"]
  readonly fallback: string | null
  readonly runAsMe: boolean
  readonly parser: Webhooks.ParserDraft | undefined
}

export const presetKey = (preset: PresetRef) => `${preset.appId}/${preset.preset}`

export const scheduleTrigger = (cadence: Cadence): Trigger => ({ kind: "schedule", cadence })

export const webhookTrigger = (preset?: PresetRef | null): Trigger => ({
  kind: "webhook",
  preset: preset ? Struct.pick(preset, ["appId", "preset"]) : null,
})

const blank = {
  name: "",
  message: "",
  agent: Webhooks.defaultAgent,
  active: true,
  trigger: undefined,
  target: "new-chat",
  fallback: null,
  runAsMe: false,
  parser: undefined,
} as const

export const draftOf = (
  automation: Automation | undefined,
  defaultSpace: string,
  zone: string,
  trigger?: EditorSearch["trigger"],
): Draft => {
  if (!automation)
    return {
      ...blank,
      spaceId: defaultSpace,
      trigger:
        trigger === "webhook" ? webhookTrigger() : trigger && scheduleTrigger(startCadence("daily", zone, undefined)),
    }
  const { source, schedule, webhook } = automation
  const draft = {
    ...blank,
    name: automation.name,
    message: source.message ?? "",
    agent: source.agentId ?? blank.agent,
    spaceId: source.spaceId,
    active: automation.active,
  }
  if (schedule) return { ...draft, trigger: scheduleTrigger(cadenceOf(schedule.when, zone)), target: schedule.target }
  const parser = Webhooks.parserDraft(webhook)
  return { ...draft, trigger: webhookTrigger(webhook.preset), fallback: webhook.fallbackUserId, parser }
}

export const nameOrDefault = (name: string) => name.trim() || "Untitled"

export const prepare = (draft: Draft, automation?: Automation) => ({
  name: nameOrDefault(draft.name),
  message: draft.message.trim(),
  agentId: draft.agent === Webhooks.defaultAgent ? null : draft.agent,
  draft,
  automation,
  when: scheduleOf(draft.trigger?.cadence),
})

export const webhookUpdate = (webhook: WebhookInfo, { draft, name, message, agentId }: ReturnType<typeof prepare>) => {
  const parser = draft.parser && !webhook.preset ? Webhooks.parserOf(draft.parser) : undefined
  return {
    agentId,
    fallbackUserId: draft.fallback,
    ...(!webhook.preset && { name, message }),
    ...(parser && !Equal.equals(parser, Webhooks.parserOf(Webhooks.parserDraft(webhook))) && { parser }),
  }
}

export const problemOf = ({ draft, when, message }: ReturnType<typeof prepare>): string | undefined => {
  if (!draft.spaceId) return "Choose a space."
  if (!draft.trigger) return "Add a trigger."
  if (draft.trigger.cadence && !when)
    return draft.trigger.cadence.frequency === "once" ? "Pick a date and a time." : "Fix the schedule."
  if (when && "at" in when && Date.parse(when.at) <= Date.now()) return "Pick a time in the future."
  return message ? undefined : "Write the instructions for the agent."
}

export function changedFields<T extends object>(base: NoInfer<Partial<Record<keyof T, unknown>>>, next: T): Partial<T> {
  const patch: Partial<T> = {}
  for (const key of Struct.keys(next)) if (!Equal.equals(next[key], base[key])) patch[key] = next[key]
  return patch
}

// oxlint-disable-next-line ren/no-comments -- A slug that no schedule and no webhook of the space has, so a new automation never takes the address of another.
export const freeSlug = (name: string, taken: ReadonlySet<string>) =>
  Slug.free(
    Slug.of(nameOrDefault(name), Primitive.maximumSlugLength) || "automation",
    new Set([...taken, newSlug]),
    Primitive.maximumSlugLength,
  )

export const json = ({ name, source: { message, agentId }, schedule, webhook }: Automation) => {
  const trigger = { schedule: schedule?.when ?? null, webhook: webhook ? Struct.pick(webhook, ["url", "mode"]) : null }
  return JSON.stringify({ name, instructions: message ?? "", agentId, ...trigger }, null, 2)
}

export const scheduleStatus = {
  pending: { label: "Waiting", tone: "waiting" },
  started: Webhooks.outcomes.started,
  skipped: { label: "Skipped", tone: "quiet" },
  failed: Webhooks.outcomes.failed,
} as const satisfies Record<ScheduleRunStatus, { label: string; tone: Webhooks.Tone }>
