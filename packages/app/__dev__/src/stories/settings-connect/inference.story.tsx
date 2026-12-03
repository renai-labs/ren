import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { toast } from "@ren/ui/sonner"
import { RouterContext } from "../../../../src/lib/router-context.js"
import { ConfirmDialog } from "../../../../src/components/confirm-dialog.js"
import {
  NoSubscriptions,
  SubscriptionCard,
  SubscriptionList,
} from "../../../../src/features/providers/providers-page.js"
import type { Play } from "../../kit/play.js"
import type { RenInferenceConnection, RenInferenceKey, RenInferenceKeyStatus, RenInferenceKeyUsage } from "@ren/client"
import { CreateKeyDialog } from "../../../../src/features/inference-keys/create-key-dialog.js"
import { KeyUsage } from "../../../../src/features/inference-keys/key-usage.js"
import { ChatGptGuide } from "../../../../src/features/providers/chatgpt-guide.js"
import { account } from "../../kit/account.js"
import { fail, json, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"

const base = "packages/app/src/features/"
const routes = "packages/app/src/routes/_authed/_shell/settings/providers/"
const section = "Settings"
const at = "/settings/providers/keys"
const period = control.select("Usage period", ["7d", "30d", "90d", "all"], "30d")
const access = control.account(["admin", "member"])
const stamp = "2026-11-25T11:00:00.000Z"
const keyOf = (ctx: Ctx, i = 0): RenInferenceKey => ({
  id: `preview-key-${i}`,
  name: (ctx.text("name") || "Work laptop") + (i ? ` ${i + 1}` : ""),
  prefix: "demo-0000",
  status: ctx.get<RenInferenceKeyStatus>("status") || "active",
  owner: { memberId: "member-example", name: "Maya Chen" },
  expiresAt: ctx.on("expiry") ? "2026-12-01T12:00:00.000Z" : null,
  lastUsedAt: ctx.on("used") ? stamp : null,
  createdAt: stamp,
  canRevoke: ctx.on("manage"),
})
const usageOf = (ctx: Ctx): RenInferenceKeyUsage => ({
  keyId: "preview-key-0",
  charged: 3120000,
  calls: 64,
  failed: 2,
  models: [
    {
      model: "review-model",
      payer: ctx.on("own") ? "customer" : "ren",
      calls: 64,
      failed: 2,
      inputTokens: 128000,
      outputTokens: 32000,
      reasoningTokens: 4000,
      cacheReadTokens: 15000,
      cacheWriteTokens: 0,
      cost: ctx.on("own") ? 0 : 3120000,
    },
  ],
})
const fakeKey = (ctx: Ctx) => ({
  ...keyOf(ctx),
  secret: "demo-value-not-a-working-key",
  baseUrl: "https://models.example.com/v1",
})
export const createKey = story({
  title: "Create inference key dialog",
  section,
  at,
  overlay: true,
  source: [base + "inference-keys/create-key-dialog.tsx"],
  controls: {
    state: control.state(["empty", "typed", "expiry-menu", "invalid-name", "saving", "failed", "copy-key"]),
    name: control.text("Key name", "Release automation"),
    expiry: control.select("Expiry", ["Never", "In 7 days", "In 30 days", "In 1 year"]),
  },
  api: (ctx) => ({
    "POST /ren-inference/keys": ctx.is("state", "saving")
      ? pending
      : ctx.is("state", "failed")
        ? fail("UnavailableError", "Could not issue a key.")
        : fakeKey(ctx),
  }),
  render: () => <CreateKeyDialog onClose={() => undefined} />,
  play: async (ctx, play) => {
    if (!ctx.is("state", "empty", "invalid-name")) await play.type(ctx.text("name"), "#key-name")
    if (!ctx.is("expiry", "Never") || ctx.is("state", "expiry-menu")) {
      await play.click('[aria-label="Expires"]')
      if (ctx.is("state", "expiry-menu")) return
      await play.click(`text=${ctx.get("expiry")}`)
    }
    if (ctx.is("state", "saving", "failed", "copy-key", "invalid-name")) await play.click('button[type="submit"]')
  },
})
export const keyUsage = story({
  title: "Key usage breakdown",
  section,
  width: 1000,
  source: [base + "inference-keys/key-usage.tsx"],
  controls: {
    data: control.data(["populated", "no-calls", "unrecognized-model"]),
    own: control.boolean("Paid by subscription"),
    period,
  },
  render: (ctx) => (
    <KeyUsage
      usage={ctx.is("data", "no-calls") ? undefined : usageOf(ctx)}
      period={ctx.get<"7d" | "30d" | "90d" | "all">("period")}
      modelNames={new Map(ctx.is("data", "unrecognized-model") ? [] : [["review-model", "Review model"]])}
    />
  ),
})
export const keys = story({
  title: "Inference keys page",
  section,
  source: [base + "inference-keys/inference-keys-page.tsx", routes + "keys.tsx"],
  route: (ctx) =>
    at +
    `?status=all&period=${ctx.get("period")}` +
    (ctx.is("state", "expanded") ? "&key=preview-key-0" : ctx.is("state", "no-match") ? "&q=zz-missing" : ""),
  controls: {
    data: control.data(["populated", "empty", "loading", "failed"]),
    state: control.state(["view", "expanded", "create", "menu", "revoke", "no-match", "period-menu"]),
    status: control.select("Key status", ["active", "expired", "revoke_pending", "revoked"]),
    access,
    period,
    name: control.text("Key name", "Work laptop"),
    count: control.quantity("Keys", 4, [1, 4, 24]),
    manage: control.boolean("Can revoke", true),
    used: control.boolean("Previously used", true),
    expiry: control.boolean("Expires"),
    own: control.boolean("Paid by subscription"),
  },
  api: (ctx) => ({
    ...(ctx.is("access", "member") ? account.member : {}),
    "GET /ren-inference/keys": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? fail(500)
        : {
            baseUrl: "https://models.example.com/v1",
            keys: Array.from({ length: ctx.is("data", "empty") ? 0 : ctx.number("count") }, (_, i) => keyOf(ctx, i)),
          },
    "GET /ren-inference/keys/usage": [usageOf(ctx)],
    "POST /ren-inference/keys": fakeKey(ctx),
    "DELETE /ren-inference/keys/:id": pending,
  }),
  play: async (ctx, play) => {
    if (ctx.is("data", "failed", "loading")) return
    if (ctx.is("state", "create")) await play.click("text=Create key")
    if (ctx.is("state", "period-menu")) await play.click('[aria-label="Usage period"]')
    if (
      !ctx.is("data", "empty") &&
      ctx.number("count") > 0 &&
      ctx.on("manage") &&
      ctx.is("status", "active", "revoke_pending") &&
      ctx.is("state", "menu", "revoke")
    ) {
      await play.click(`text=${keyOf(ctx).name} actions`)
      if (ctx.is("state", "revoke") && ctx.is("status", "active")) await play.click("text=Revoke")
    }
  },
})
export const guide = story({
  title: "ChatGPT subscription setup guide",
  section,
  width: 560,
  source: [base + "providers/chatgpt-guide.tsx"],
  render: () => <ChatGptGuide />,
})
const connection = (ctx: Ctx, i = 0): RenInferenceConnection => ({
  id: "subscription-" + i,
  label: (ctx.text("name") || "Engineering subscription") + (i ? " " + (i + 1) : ""),
  providerName: ctx.get("provider") || "Anthropic",
  iconUrl: "",
  status: ctx.is("data", "reconnect")
    ? { label: "Reconnect required", tone: "warn" }
    : ctx.is("data", "expired")
      ? { label: "Expired", tone: "error" }
      : { label: "Connected", tone: "ok" },
  ...(ctx.values.plan === false ? {} : { plan: "Team" }),
  canManage: ctx.values.manage !== false,
  canReconnect: ctx.is("data", "reconnect", "expired"),
  meters: ctx.on("meters")
    ? [{ key: "weekly", title: "Weekly limit", percent: 68, resetsAt: "2026-12-01T00:00:00.000Z" }]
    : [],
})
function subscriptionApi(ctx: Ctx) {
  let rows = Array.from(
    { length: ctx.is("data", "empty") ? 0 : ctx.values.count === undefined ? 1 : ctx.number("count") },
    (_, i) => connection(ctx, i),
  )
  return {
    ...(ctx.is("access", "member") ? account.member : {}),
    "GET /ren-inference/connections": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "unavailable")
        ? fail(500)
        : () => rows,
    "POST /ren-inference/connect": ctx.is("state", "connect-failed", "reconnect-failed")
      ? fail("UnavailableError", "Sign-in unavailable.")
      : { url: "https://subscriptions.example.invalid/sign-in" },
    "PATCH /ren-inference/connections/:id": (req: MockRequest) => {
      if (ctx.is("state", "renaming")) return pending
      if (ctx.is("state", "rename-failed")) return fail("ConflictError", "This label is taken.")
      const found = rows.find((c) => c.id === req.params.id)
      if (!found) return fail("NotFoundError")
      if (req.body && typeof req.body === "object" && "label" in req.body) found.label = String(req.body.label)
      return found
    },
    "DELETE /ren-inference/connections/:id": (req: MockRequest) => {
      if (ctx.is("state", "removing")) return pending
      if (ctx.is("state", "remove-failed")) return fail("UnavailableError")
      rows = rows.filter((c) => c.id !== req.params.id)
      return json(null, 204)
    },
  }
}
async function editSubscription(ctx: Ctx, play: Play) {
  const trigger = await play.find('[aria-label="Edit subscription name"]')
  trigger.click()
  if (!ctx.is("state", "rename")) {
    await play.type("Release subscription", 'input[aria-label="subscription name"]')
    await play.press("Enter")
  }
}
const providerSource = [base + "providers/providers-page.tsx"]
const providerAt = "/settings/providers"
const cardControls = {
  data: control.data(["connected", "reconnect", "expired"]),
  manage: control.boolean("Can manage", true),
  meters: control.boolean("Show usage", true),
  plan: control.boolean("Show plan", true),
  name: control.text("Subscription name", "Engineering subscription"),
}
function LocalConnections({ ctx, kind }: { ctx: Ctx; kind: "card" | "list" | "empty" }) {
  const { api, platform } = RouterContext.useRouterContext()
  const service = api["ren-inference"]
  const query = useQuery(service.connection.list.queryOptions())
  const rename = useMutation(service.connection.rename.mutationOptions())
  const connect = useMutation(service.connect.mutationOptions())
  const remove = useMutation(service.connection.remove.mutationOptions())
  const [removing, setRemoving] = useState<RenInferenceConnection>()
  const rows = query.data ?? [],
    first = rows[0]
  const product = ctx.get("product") || "Claude"
  const signIn = (item?: RenInferenceConnection) =>
    connect.mutate(
      { returnUrl: platform.appUrl + providerAt, ...(item && { connectionId: item.id }) },
      {
        onSuccess: (result) => {
          platform.openExternal(result.url)
          toast("Opened " + product + " sign-in in a new tab")
        },
        onError: () => toast.error("Couldn’t start the sign-in"),
      },
    )
  const save = (id: string, label: string) =>
    rename.mutateAsync(
      { id, label },
      { onSuccess: () => void query.refetch(), onError: () => toast.error("Couldn’t rename") },
    )
  const start = ctx.on("manage") ? () => signIn() : undefined
  return (
    <>
      {kind === "empty" ? (
        <NoSubscriptions product={product} unavailable={ctx.on("unavailable")} onConnect={start} />
      ) : kind === "list" ? (
        <SubscriptionList
          rows={rows}
          product={product}
          loading={query.isPending}
          unavailable={query.isError}
          onConnect={start}
          onReconnect={signIn}
          onRename={save}
          onRemove={setRemoving}
        />
      ) : first ? (
        <SubscriptionCard
          connection={first}
          index={0}
          onReconnect={() => signIn(first)}
          onRename={(label) => save(first.id, label)}
          onRemove={() => setRemoving(first)}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setRemoving(undefined)
          }}
          confirmation={{
            title: "Remove " + removing.label + "?",
            description: "New requests stop using it right away.",
            action: "Remove",
          }}
          onConfirm={() =>
            remove.mutateAsync(
              { id: removing.id },
              {
                onSuccess: () => {
                  toast.success(removing.label + " removed")
                  void query.refetch()
                },
                onError: () => toast.error("Couldn’t remove"),
              },
            )
          }
        />
      ) : null}
    </>
  )
}
export const card = story({
  title: "Provider subscription card",
  section,
  at: providerAt,
  width: 420,
  source: providerSource,
  controls: {
    ...cardControls,
    state: control.state(["view", "rename", "renamed"], "view", { when: { manage: [true] } }),
  },
  api: subscriptionApi,
  render: (ctx) => <LocalConnections ctx={ctx} kind="card" />,
  play: async (ctx, play) => {
    if (ctx.on("manage") && !ctx.is("state", "view")) await editSubscription(ctx, play)
  },
})
const product = control.select("Subscription", ["Claude", "ChatGPT"])
export const subscriptionList = story({
  title: "Provider subscription list",
  section,
  at: providerAt,
  width: 800,
  source: providerSource,
  controls: {
    ...cardControls,
    product,
    count: control.quantity("Connections", 2, [0, 1, 2, 8]),
    data: control.data(["connected", "reconnect", "expired", "loading"]),
  },
  api: subscriptionApi,
  render: (ctx) => <LocalConnections ctx={ctx} kind="list" />,
})
export const emptySubscriptions = story({
  title: "Provider subscription empty state",
  section,
  at: providerAt,
  width: 520,
  source: providerSource,
  controls: {
    product,
    manage: control.boolean("Can connect", true),
    unavailable: control.boolean("Server unavailable"),
  },
  api: subscriptionApi,
  render: (ctx) => <LocalConnections ctx={ctx} kind="empty" />,
})
export const removeSubscription = story({
  title: "Remove provider subscription dialog",
  section,
  source: providerSource,
  route: () => providerAt,
  controls: { state: control.state(["remove", "removing", "removed", "remove-failed"]), name: cardControls.name },
  api: subscriptionApi,
  play: async (ctx, play) => {
    await play.click(`text=Remove ${connection(ctx).label}`)
    if (!ctx.is("state", "remove")) await play.click('[role="dialog"] [data-variant="destructive"]')
  },
})
export const subscriptions = story({
  title: "Provider subscriptions",
  section,
  source: [base + "providers/providers-page.tsx", routes + "index.tsx"],
  route: () => "/settings/providers",
  controls: {
    provider: control.select("Provider", ["Anthropic", "OpenAI"]),
    data: control.data(["connected", "empty", "loading", "unavailable", "reconnect"]),
    state: control.state([
      "view",
      "rename",
      "renaming",
      "renamed",
      "rename-failed",
      "remove",
      "removing",
      "removed",
      "remove-failed",
      "connect-failed",
      "connect-opened",
      "reconnect-failed",
    ]),
    access,
    manage: control.boolean("Manage subscription", true),
    meters: control.boolean("Usage available", true),
    name: control.text("Connection label", "Engineering subscription"),
    count: control.quantity("Connections", 2, [1, 2, 6]),
  },
  api: subscriptionApi,
  play: async (ctx, play) => {
    if (ctx.is("provider", "OpenAI")) await play.click('[role="tab"]:last-child')
    if (
      ctx.is("state", "connect-failed", "connect-opened") &&
      ctx.is("access", "admin") &&
      !ctx.is("data", "unavailable")
    ) {
      await play.click(`text=Connect ${ctx.is("provider", "OpenAI") ? "ChatGPT" : "Claude"}`)
      return
    }
    if (!ctx.on("manage") || !ctx.number("count") || !ctx.is("data", "connected", "reconnect")) return
    if (ctx.is("state", "rename", "renaming", "renamed", "rename-failed")) await editSubscription(ctx, play)
    if (ctx.is("state", "reconnect-failed") && ctx.is("data", "reconnect")) await play.click("text=Reconnect")
    if (ctx.is("state", "remove", "removing", "removed", "remove-failed")) {
      await play.click(`text=Remove ${ctx.text("name")}`)
      if (!ctx.is("state", "remove")) await play.click('[role="dialog"] [data-variant="destructive"]')
    }
  },
})
