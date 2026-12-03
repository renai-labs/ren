import type { AppProfileInfo } from "@ren/client"
import { useState } from "react"
import { ProfileDialog } from "../../../../src/components/profile-dialog.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { fail, pending, recorded } from "../../kit/mock/fetch.js"
import { detailHandlers, ids, keys } from "./shared.js"

type Mode = "oauth" | "key" | "multiple"
const fixtures = {
  oauth: { app: ids.figma, profile: "apf_01M8BCWT9SFP6VPXQTG04CJQXS" },
  key: { app: ids.intercom, profile: "apf_01M8BCWTHNARBAPS996VKNC084" },
}
const target = (mode: Mode) => fixtures[mode === "key" ? "key" : "oauth"]
function Account({ mode }: { mode: Mode }) {
  const [open, setOpen] = useState(true)
  const { app, profile } = target(mode)
  return open ? <ProfileDialog appId={app} profileId={profile} onClose={() => setOpen(false)} /> : null
}
function api(ctx: Ctx, mode: Mode) {
  const selected = target(mode)
  let keySaved = false
  const profile = async () => {
    const all = (await recorded<{ items: AppProfileInfo[] }>(keys.profiles)).items
    const info = all.find((p) => p.id === selected.profile)!
    const items =
      mode === "multiple" ? [...info.items, ...all.find((p) => p.id === fixtures.key.profile)!.items] : info.items
    return {
      ...info,
      items: items.map((item, i) => ({
        ...item,
        status:
          ctx.is("status", "connected") ||
          (mode === "multiple" && ctx.is("status", "partial") && i === 0) ||
          (keySaved && item.kind === "fields")
            ? ("ok" as const)
            : ctx.is("status", "expired")
              ? ("reconnect" as const)
              : ("missing" as const),
      })),
      oauthApps: ctx.on("gate") ? [{ name: "Review integration", isConfigured: false }] : [],
    }
  }
  return {
    ...detailHandlers(),
    [`GET /app-profiles/${selected.profile}`]: profile,
    "POST /credentials/connect": ctx.is("state", "submitting")
      ? pending
      : ctx.is("state", "failed")
        ? fail("ConflictError", "Cannot start sign-in.")
        : { redirectUrl: "https://signin.example.invalid/workbench", expiresAt: "2027-01-01T00:00:00Z" },
    "POST /credentials": async () => {
      if (ctx.is("state", "submitting")) return pending
      if (ctx.is("state", "failed")) return fail("InvalidRequestError", "The subscription rejected this value.")
      keySaved = true
      const page = await recorded<{ items: unknown[] }>("GET /credentials?owner=space&page=1&pageSize=100")
      return page.items[0]
    },
  }
}
function connection(mode: Mode, title: string) {
  const options =
    mode === "oauth"
      ? ["view", "submitting", "failed", "waiting"]
      : mode === "key"
        ? ["view", "typed", "submitting", "failed", "saved"]
        : ["view"]
  return story({
    title,
    section: "Apps",
    at: "/settings/credentials",
    source: ["packages/app/src/components/profile-dialog.tsx"],
    overlay: true,
    width: 900,
    height: 650,
    controls: {
      status: control.select(
        "Account status",
        mode === "multiple" ? ["missing", "partial", "connected"] : ["missing", "expired", "connected"],
      ),
      ...(mode === "key" ? {} : { gate: control.boolean("OAuth setup required") }),
      state: control.state(options, "view", { when: { status: ["missing", "expired"] } }),
    },
    api: (ctx) => api(ctx, mode),
    render: () => <Account mode={mode} />,
    play: async (ctx, play) => {
      if (ctx.is("state", "view") || ctx.is("status", "connected") || mode === "multiple") return
      if (mode === "key") await play.type("workbench-placeholder", "#profile-key")
      if (!ctx.is("state", "typed")) await play.click("[data-dialog=profile] button[type=submit]")
    },
  })
}
export default connection("oauth", "App account sign-in")
export const key = connection("key", "App account key form")
export const multiple = connection("multiple", "App account connection checklist")
