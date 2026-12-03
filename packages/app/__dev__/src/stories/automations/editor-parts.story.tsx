import { useState } from "react"
import type {
  ScheduleInfo,
  ScheduleRunInfo,
  ScheduleRunReason,
  ScheduleRunStatus,
  WebhookInfo,
  WebhookRequestInfo,
  WebhookRequestOutcome,
} from "@ren/client"
import { Table, TableBody } from "@ren/ui/table"
import { Advanced, FallbackSelect, RunHistory, RunRow } from "../../../../src/features/automations/automation-editor.js"
import { RunSheet } from "../../../../src/routes/_authed/_shell/automations/-run-sheet.js"
import { Automations } from "../../../../src/lib/automations.js"
import { Webhooks } from "../../../../src/lib/webhooks.js"
import { useRecorded } from "../../kit/data.js"
import { fail, pending } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { ids, fakeId } from "../spaces-core/shape.js"

const space = ids.factory,
  scheduleId = "sch_01M8BCGFWD2R41CKNM08Z4ZFEW",
  webhookId = "whk_01M8BCGXBEN4H78FNWFEYN3N45",
  at = `/spaces/${space}/automations/weekly-release`
const common = {
  section: "Automations",
  at,
  width: 780,
  source: ["packages/app/src/features/automations/automation-editor.tsx"],
} as const
const kind = control.select("Trigger", ["schedule", "webhook"]),
  outcomes = [
    "queued",
    "started",
    "continued",
    "failed",
    "recorded",
    "throttled",
    "answered",
    "rejected",
    "ignored",
    "duplicate",
  ] as const
const states = ["pending", "started", "skipped", "failed"] as const
const fallbackValue = (ctx: Ctx) =>
  ctx.is("owner", "me")
    ? ids.me
    : ctx.is("owner", "member")
      ? ids.priya
      : ctx.is("owner", "former-member")
        ? fakeId("usr", 99)
        : null
