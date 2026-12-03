import { useState } from "react"
import type { WebhookInfo } from "@ren/client"
import {
  DatePicker,
  ScheduleTrigger,
  AddTrigger,
  TriggerWarning,
  TriggerList,
  WebhookTrigger,
} from "../../../../src/features/automations/triggers.js"
import { RunStatus } from "../../../../src/features/automations/run-status.js"
import { NewAutomationButton } from "../../../../src/features/automations/automations-list.js"
import { Automations } from "../../../../src/lib/automations.js"
import type { Frequency } from "../../../../src/lib/schedules.js"
import { Webhooks } from "../../../../src/lib/webhooks.js"
import { useRecorded } from "../../kit/data.js"
import { control, story, type Ctx } from "../../kit/story.js"

const section = "Automations"
const source = ["packages/app/src/features/automations/triggers.tsx"]
const spaceId = "spc_01M8BC4VV9MZM69ZWNH3W3VKWC"
const id = "whk_01M8BCGXBEN4H78FNWFEYN3N45"
const key = `GET /webhooks/${id}`
const noop = () => undefined
const cadence = control.select(
  "Frequency",
  ["hourly", "daily", "weekdays", "weekly", "monthly", "once", "custom"],
  "daily",
)
function Schedule({ ctx }: { ctx: Ctx }) {
  const [value, set] = useState(() => ({
    ...Automations.startCadence(ctx.get<Frequency>("cadence"), "UTC", undefined),
    time: "09:00",
    cron: ctx.text("cron"),
  }))
  return (
    <ScheduleTrigger
      cadence={value}
      active={ctx.on("active")}
      onChange={(patch) => set((v) => ({ ...v, ...patch }))}
      onRemove={ctx.on("removable") ? noop : undefined}
    />
  )
}
export const schedule = story({
  title: "Schedule trigger",
  section,
  source,
  width: 760,
  controls: {
    cadence,
    active: control.boolean("Active", true),
    removable: control.boolean("Can remove", true),
    cron: control.text("Cron expression", "0 9 * * 1-5"),
    state: control.state(["idle", "cron-editor"], "idle", { when: { cadence: ["custom"] } }),
  },
  render: (ctx) => <Schedule ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("cadence", "custom") && ctx.is("state", "cron-editor"))
      await play.click(`text=${ctx.text("cron") || "Set cron"}`)
  },
})
function Webhook({ ctx }: { ctx: Ctx }) {
  const sample = useRecorded<WebhookInfo>(key)
  return (
    <WebhookTrigger
      webhook={
        ctx.is("kind", "new")
          ? undefined
          : {
              ...sample,
              preset: ctx.is("kind", "preset") ? sample.preset : null,
              hasSigningSecret: ctx.on("signed"),
              parser: {
                ...sample.parser,
                signature: { kind: "header", header: "x-ren-secret" },
              } as WebhookInfo["parser"],
            }
      }
      label={ctx.text("label")}
      spaceId={spaceId}
      onRemove={ctx.on("removable") ? noop : undefined}
      onCopyUrl={noop}
      onCopyAuthHeader={noop}
    />
  )
}
export const webhook = story({
  title: "Webhook trigger",
  section,
  source,
  width: 760,
  controls: {
    kind: control.select("Trigger", ["custom", "preset", "new"]),
    signed: control.boolean("Auth header set"),
    label: control.text("Label", "Issue reported"),
    removable: control.boolean("Can remove", true),
  },
  render: (ctx) => <Webhook ctx={ctx} />,
})
function Add({ ctx }: { ctx: Ctx }) {
  const [current, set] = useState<string | undefined>(ctx.is("kind", "new") ? undefined : ctx.get("kind"))
  return (
    <AddTrigger
      current={current}
      only={ctx.on("only") ? "schedule" : undefined}
      presets={
        ctx.on("presets")
          ? [
              {
                appId: "app_01M8BC2C8JCC6XMGDGC41MSMGV",
                preset: "issue-created",
                appName: "GitHub",
                name: "Issue opened",
                description: "When an issue is opened",
                message: "Triage this issue",
                turnedOn: ctx.on("inUse"),
              },
            ]
          : []
      }
      onSchedule={(v) => set(v)}
      onWebhook={() => set("webhook")}
      onPreset={(v) => set(Automations.presetKey(v))}
    />
  )
}
const addControls = {
  kind: control.select("Current trigger", ["new", "schedule", "webhook"]),
  only: control.boolean("Schedules only"),
  presets: control.boolean("Offer app presets", true),
  inUse: control.boolean("Preset already on"),
  state: control.state(["closed", "open"]),
}
export const addTrigger = story({
  title: "Add or change trigger menu",
  section,
  source,
  controls: addControls,
  render: (ctx) => <Add ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "open")) await play.click('[data-slot="dropdown-menu-trigger"]')
  },
})
export const triggerList = story({
  title: "Automation trigger list",
  section,
  source,
  width: 760,
  controls: {
    ...addControls,
    cadence,
    active: control.boolean("Active", true),
    removable: control.boolean("Can remove", true),
    cron: control.text("Cron", "0 9 * * *"),
  },
  render: (ctx) => (
    <TriggerList add={<Add ctx={ctx} />}>{ctx.is("kind", "new") ? null : <Schedule ctx={ctx} />}</TriggerList>
  ),
  play: addTrigger.play!,
})
export const warning = story({
  title: "Webhook trigger warning",
  section,
  source,
  width: 640,
  controls: { reason: control.select("Reason", Object.keys(Webhooks.modeReasons)) },
  render: (ctx) => {
    const sample = useRecorded<WebhookInfo>(key)
    return (
      <TriggerWarning
        active
        webhook={{ ...sample, modeReason: ctx.get<NonNullable<WebhookInfo["modeReason"]>>("reason") }}
      />
    )
  },
})
export const datePicker = story({
  title: "Automation date picker",
  section,
  source,
  controls: {
    date: control.select("Selection", ["empty", "selected"]),
    label: control.text("Label", "Run date"),
    state: control.state(["closed", "open"]),
  },
  render: (ctx) => (
    <DatePicker
      label={ctx.text("label")}
      placeholder="Choose a date"
      value={ctx.is("date", "selected") ? "2026-12-06" : ""}
      onChange={noop}
    />
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "open")) await play.click('[data-slot="popover-trigger"]')
  },
})
export const runStatus = story({
  title: "Automation run status",
  section,
  source: ["packages/app/src/features/automations/run-status.tsx"],
  controls: {
    tone: control.select("Tone", ["done", "working", "failed", "waiting", "quiet"]),
    label: control.text("Label", "Run completed"),
  },
  render: (ctx) => <RunStatus tone={ctx.get<Automations.Tone>("tone")}>{ctx.text("label")}</RunStatus>,
})
export const newButton = story({
  title: "New automation button",
  section,
  source: ["packages/app/src/features/automations/automations-list.tsx"],
  controls: { scoped: control.boolean("In a space") },
  render: (ctx) => <NewAutomationButton spaceId={ctx.on("scoped") ? spaceId : undefined} />,
})
