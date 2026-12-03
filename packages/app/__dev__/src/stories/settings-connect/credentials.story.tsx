import type { CredentialInfo, CredentialType } from "@ren/client"
import { CredentialsTable } from "../../../../src/components/credentials-table.js"
import { fail, pending, type MockRequest } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { paged } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const space = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"
const other = "spc_01M8BC4VS2E1BTKTDVAC5EYN72"
const userId = "usr_01M8A7MYNSJVW4BMJ39W6H0WHC"
const github = "app_01M8BC2C8JCC6XMGDGC41MSMGV"
const at = "/settings/credentials?tab=keys"
const spaceRoute = () => `/spaces/${space}/credentials`
const tableSource = ["packages/app/src/components/credentials-table.tsx"]
const settingsSource = [
  "packages/app/src/features/credentials/credentials-page.tsx",
  "packages/app/src/routes/_authed/_shell/settings/credentials.tsx",
]
const spaceSource = [
  "packages/app/src/features/spaces/space-credentials.tsx",
  "packages/app/src/routes/_authed/_shell/spaces/$spaceId/credentials.tsx",
]
const fields = {
  type: control.select("Credential type", ["key", "basic", "fields", "oauth", "client_credentials", "route"]),
  status: control.select("Status", ["ok", "reconnect"]),
  label: control.text("Env name", "RELEASE_BOT"),
  name: control.text("Display name", ""),
  hosts: control.select("Hosts", ["one", "several", "any"]),
}
const owner = control.select("Owner", ["org", "person", "space"])
const count = control.quantity("Secrets", 4, [0, 1, 4, 30])
const requiredData = control.data([
  "loaded",
  "loading",
  { value: "failed", label: "Request failed (route error)", throws: true },
])
function row(ctx: Ctx, i = 0): CredentialInfo {
  const type = ctx.get<CredentialType>("type") || "key"
  return {
    id: `crd_01M8ZZZZZZZZZZZZZZZZZZZ${String(i).padStart(3, "0")}`,
    organizationId: "org_01M8A7MYPCES7RAD7Z00PF2VBV",
    owner: ctx.is("owner", "person")
      ? { kind: "person", userId }
      : ctx.is("owner", "space")
        ? { kind: "space", spaceId: space }
        : { kind: "org" },
    type,
    label: (ctx.text("label") || "RELEASE_BOT") + (i ? `_${i + 1}` : ""),
    name: ctx.text("name") || null,
    keyPreview: type === "key" ? "0000" : null,
    fieldNames: type === "fields" ? ["username", "project"] : [],
    hosts: ctx.is("hosts", "any")
      ? ["*"]
      : ctx.is("hosts", "several")
        ? ["api.example.com", "assets.example.com", "builds.example.com"]
        : ["api.example.com"],
    inject: { op: "replace", in: ["header"] },
    delivery: "egress",
    account: type === "oauth" ? { userId, name: "Maya Chen" } : null,
    scopes: [],
    status: ctx.get<"ok" | "reconnect">("status") || "ok",
    profileId: null,
    provider: null,
    expiresAt: null,
    createdBy: userId,
    createdAt: "2026-11-23T09:00:00Z",
    updatedAt: "2026-11-27T12:00:00Z",
  }
}
function rows(ctx: Ctx) {
  return Array.from({ length: ctx.number("count") }, (_, i) => row(ctx, i))
}
function list(items: CredentialInfo[]) {
  return (req: MockRequest) => {
    const query = (req.query.get("search") ?? "").toLowerCase()
    return paged(
      req,
      { items, total: items.length, page: 1, pageSize: 25 },
      items.filter((item) => [item.name, item.label].some((value) => value?.toLowerCase().includes(query))),
    )
  }
}
const response = (ctx: Ctx, success: CredentialInfo) =>
  ctx.is("outcome", "saving")
    ? pending
    : ctx.is("outcome", "failed")
      ? fail("UnavailableError", "The secret could not be changed.")
      : success
function mutations(ctx: Ctx) {
  const reply = response(ctx, row(ctx))
  return {
    "POST /credentials": reply,
    "PATCH /credentials/:id": reply,
    "POST /credentials/:id/move": reply,
    "POST /credentials/:id/copy": reply,
    "POST /credentials/:id/rotate": reply,
    "POST /credentials/:id/remove": reply,
  }
}
const data = (ctx: Ctx, success: ReturnType<typeof list>) =>
  ctx.is("data", "loading") ? pending : ctx.is("data", "failed") ? fail(500) : success
const tableElement = (ctx: Ctx, entries: CredentialInfo[]) => (
  <CredentialsTable credentials={entries} empty="No secrets" stale={ctx.on("stale")} />
)
export const table = story({
  title: "Credentials table",
  section: "Settings",
  at,
  width: 940,
  source: tableSource,
  controls: {
    ...fields,
    owner,
    count,
    stale: control.boolean("Showing previous results"),
    state: control.state(["view", "row-menu", "detail"]),
  },
  api: mutations,
  render: (ctx) => tableElement(ctx, rows(ctx)),
  play: async (ctx, play) => {
    if (ctx.number("count") === 0) return
    if (ctx.is("state", "row-menu")) await play.click("button[aria-haspopup=menu]")
    if (ctx.is("state", "detail")) await play.click("tbody button[title]")
  },
})

