import { TimelineDetail } from "@ren/chat"
import { Rows } from "../../../../src/components/page.js"
import { NewChatBackgroundSetting } from "../../../../src/features/account/preferences-page.js"
import { LayoutSetting } from "../../../../src/features/account/layout-setting.js"
import { TimelineDetailSetting } from "../../../../src/features/account/timeline-detail-setting.js"
import { TypographySection } from "../../../../src/features/account/typography-section.js"
import { AppearancePreferences } from "../../../../src/lib/appearance-preferences.js"
import { fail, json, pending, recorded } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"

const layout = control.select("Interface layout", ["sidebar", "tabs"])
const page = "/settings/preferences"
const section = "Settings"
const typeControls = {
  font: control.select(
    "Interface font",
    AppearancePreferences.uiFonts.map((f) => f.value),
    "inter",
  ),
  size: control.select(
    "Interface size",
    AppearancePreferences.uiSizes.map((s) => String(s.value)),
    "16",
  ),
  codeFont: control.select(
    "Code font",
    AppearancePreferences.codeFonts.map((f) => f.value),
  ),
  codeSize: control.select(
    "Code size",
    AppearancePreferences.codeSizes.map((s) => String(s.value)),
    "1",
  ),
}
const typeStorage = (ctx: Ctx) => ({
  "appearance.ui-font.v2": ctx.get("font"),
  "appearance.ui-size.v1": ctx.number("size"),
  "appearance.code-font.v2": ctx.get("codeFont"),
  "appearance.code-size.v1": ctx.number("codeSize"),
})
export const interfaceLayout = story({
  title: "Interface layout setting",
  section,
  width: 640,
  at: page,
  source: ["packages/app/src/features/account/layout-setting.tsx"],
  controls: { layout },
  storage: (ctx) => ({ "appearance.layout.v1": ctx.get("layout") }),
  render: () => <Rows>{[<LayoutSetting key="layout" />]}</Rows>,
})
export const typography = story({
  title: "Typography settings",
  section,
  width: 640,
  at: page,
  source: ["packages/app/src/features/account/typography-section.tsx"],
  controls: {
    menu: control.state(["closed", "Interface font", "Interface size", "Code font", "Code size"]),
    ...typeControls,
  },
  storage: typeStorage,
  render: () => <TypographySection />,
  play: async (ctx, play) => {
    if (!ctx.is("menu", "closed")) await play.click(`[aria-label="${ctx.get("menu")}"]`)
  },
})
export const newChatBackground = story({
  title: "New chat background",
  section,
  width: 640,
  at: page,
  source: ["packages/app/src/features/account/preferences-page.tsx"],
  controls: {
    background: control.select("New chat background", ["default", "artwork"], "default", { group: "Preferences" }),
    menu: control.state(["closed", "open"], "closed", { label: "Menu" }),
  },
  presets: [
    { label: "Artwork background", values: { background: "artwork" } },
    { label: "Artwork background, menu open", values: { background: "artwork", menu: "open" } },
  ],
  storage: (ctx) => ({ "appearance.new-chat-background.v1": ctx.get("background") }),
  render: () => <Rows>{[<NewChatBackgroundSetting key="background" />]}</Rows>,
  play: async (ctx, play) => {
    if (ctx.is("menu", "open")) await play.click('[aria-label="New chat background"]')
  },
})
export const timeline = story({
  title: "Timeline detail setting",
  section,
  width: 640,
  at: page,
  source: ["packages/app/src/features/account/timeline-detail-setting.tsx"],
  controls: {
    level: control.select(
      "Timeline detail",
      TimelineDetail.presets.map((p) => p.id),
      "compact",
    ),
    advanced: control.boolean("Advanced controls"),
    shell: control.select("Shell placement", ["preset", "hidden", "grouped", "separate"]),
  },
  storage: (ctx) => {
    const v = TimelineDetail.presets.find((p) => p.id === ctx.get("level"))!.value
    return {
      "chat.timeline-detail.v1": ctx.is("shell", "preset")
        ? v
        : { ...v, shell: { ...v.shell, placement: ctx.get("shell") } },
    }
  },
  render: () => <Rows>{[<TimelineDetailSetting key="timeline" />]}</Rows>,
  play: async (ctx, play) => {
    const trigger = await play.find("text=Advanced")
    if ((trigger.getAttribute("aria-expanded") === "true") !== ctx.on("advanced")) await play.click(trigger)
  },
})
export default story({
  title: "Preferences page",
  section,
  source: [
    "packages/app/src/features/account/preferences-page.tsx",
    "packages/app/src/routes/_authed/_shell/settings/preferences.tsx",
  ],
  description:
    "PreferencesPage with private mock storage: changing a setting, editing your name and confirming an account action cannot affect your real account.",
  route: () => page,
  controls: {
    state: control.state([
      "view",
      "edit-name",
      "save-name",
      "rename-failed",
      "photo",
      "timezone",
      "password",
      "reset-preferences",
      "leave",
      "leaving",
      "leave-failed",
      "delete",
      "deleting",
      "delete-failed",
    ]),
    permission: control.feature("Browser notifications", ["default", "denied", "granted", "unsupported"]),
    notifications: control.select("Notifications", ["default", "all", "none"]),
    layout,
    name: control.text("Display name", "Maya Chen"),
    email: control.text("Email", "maya.chen@example.com"),
  },
  api: (ctx) => ({
    "GET /me": async () => {
      const me = await recorded<{ user: Record<string, unknown>; organization: object }>("GET /me")
      return { ...me, user: { ...me.user, name: ctx.text("name"), email: ctx.text("email") } }
    },
    "POST /auth/update-user": ctx.is("state", "save-name")
      ? pending
      : json({ code: "FAILED", message: "Your name could not be saved." }, 400),
    "POST /auth/organization/leave": ctx.is("state", "leaving")
      ? pending
      : json({ code: "FORBIDDEN", message: "Transfer ownership before leaving." }, 403),
    "POST /me/deletion": ctx.is("state", "deleting")
      ? pending
      : fail("ConflictError", "There are still active resources."),
  }),
  storage: (ctx) => ({
    "appearance.layout.v1": ctx.is("state", "reset-preferences") ? "tabs" : ctx.get("layout"),
    ...(ctx.is("notifications", "default")
      ? {}
      : {
          "chat.notifications.v1": Object.fromEntries(
            ["finished", "permissions", "questions", "errors", "sound"].map((k) => [k, ctx.is("notifications", "all")]),
          ),
        }),
  }),
  platform: (ctx) => ({
    notificationPermission: () => ctx.get<NotificationPermission | "unsupported">("permission"),
    requestNotifications: async () => ctx.is("permission", "granted"),
  }),
  play: async (ctx, play) => {
    if (ctx.is("state", "edit-name", "save-name", "rename-failed")) {
      const edit = await play.find('[aria-label="Edit name"]')
      edit.click()
      if (!ctx.is("state", "edit-name")) {
        await play.type("Maya M. Chen", 'input[aria-label="name"]')
        await play.press("Enter")
      }
      return
    }
    if (ctx.is("state", "photo")) await play.click('[aria-label="Change your photo"]')
    if (ctx.is("state", "timezone")) await play.click('[aria-label^="Timezone:"]')
    if (ctx.is("state", "password")) await play.click("text=Change")
    if (ctx.is("state", "reset-preferences")) await play.click("text=Reset to defaults")
    if (ctx.is("state", "leave", "leaving", "leave-failed")) {
      await play.click("text=Leave organization")
      if (!ctx.is("state", "leave")) await play.click("text=Leave")
    }
    if (ctx.is("state", "delete", "deleting", "delete-failed")) {
      await play.click("text=Delete my account")
      if (!ctx.is("state", "delete")) await play.click("[role=dialog] [data-variant=destructive]")
    }
  },
})