const owner = control.select("Fallback", ["debug", "me", "member", "former-member"])
function useSource(ctx: Ctx) {
  const sch = useRecorded<ScheduleInfo>(`GET /schedules/${scheduleId}`)
  const hook = useRecorded<WebhookInfo>(`GET /webhooks/${webhookId}`)
  return ctx.is("kind", "webhook")
    ? Automations.ofWebhook({ ...hook, fallbackUserId: fallbackValue(ctx) })
    : Automations.ofSchedule({
        ...sch,
        target: ctx.on("sameChat") ? { sessionId: ids.chat } : "new-chat",
        when: ctx.is("cadence", "once")
          ? { at: "2026-12-02T09:30:00Z" }
          : {
              cron: "0 9 * * 1-5",
              timeZone: "UTC",
              ...(ctx.is("cadence", "ends") ? { until: "2026-12-31T09:00:00Z" } : {}),
            },
      })
}
const stamp = (i: number) => new Date(Date.now() - (i + 1) * 3600000).toISOString()
function historyApi(ctx: Ctx) {
  const runs = Array.from({ length: ctx.number("count") }, (_, i): ScheduleRunInfo => {
    const status = ctx.is("status", "mixed") ? states[i % states.length]! : ctx.get<ScheduleRunStatus>("status")
    return {
      id: fakeId("srn", i),
      scheduleId,
      scheduledAt: stamp(i),
      startedAt: status === "started" ? stamp(i) : null,
      trigger: i % 2 ? "timed" : "manual",
      status,
      reason: status === "skipped" ? ctx.get<ScheduleRunReason>("reason") : null,
      error: status === "failed" ? ctx.text("detail") : null,
      sessionId: status === "started" ? ids.chat : null,
    }
  })
  const requests = Array.from({ length: ctx.number("count") }, (_, i): WebhookRequestInfo => {
    const outcome = ctx.is("outcome", "mixed")
      ? outcomes[i % outcomes.length]!
      : ctx.get<WebhookRequestOutcome>("outcome")
    return {
      id: fakeId("whr", i),
      webhookId,
      receivedAt: stamp(i),
      outcome,
      broken: false,
      reason: outcome === "failed" || outcome === "rejected" ? ctx.text("detail") : null,
      verified: true,
      eventId: `review-${i}`,
      threadKey: null,
      sessionId: outcome === "started" || outcome === "continued" ? ids.chat : null,
      method: "POST",
      bodyBytes: 230,
    }
  })
  const page = <T,>(items: T[]) =>
    ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? fail(500)
        : {
            items: ctx.is("data", "empty") ? [] : items,
            page: 1,
            pageSize: 50,
            total: ctx.is("data", "empty") ? 0 : items.length,
          }
  return {
    "GET /schedule-runs": page(runs),
    "GET /webhook-requests": page(requests),
    "POST /sessions/:id/chat": { status: "stopped" },
  }
}
const detail = control.text("Run details", "The release service did not respond.")
function History({ ctx }: { ctx: Ctx }) {
  const automation = useSource(ctx)
  const [session, set] = useState<string>()
  return (
    <>
      <RunHistory automation={automation} onOpenRun={set} />
      <RunSheet session={session} onClose={() => set(undefined)} />
    </>
  )
}
export const history = story({
  ...common,
  title: "Automation run history",
  controls: {
    kind,
    data: control.data(["loaded", "loading", "empty", "failed"]),
    count: control.quantity("Runs", 4, [0, 1, 4, 10, 50]),
    status: control.select("Schedule status", ["mixed", ...states], "mixed", { when: { kind: ["schedule"] } }),
    reason: control.select(
      "Skip reason",
      ["previous_run_busy", "paused", "archived", "owner_left", "agent_removed", "chat_archived"],
      "previous_run_busy",
      { when: { kind: ["schedule"], status: ["mixed", "skipped"] } },
    ),
    outcome: control.select("Webhook outcome", ["mixed", ...outcomes], "mixed", { when: { kind: ["webhook"] } }),
    detail,
  },
  api: historyApi,
  render: (ctx) => <History ctx={ctx} />,
})
function RowPreview({ ctx }: { ctx: Ctx }) {
  const a = useSource(ctx)
  const [session, set] = useState<string>()
  const hook = ctx.is("kind", "webhook")
  const current = ctx.get<WebhookRequestOutcome>("outcome")
  const schedule = ctx.get<ScheduleRunStatus>("status")
  const status = hook
    ? Webhooks.outcomes[current].label
    : ({ pending: "Waiting", started: "Started", skipped: "Skipped", failed: "Failed" } as const)[schedule]
  return (
    <>
      <Table>
        <TableBody>
          <RunRow
            now={Date.now()}
            run={{
              id: fakeId("whr", 0),
              trigger: hook ? "Webhook" : "Test run",
              at: stamp(1),
              status,
              tone: hook ? Automations.outcomeTone(current) : Automations.runTone(schedule),
              detail: ctx.text("detail"),
              sessionId: (hook ? ["started", "continued"].includes(current) : schedule === "started") ? ids.chat : null,
              requestId: hook ? fakeId("whr", 0) : undefined,
            }}
            webhook={a.webhook}
            onOpen={set}
          />
        </TableBody>
      </Table>
      <RunSheet session={session} onClose={() => set(undefined)} />
    </>
  )
}
export const run = story({
  ...common,
  title: "Automation run row",
  controls: {
    kind,
    status: control.select("Schedule status", states, "started", { when: { kind: ["schedule"] } }),
    outcome: control.select("Webhook outcome", outcomes, "rejected", { when: { kind: ["webhook"] } }),
    detail: control.text("Run details", ""),
  },
  api: () => ({ "POST /sessions/:id/chat": { status: "stopped" } }),
  render: (ctx) => <RowPreview ctx={ctx} />,
})
function Options({ ctx }: { ctx: Ctx }) {
  const automation = useSource(ctx)
  const [draft, set] = useState(() => Automations.draftOf(automation, space, "UTC"))
  return (
    <Advanced
      draft={draft}
      automation={ctx.on("saved") ? automation : undefined}
      onChange={(patch) => set((prev) => ({ ...prev, ...patch }))}
    />
  )
}
export const advanced = story({
  ...common,
  title: "Advanced automation settings",
  controls: {
    kind,
    saved: control.boolean("Previously saved", true),
    cadence: control.select("Schedule", ["recurring", "ends", "once"], "recurring", { when: { kind: ["schedule"] } }),
    sameChat: control.boolean("Continue in one chat", false, { when: { kind: ["schedule"] } }),
    owner: control.select("Fallback", ["debug", "me", "member", "former-member"], "debug", {
      when: { kind: ["webhook"] },
    }),
    expanded: control.boolean("Expanded", true),
  },
  render: (ctx) => <Options ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.on("expanded")) await play.click("text=Advanced")
  },
})
function Fallback({ ctx }: { ctx: Ctx }) {
  const [value, set] = useState<string | null>(fallbackValue(ctx))
  return <FallbackSelect value={value} onChange={set} />
}
export const fallback = story({
  ...common,
  title: "Webhook fallback member picker",
  width: "hug",
  controls: { owner, open: control.boolean("Open menu") },
  render: (ctx) => <Fallback ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.on("open")) await play.click('[aria-label="If the owner leaves the space"]')
  },
})