type Verb = "Rotate" | "Move" | "Copy" | "Delete"
const outcome = control.state(["form", "saving", "failed", "done"], "form", { label: "Action outcome" })
function actionDialog(verb: Verb) {
  return story({
    title: `${verb} secret dialog`,
    section: "Settings",
    at,
    source: tableSource,
    overlay: true,
    controls: {
      ...fields,
      ...(verb === "Rotate" ? { type: control.select("Credential type", ["key"]) } : {}),
      ...(verb === "Copy" ? { type: control.select("Pasted credential type", ["key", "basic", "fields"]) } : {}),
      owner,
      outcome,
      ...(verb === "Copy" || verb === "Move"
        ? { ownerMenu: control.boolean("Open owner menu", false, { when: { outcome: ["form"] } }) }
        : {}),
    },
    api: mutations,
    render: (ctx) => tableElement(ctx, [row(ctx)]),
    play: async (ctx, play) => {
      await play.click("button[aria-haspopup=menu]")
      await play.click(`text=${verb}`)
      await play.find('[role="dialog"]')
      if (ctx.is("outcome", "form")) {
        if (ctx.on("ownerMenu")) await play.click('[aria-label="Who can use it"]')
        return
      }
      if (verb === "Rotate") await play.type("workbench-placeholder", "#rotate-key")
      await play.click('[role="dialog"] [data-slot="dialog-footer"] button:last-child')
    },
  })
}
export const rotateDialog = actionDialog("Rotate")
export const moveDialog = actionDialog("Move")
export const copyDialog = actionDialog("Copy")
export const deleteDialog = actionDialog("Delete")

export default story({
  title: "Credentials settings · Secrets",
  section: "Settings",
  source: settingsSource,
  controls: {
    ...fields,
    owner,
    count,
    data: requiredData,
    state: control.state(["view", "search-no-match", "add-secret"], "view", { when: { data: ["loaded"] } }),
  },
  route: () => at,
  api: (ctx) => ({ ...mutations(ctx), "GET /credentials": data(ctx, list(rows(ctx))) }),
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded")) return
    if (ctx.is("state", "add-secret")) await play.click("text=Add secret")
    if (ctx.is("state", "search-no-match")) await play.type("zz-no-match", 'input[aria-label="Search secrets"]')
  },
})
export const appsPage = story({
  title: "Credentials settings · Apps",
  section: "Settings",
  source: settingsSource,
  controls: {
    data: control.data(["loaded", "empty", "loading", "failed"]),
    state: control.state(["view", "search-no-match", "app-sheet"], "view", { when: { data: ["loaded"] } }),
  },
  route: (ctx) =>
    "/settings/credentials" + (ctx.is("data", "loaded") && ctx.is("state", "app-sheet") ? `?app=${github}` : ""),
  api: (ctx) =>
    ctx.is("data", "loaded")
      ? {}
      : {
          "GET /apps?connected=true": ctx.is("data", "failed")
            ? fail(500)
            : ctx.is("data", "loading")
              ? pending
              : { items: [], total: 0, page: 1, pageSize: 100 },
        },
  play: async (ctx, play) => {
    if (ctx.is("state", "search-no-match") && ctx.is("data", "loaded"))
      await play.type("zz-no-match", 'input[aria-label="Search apps"]')
  },
})

function spaceApi(ctx: Ctx, copyable: boolean) {
  const local = rows(ctx).map((item): CredentialInfo => ({ ...item, owner: { kind: "space", spaceId: space } }))
  const remote: CredentialInfo = {
    ...row(ctx, 99),
    label: "DOCS_BOT",
    name: null,
    type: "key",
    account: null,
    owner: { kind: "space", spaceId: other },
  }
  return {
    ...mutations(ctx),
    [`GET /credentials?owner=space&spaceId=${space}`]: data(ctx, list(local)),
    "GET /credentials?owner=space": list(copyable ? [remote] : []),
  }
}
async function openAdd(play: Play, menu: boolean) {
  await play.click(menu ? '[data-slot="page-actions"] button[aria-haspopup="menu"]' : "text=Add secret")
}
export const spaceCredentials = story({
  title: "Space secrets",
  section: "Spaces",
  source: spaceSource,
  controls: {
    ...fields,
    count,
    data: requiredData,
    copyable: control.boolean("Copy available from Growth", true),
    state: control.state(["view", "search-no-match", "add-secret"], "view", { when: { data: ["loaded"] } }),
    menu: control.boolean("Open add menu", false, { when: { copyable: [true], state: ["view"], data: ["loaded"] } }),
  },
  route: spaceRoute,
  api: (ctx) => spaceApi(ctx, ctx.on("copyable")),
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded")) return
    if (ctx.is("state", "search-no-match")) await play.type("zz-no-match", 'input[aria-label="Search secrets"]')
    else if (ctx.is("state", "add-secret") || (ctx.on("copyable") && ctx.on("menu"))) {
      await openAdd(play, ctx.on("copyable"))
      if (ctx.is("state", "add-secret") && ctx.on("copyable")) await play.click('[role="menuitem"]')
    }
  },
})
export const copyFromSpace = story({
  title: "Copy secret from another space",
  section: "Spaces",
  source: spaceSource,
  controls: { outcome: control.state(["form", "failed", "done"], "form", { label: "Copy outcome" }) },
  route: spaceRoute,
  api: (ctx) => spaceApi(ctx, true),
  play: async (ctx, play) => {
    await openAdd(play, true)
    await play.click("text=Copy from a space")
    if (!ctx.is("outcome", "form")) await play.click("text=Copy secret")
  },
})
