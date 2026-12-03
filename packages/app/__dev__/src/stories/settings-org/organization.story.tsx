import type { SettingsInfo } from "@ren/client"
import { account } from "../../kit/account.js"
import { fail, pending, recorded } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"
import memory from "../content/memory-files.story.js"

const section = "Settings",
  routes = "packages/app/src/routes/_authed/_shell/settings/_admin/",
  src = "packages/app/src/features/organization/",
  org = "org_01M8A7MYPCES7RAD7Z00PF2VBV"
const settings = {
  data: control.data(["loaded", "loading", "failed"]),
  access: control.account(["admin", "read-only", "not-an-admin"]),
}
const api = (ctx: Ctx) => ({
  ...(ctx.is("access", "not-an-admin") ? account.member : {}),
  "GET /organization-settings/:id": ctx.is("data", "loading")
    ? pending
    : ctx.is("data", "failed")
      ? fail(500)
      : async () => {
          const current = await recorded<{ settings: SettingsInfo; canUpdate: boolean }>(
            `GET /organization-settings/${org}`,
          )
          return {
            ...current,
            canUpdate: ctx.is("access", "admin"),
            settings: {
              ...current.settings,
              instructions: ctx.text("instructions"),
              permissions: Array.from({ length: ctx.number("rules") }, (_, i) => ({
                action: "read",
                resource: `docs/release-${i + 1}/*`,
                effect: i % 2 ? "ask" : "allow",
              })),
            },
          }
        },
  "PATCH /organization-settings/:id": ctx.is("state", "saving")
    ? pending
    : fail("UnavailableError", "The settings could not be saved."),
})
export const general = story({
  title: "General organization settings",
  section,
  source: [src + "general-page.tsx", routes + "general.tsx"],
  route: () => "/settings/general",
  controls: {
    ...settings,
    state: control.state([
      "view",
      "edit-name",
      "change-logo",
      "edit-instructions",
      "dirty-instructions",
      "saving",
      "save-failed",
    ]),
    instructions: control.text("Instructions", "# Working agreement\n\nUse the shared release checklist.", {
      multiline: true,
    }),
  },
  api,
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded") || !ctx.is("access", "admin")) return
    if (ctx.is("state", "edit-name")) return play.click('[aria-label="Edit name"]')
    if (ctx.is("state", "change-logo")) return play.click('[aria-label="Change organization logo"]')
    if (ctx.is("state", "view")) return
    await play.click("text=Edit")
    if (ctx.is("state", "edit-instructions")) return
    await play.type(ctx.text("instructions") + "\nDocument review decisions.", 'textarea[aria-label="Instructions"]')
    if (!ctx.is("state", "dirty-instructions")) await play.click("text=Save")
  },
})
export const permissions = story({
  title: "Organization permissions page",
  section,
  source: [src + "permissions-page.tsx", routes + "permissions.tsx"],
  route: () => "/settings/permissions",
  controls: {
    ...settings,
    state: control.state(["simple", "rules", "json", "invalid-json", "add-rule"]),
    rules: control.quantity("Rules", 3, [0, 1, 3, 30]),
  },
  api,
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded") || ctx.is("access", "not-an-admin") || ctx.is("state", "simple")) return
    if (ctx.is("state", "json", "invalid-json")) {
      await play.click("text=JSON")
      if (ctx.is("state", "invalid-json") && ctx.is("access", "admin"))
        await play.type("[{", 'textarea[aria-label="Rules as JSON"]')
      return
    }
    await play.click("text=Rules")
    if (ctx.is("state", "add-rule") && ctx.is("access", "admin")) await play.click("text=Add rule")
  },
})
export const memoryPage = story({
  ...memory,
  title: "Organization memory page",
  source: [src + "memory-page.tsx", "packages/app/src/routes/_authed/_shell/settings/memory.tsx"],
  controls: { ...memory.controls, scope: control.select("Memory", ["org"]) },
  presets: memory.presets?.filter((p) => p.values.scope !== "space") ?? [],
})
