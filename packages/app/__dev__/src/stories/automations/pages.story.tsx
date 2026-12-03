import type { ScheduleInfo, WebhookInfo, WebhookRequestInfo, WebhookRequestOutcome } from "@ren/client"
import { useState } from "react"
import { Page } from "../../../../src/components/page.js"
import { AutomationsList, NewAutomationButton } from "../../../../src/features/automations/automations-list.js"
import { AutomationEditor } from "../../../../src/features/automations/automation-editor.js"
import { WebhookRequests } from "../../../../src/features/webhooks/webhook-requests.js"
import { WebhookFormProvider } from "../../../../src/features/webhooks/webhook-form.js"
import { useRecorded } from "../../kit/data.js"
import { fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { paged } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const section = "Automations"
const space = "spc_01M8BC4VV9MZM69ZWNH3W3VKWC"
const spaceRoot = `/spaces/${space}/automations`
const scheduleId = "sch_01M8BCGFWD2R41CKNM08Z4ZFEW"
const webhookId = "whk_01M8BCGXBEN4H78FNWFEYN3N45"
const sch = `GET /schedules/${scheduleId}`
const wh = `GET /webhooks/${webhookId}`
const root = "packages/app/src/features/automations/"
const routes = "packages/app/src/routes/_authed/_shell/"
const scope = control.select("Scope", ["organization", "space"])
const tab = control.select("Trigger kind", ["schedules", "webhooks"])
const failures = (ctx: Ctx) =>
  ctx.is("data", "loading")
    ? pending
    : ctx.is("data", "offline")
      ? offline
      : ctx.is("data", "failed")
        ? fail(500)
        : undefined
function listInput(ctx: Ctx) {
  const items = <T extends ScheduleInfo | WebhookInfo>(sample: T): T[] =>
    Array.from({ length: ctx.is("data", "empty") ? 0 : ctx.number("count") }, (_, i) => ({
      ...sample,
      id: i ? sample.id.slice(0, -3) + String(i).padStart(3, "0") : sample.id,
      name: ctx.text("name") + (i ? ` ${i + 1}` : ""),
      slug: i ? `release-${i}` : "weekly-release",
    }))
  let schedules: Promise<ScheduleInfo[]> | undefined, webhooks: Promise<WebhookInfo[]> | undefined
  const scheduleRows = () =>
    (schedules ??= recorded<ScheduleInfo>(sch).then((sample) =>
      items<ScheduleInfo>({
        ...sample,
        status: ctx.is("status", "active") ? "active" : "paused",
        pausedReason: ctx.is("status", "active") ? null : ctx.is("status", "attention") ? "owner_left" : "user",
      }),
    ))
  const webhookRows = () =>
    (webhooks ??= recorded<WebhookInfo>(wh).then((sample) =>
      items<WebhookInfo>({
        ...sample,
        preset: null,
        mode: ctx.is("status", "active") ? "live" : "listening",
        modeReason: ctx.is("status", "attention") ? "owner_left" : null,
      }),
    ))
  function handlers<T extends ScheduleInfo | WebhookInfo>(collection: string, rows: () => Promise<T[]>) {
    return {
      ["GET /" + collection]:
        failures(ctx) ??
        (async (req: MockRequest) => {
          const items = await rows()
          return paged(req, { items, page: 1, pageSize: 25, total: items.length }, items)
        }),
      ["PATCH /" + collection + "/:id"]: async (req: MockRequest) => {
        if (ctx.is("state", "saving")) return pending
        if (ctx.is("state", "save-failed")) return fail("ConflictError", "Another member changed this automation.")
        const item = (await rows()).find((v) => v.id === req.params.id)
        if (!item) return fail("NotFoundError")
        if (req.body && typeof req.body === "object") Object.assign(item, req.body)
        return item
      },
      ["DELETE /" + collection + "/:id"]: async (req: MockRequest) => {
        if (ctx.is("state", "deleting")) return pending
        if (ctx.is("state", "delete-failed")) return fail("ForbiddenError", "This automation cannot be deleted.")
        const items = await rows()
        const i = items.findIndex((v) => v.id === req.params.id)
        return i < 0 ? fail("NotFoundError") : items.splice(i, 1)[0]
      },
    }
  }
  const switchStatus = (active: boolean) => async (req: MockRequest) => {
    const s = (await scheduleRows()).find((v) => v.id === req.params.id)
    if (!s) return fail("NotFoundError")
    s.status = active ? "active" : "paused"
    s.pausedReason = active ? null : "user"
    return s
  }
  return {
    ...handlers("schedules", scheduleRows),
    ...handlers("webhooks", webhookRows),
    "POST /schedules/:id/resume": switchStatus(true),
    "POST /schedules/:id/pause": switchStatus(false),
  }
}
const listControls = {
  tab,
  scope,
  data: control.data(["loaded", "empty", "loading", "failed", "offline"]),
  status: control.select("Status", ["active", "off", "attention"]),
  name: control.text("Automation name", "Weekly release digest"),
  count: control.quantity("Automations", 3, [1, 3, 30]),
  state: control.state(["view", "row-menu", "delete-confirmation"]),
}
const listState = async (ctx: Ctx, play: import("../../kit/play.js").Play) => {
  if (ctx.is("data", "loaded") && !ctx.is("state", "view") && ctx.number("count") > 0) {
    await play.click(`text=${ctx.text("name")} actions`)
    if (ctx.is("state", "delete-confirmation")) await play.click("text=Delete")
  }
}
export const listPage = story({
  title: "Automations page",
  section,
  source: [
    root + "automations-page.tsx",
    routes + "automations/index.tsx",
    routes + "spaces/$spaceId/automations/index.tsx",
  ],
  controls: listControls,
  route: (ctx) =>
    (ctx.is("scope", "space") ? spaceRoot : "/automations") + (ctx.is("tab", "webhooks") ? "?kind=webhooks" : ""),
  api: listInput,
  play: listState,
})
function List({ ctx }: { ctx: Ctx }) {
  const [kind, set] = useState(ctx.get<"schedules" | "webhooks">("tab"))
  const id = ctx.is("scope", "space") ? space : undefined
  return (
    <Page title="Automations" width="full">
      <AutomationsList spaceId={id} kind={kind} onKind={set} actions={<NewAutomationButton spaceId={id} />} />
    </Page>
  )
}
export const list = story({
  title: "Automation list",
  section,
  width: 960,
  height: 600,
  source: [root + "automations-list.tsx"],
  controls: listControls,
  api: listInput,
  render: (ctx) => <List ctx={ctx} />,
  play: listState,
})
const editorControls = {
  ...listControls,
  count: control.quantity("Matching automations", 1, [1]),
  record: control.select("Record", ["saved", "new"]),
  tabView: control.select("View", ["settings", "runs"]),
  state: control.state(
    ["view", "edited-name", "edited-instructions", "invalid-instructions", "saving", "save-failed", "saved"],
    "view",
    { when: { record: ["saved"], tabView: ["settings"], data: ["loaded"] } },
  ),
}
const addr = (ctx: Ctx) =>
  ctx.is("record", "new")
    ? ctx.is("scope", "space")
      ? spaceRoot + "/new"
      : `/automations/new?space=${space}`
    : (ctx.is("scope", "space") ? spaceRoot : `/automations/${space}`) +
      "/weekly-release" +
      (ctx.is("tabView", "runs") ? "?tab=runs" : "")
const editorApi = (ctx: Ctx) => ({
  ...listInput(ctx),
  ...(ctx.is("tab", "webhooks") ? { "GET /schedules": { items: [], page: 1, pageSize: 100, total: 0 } } : {}),
  "GET /schedule-runs": { items: [], page: 1, pageSize: 50, total: 0 },
})
const editState = async (ctx: Ctx, play: import("../../kit/play.js").Play) => {
  if ((!ctx.is("data", "loaded") && !ctx.is("record", "new")) || ctx.is("tabView", "runs")) return
  if (ctx.is("state", "edited-name")) await play.type("Release signoff", 'input[aria-label="Name"]')
  if (ctx.is("state", "edited-instructions"))
    await play.type("Summarize open release risks before Friday.", 'textarea[aria-label="Agent instructions"]')
  if (!ctx.is("record", "saved")) return
  if (ctx.is("state", "invalid-instructions")) {
    await play.type("", 'textarea[aria-label="Agent instructions"]')
    await play.click("text=Save")
  }
  if (ctx.is("state", "saving", "saved", "save-failed")) {
    await play.type("Release signoff", 'input[aria-label="Name"]')
    await play.click("text=Save")
  }
}
export const editorPage = story({
  title: "Automation editor page",
  section,
  source: [
    root + "automations-page.tsx",
    routes + "automations/new.tsx",
    routes + "automations/$spaceId/$slug.tsx",
    routes + "spaces/$spaceId/automations/$slug.tsx",
  ],
  controls: editorControls,
  route: addr,
  api: editorApi,
  play: editState,
})
const confirmEditor = (ctx: Ctx) => `${ctx.is("scope", "space") ? spaceRoot : `/automations/${space}`}/weekly-release`
const dialogControls = { tab, scope, name: listControls.name }
const dialogApi = (ctx: Ctx) => editorApi({ ...ctx, number: (key) => (key === "count" ? 1 : ctx.number(key)) })
export const discardDialog = story({
  title: "Discard automation edits dialog",
  section,
  source: [root + "automation-editor.tsx"],
  route: confirmEditor,
  api: dialogApi,
  controls: { ...dialogControls, state: control.state(["confirm", "keep-editing", "discard"]) },
  play: async (ctx, play) => {
    await play.type("Release signoff", 'input[aria-label="Name"]')
    await play.click("text=Automations")
    await play.find('[data-dialog="confirm"]')
    if (!ctx.is("state", "confirm")) await play.click(ctx.is("state", "discard") ? "text=Discard" : "text=Keep editing")
  },
})
export const deleteDialog = story({
  title: "Delete automation dialog",
  section,
  source: [root + "automation-editor.tsx"],
  route: confirmEditor,
  api: dialogApi,
  controls: { ...dialogControls, state: control.state(["confirm", "deleting", "delete-failed", "deleted"]) },
  play: async (ctx, play) => {
    await play.click(`text=${ctx.text("name")} actions`)
    await play.click("text=Delete")
    if (!ctx.is("state", "confirm")) await play.click('[data-dialog="confirm"] button[data-variant="destructive"]')
  },
})
export const editor = story({
  title: "Automation editor",
  section,
  width: 1100,
  height: 720,
  source: [root + "automation-editor.tsx"],
  controls: editorControls,
  api: editorApi,
  at: addr,
  render: (ctx) => (
    <AutomationEditor
      spaceId={space}
      defaultSpace={space}
      slug={ctx.is("record", "new") ? "new" : "weekly-release"}
      scoped={ctx.is("scope", "space")}
      tab={ctx.get<"settings" | "runs">("tabView")}
      onTab={() => undefined}
      onOpenRun={() => undefined}
    />
  ),
  play: editState,
})
const requestId = "whr_01M8BCZZZZZZZZZZZZZZZZZZZZ"
const webhookUrl = spaceRoot + "/webhooks/" + webhookId
const requestControls = {
  state: control.state(["rows", "detail", "outcome-menu", "json-menu"]),
  data: control.data(["loaded", "empty", "loading", "failed"]),
  outcome: control.select("Outcome", [
    "started",
    "queued",
    "continued",
    "failed",
    "recorded",
    "throttled",
    "answered",
    "rejected",
    "ignored",
    "duplicate",
  ]),
  count: control.quantity("Requests", 4, [1, 3, 12]),
  broken: control.boolean("Broken parser"),
  body: control.select("Body", ["json", "raw", "not-kept"]),
  mode: control.select("Webhook mode", ["listening", "live"]),
  reason: control.text("Outcome reason", "A release was tagged."),
}
const requestPath = (ctx: Ctx) =>
  webhookUrl + "?tab=requests" + (ctx.is("state", "detail", "json-menu") ? "&request=" + requestId : "")
const requestApi = (ctx: Ctx) => {
  const first: WebhookRequestInfo = {
    id: requestId,
    webhookId,
    receivedAt: "2026-11-27T12:00:00Z",
    outcome: ctx.get<WebhookRequestOutcome>("outcome"),
    broken: ctx.on("broken"),
    reason: ctx.text("reason"),
    verified: !ctx.is("outcome", "rejected"),
    eventId: "evt-release-17",
    threadKey: "release-17",
    sessionId: null,
    method: "POST",
    bodyBytes: 72,
  }
  return {
    "GET /webhooks/:id": async () => ({ ...(await recorded<WebhookInfo>(wh)), preset: null, mode: ctx.get("mode") }),
    "GET /webhook-requests":
      failures(ctx) ??
      ((r: MockRequest) => {
        const items = Array.from({ length: ctx.is("data", "empty") ? 0 : ctx.number("count") }, (_, i) => ({
          ...first,
          id: i ? first.id.slice(0, -3) + String(i).padStart(3, "0") : first.id,
        })).filter((v) => !r.query.has("outcome") || v.outcome === r.query.get("outcome"))
        return paged(r, { items, page: 1, pageSize: 50, total: items.length }, items)
      }),
    "GET /webhook-requests/:id": {
      ...first,
      headers: { "content-type": "application/json" },
      query: {},
      body: ctx.is("body", "not-kept")
        ? null
        : ctx.is("body", "raw")
          ? "release: approved"
          : JSON.stringify({ release: { name: "Autumn release", approved: true } }),
    },
  }
}
function Requests({ ctx }: { ctx: Ctx }) {
  const hook = { ...useRecorded<WebhookInfo>(wh), preset: null, mode: ctx.get<WebhookInfo["mode"]>("mode") }
  return (
    <WebhookFormProvider webhook={hook}>
      <WebhookRequests webhook={hook} />
    </WebhookFormProvider>
  )
}
const requestPlay = async (ctx: Ctx, play: import("../../kit/play.js").Play) => {
  if (ctx.is("state", "outcome-menu")) await play.click('[aria-label="Outcome"]')
  if (ctx.is("state", "json-menu") && ctx.is("data", "loaded") && ctx.is("body", "json") && ctx.number("count") > 0)
    await play.click("text=Autumn release")
}
export const requests = story({
  title: "Webhook requests and payload inspector",
  section,
  width: 1060,
  height: 720,
  source: [
    "packages/app/src/features/webhooks/webhook-requests.tsx",
    "packages/app/src/features/webhooks/webhook-form.tsx",
  ],
  at: requestPath,
  controls: requestControls,
  api: requestApi,
  render: (ctx) => <Requests ctx={ctx} />,
  play: requestPlay,
})
export const webhookPage = story({
  title: "Webhook settings page",
  section,
  source: [
    "packages/app/src/features/webhooks/webhook-page.tsx",
    routes + "spaces/$spaceId/automations/webhooks/$webhookId/index.tsx",
  ],
  controls: { ...requestControls, tabView: control.select("View", ["setup", "requests"]) },
  route: (ctx) => (ctx.is("tabView", "setup") ? webhookUrl : requestPath(ctx)),
  api: requestApi,
  play: async (ctx, play) => {
    if (ctx.is("tabView", "requests")) await requestPlay(ctx, play)
  },
})
