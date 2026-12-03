import { useState } from "react"
import type { AppProfileInfo } from "@ren/client"
import { ProfileDialog } from "../../../../src/components/profile-dialog.js"
import { SpaceAppsTab } from "../../../../src/features/spaces/space-apps.js"
import { fail, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { paged } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { accountsFor, appInfo, customApps, detailHandlers, ids, ownApps, type Status } from "./shared.js"
const section = "Apps",
  app = ids.github,
  space = ids.engineering,
  at = `/spaces/${space}/apps`,
  profileId = "apf_01M8BCWDJFSD33Q1ZS0SVRCBVS",
  source = ["packages/app/src/components/profile-dialog.tsx"]
const name = control.text("Account name", "Release engineering"),
  status = control.select("Connection", ["connected", "missing", "expired", "recorded"]),
  count = control.quantity("Accounts", 3, [0, 1, 3, 9])
function api(ctx: Ctx) {
  let stored: Promise<AppProfileInfo[]> | undefined
  const rows = () =>
    (stored ??= (async () => {
      const info = await appInfo(app)
      if (!info) throw new Error("Missing GitHub fixture")
      return accountsFor(info, {
        count: ctx.values.count === undefined ? 1 : ctx.number("count"),
        status: ctx.get<Status>("status") || "connected",
        name: ctx.text("name") || "Release engineering",
      })
    })())
  const write = async (r: MockRequest) => {
    if (ctx.is("state", "saving")) return pending
    if (ctx.is("state", "save-failed")) return fail("ForbiddenError", "This account is read-only.")
    const all = await rows()
    const item = all.find((p) => p.id === r.params.id) ?? all[0]
    if (!item) return fail("NotFoundError")
    if (r.body && typeof r.body === "object" && "name" in r.body) item.name = String(r.body.name)
    return item
  }
  return {
    ...detailHandlers(),
    [`GET /spaces/${space}/profiles`]: ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "forbidden")
        ? fail("ForbiddenError")
        : async () => ({
            profiles: ctx.is("data", "empty")
              ? []
              : (await rows()).filter((p) => p.allSpaces || p.spaces.some((s) => s.id === space)),
          }),
    "GET /app-profiles": async (r: MockRequest) => {
      const items = await rows()
      const filtered = items.filter((p) => !r.query.has("appId") || r.query.get("appId") === p.appId)
      return paged(r, { items: filtered, total: filtered.length, page: 1, pageSize: 100 }, filtered)
    },
    "GET /app-profiles/:id": ctx.is("data", "account-loading")
      ? pending
      : ctx.is("data", "account-failed")
        ? fail("NotFoundError")
        : async (r: MockRequest) => (await rows()).find((p) => p.id === r.params.id) ?? fail("NotFoundError"),
    "PATCH /app-profiles/:id": write,
    "POST /app-profiles/:id/access": write,
    [`GET /apps?spaceId=${space}`]: ownApps(async () =>
      (await customApps(ctx.is("data", "empty") ? 0 : ctx.number("custom"))).map((item) => ({
        ...item,
        ownerSpaceId: space,
      })),
    ),
    ...(ctx.is("data", "app-loading") ? { [`GET /apps/${app}`]: pending, [`GET /app-registry/${app}`]: pending } : {}),
  }
}
const dialog = { section, at, source, overlay: true, width: 980, height: 720, api }
const from = { spaceId: space, name: "Engineering", members: 6, private: false }
type Step = "spaces" | "resolve" | "new" | "existing" | "edit" | "connect"
function Profile({ ctx, step }: { ctx: Ctx; step: Step }) {
  const [open, set] = useState(true)
  return open ? (
    <ProfileDialog
      appId={app}
      from={
        step === "spaces"
          ? undefined
          : {
              ...from,
              ...(ctx.on("private")
                ? { spaceId: ids.personal, name: "Personal space", private: true, members: 1 }
                : {}),
            }
      }
      existing={step === "existing"}
      newAccount={step === "new"}
      edit={step === "edit"}
      profileId={step === "connect" || step === "edit" ? profileId : undefined}
      onClose={() => set(false)}
    />
  ) : null
}
const common = { name, status, private: control.boolean("Personal space") }
function stepStory(step: Step, title: string) {
  return story({
    ...dialog,
    title,
    controls: { ...common, count, data: control.data(["loaded", "app-loading"]) },
    render: (ctx) => <Profile step={step} ctx={ctx} />,
  })
}
export default stepStory("spaces", "Choose a space for an app")
export const resolution = stepStory("resolve", "Add app account to space")
export const create = stepStory("new", "New app account dialog")
export const existing = stepStory("existing", "Use existing app account dialog")
export const connect = story({
  ...dialog,
  title: "Connect app account dialog",
  controls: { ...common, data: control.data(["loaded", "account-loading", "account-failed"]) },
  render: (ctx) => <Profile ctx={ctx} step="connect" />,
})
export const edit = story({
  ...dialog,
  title: "Edit app account dialog",
  controls: {
    ...common,
    data: control.data(["loaded", "account-loading", "account-failed"]),
    state: control.state(
      ["view", "dirty", "saving", "save-failed", "saved", "connection", "delete-confirmation"],
      "view",
      { when: { data: ["loaded"] } },
    ),
  },
  render: (ctx) => <Profile ctx={ctx} step="edit" />,
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded") || ctx.is("state", "view")) return
    if (ctx.is("state", "connection")) {
      await play.click("[data-dialog=profile] button.group\\/row")
      return
    }
    if (ctx.is("state", "delete-confirmation")) {
      await play.click('[data-footer="start"] button')
      return
    }
    await play.type("Release reviewer", "#profile-name")
    if (!ctx.is("state", "dirty")) await play.click("[data-dialog=profile] button[type=submit]")
  },
})
const spaceControls = {
  show: control.select("Collection", ["installed", "custom"]),
  data: control.data(["loaded", "empty", "loading", "forbidden"]),
  status,
  count,
  custom: control.quantity("Custom apps", 2, [0, 1, 2, 15]),
  name,
}
const address = (ctx: Ctx) =>
  at + (ctx.is("show", "custom") ? "?show=custom" : ctx.is("state", "sheet", "account-menu") ? `?app=${app}` : "")
export const spaceApps = story({
  title: "Space app collection",
  section: "Spaces",
  source: ["packages/app/src/features/spaces/space-apps.tsx"],
  at: address,
  width: 980,
  height: 650,
  controls: spaceControls,
  api,
  render: () => <SpaceAppsTab />,
})
export const spaceAppsPage = story({
  title: "Space apps page",
  section: "Spaces",
  source: ["packages/app/src/routes/_authed/_shell/spaces/$spaceId/apps.tsx"],
  route: address,
  controls: { ...spaceControls, state: control.state(["view", "search", "add", "sheet", "account-menu"]) },
  api,
  play: async (ctx, play) => {
    if (ctx.is("data", "forbidden")) return
    if (ctx.is("state", "search")) await play.type("zz-no-app", 'input[aria-label="Search apps"]')
    if (ctx.is("state", "add")) await play.click("text=Add app")
    if (ctx.is("state", "account-menu") && ctx.is("show", "installed")) await play.click("text=Add account")
  },
})
