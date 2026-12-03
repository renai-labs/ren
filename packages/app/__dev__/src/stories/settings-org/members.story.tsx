import type { OrganizationInviteLinkInfo } from "@ren/client"
import { OrganizationInviteLinkDialog } from "../../../../src/features/members/organization-invite-link-dialog.js"
import { OrganizationInviteLinksTable } from "../../../../src/features/members/organization-invite-links-table.js"
import { account } from "../../kit/account.js"
import { fail, json, pending, recorded } from "../../kit/mock/fetch.js"
import { control, story, type Ctx } from "../../kit/story.js"

const section = "Settings",
  at = "/settings/members",
  src = "packages/app/src/features/members/"
const space = { id: "spc_01M8BC4QA84ZWS2AFJ95WW89GK", name: "Engineering" }
const link = (ctx: Ctx, i = 0): OrganizationInviteLinkInfo => ({
  id: `oil_01M8ZZZZZZZZZZZZZZZZZZZ${String(i).padStart(3, "0")}`,
  token: `oil_demo-${i}`,
  spaces: ctx.on("noSpaces") ? [] : [space],
  createdBy: { id: "usr_01M8A7MYNSJVW4BMJ39W6H0WHC", name: ctx.text("owner") || "Maya Chen" },
  uses: ctx.number("uses"),
  createdAt: "2026-11-22T12:00:00Z",
  expiresAt: "2026-12-20T12:00:00Z",
})
const rows = (ctx: Ctx) => Array.from({ length: ctx.number("count") }, (_, i) => link(ctx, i))
const linkControls = {
  owner: control.text("Created by", "Maya Chen"),
  uses: control.number("Times used", 2, { min: 0 }),
  noSpaces: control.boolean("No included spaces"),
}
const linkApi = (ctx: Ctx) => ({
  "GET /organization-invite-links": { items: rows(ctx) },
  "POST /organization-invite-links": ctx.is("state", "creating")
    ? pending
    : ctx.is("state", "failed")
      ? fail(500)
      : link(ctx),
  "DELETE /organization-invite-links/:id": ctx.is("state", "revoking")
    ? pending
    : fail("UnavailableError", "Could not revoke the link."),
})
export const inviteLink = story({
  title: "Organization invite link dialog",
  section,
  at,
  overlay: true,
  source: [src + "organization-invite-link-dialog.tsx"],
  controls: {
    ...linkControls,
    state: control.state(["open", "closed", "expiry-menu", "creating", "failed", "copy-link"]),
  },
  api: linkApi,
  render: () => <OrganizationInviteLinkDialog />,
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click("text=Invite link")
    if (ctx.is("state", "expiry-menu")) await play.click('[aria-label="Expires"]')
    if (ctx.is("state", "creating", "failed", "copy-link")) await play.click("text=Create link")
  },
})
export const inviteLinks = story({
  title: "Organization invite links table",
  section,
  at,
  width: 900,
  source: [src + "organization-invite-links-table.tsx"],
  controls: {
    ...linkControls,
    count: control.quantity("Links", 3, [0, 1, 3, 24]),
    state: control.state(["view", "actions", "revoke", "revoking", "revoke-failed"]),
  },
  api: linkApi,
  render: (ctx) => <OrganizationInviteLinksTable links={rows(ctx)} empty="No invite links" />,
  play: async (ctx, play) => {
    if (!ctx.number("count") || ctx.is("state", "view")) return
    await play.click("text=Link actions")
    if (ctx.is("state", "actions")) return
    await play.click("text=Revoke")
    if (!ctx.is("state", "revoke")) await play.click("text=Revoke link")
  },
})
export default story({
  title: "Organization members page",
  section,
  source: [src + "members-page.tsx", "packages/app/src/routes/_authed/_shell/settings/_admin/members.tsx"],
  route: (ctx) => at + `?tab=${ctx.get("tab")}`,
  controls: {
    tab: control.select("Tab", ["members", "invitations", "links"]),
    access: control.account(["owner", "admin", "non-admin"]),
    data: control.data(["loaded", "loading", "failed"]),
    state: control.state([
      "view",
      "search-no-match",
      "filter",
      "change-role",
      "invite",
      "invite-role",
      "invalid-email",
      "bulk-invite",
      "sending-invite",
      "invite-failed",
    ]),
    count: control.quantity("Invite links", 3, [0, 1, 3, 20]),
    ...linkControls,
  },
  api: (ctx) => ({
    ...linkApi(ctx),
    ...(ctx.is("access", "non-admin") ? account.member : {}),
    "GET /auth/organization/get-full-organization": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? json({ message: "Organization unavailable" }, 503)
        : async () => {
            const o = await recorded<{ members: Array<{ userId: string; role: string }> }>(
              "GET /auth/organization/get-full-organization",
            )
            return {
              ...o,
              members: o.members.map((m) =>
                m.userId === "usr_01M8A7MYNSJVW4BMJ39W6H0WHC" ? { ...m, role: ctx.get("access") } : m,
              ),
            }
          },
    "POST /auth/organization/invite-member": ctx.is("state", "sending-invite")
      ? pending
      : json({ message: "Invitation could not be sent." }, 400),
  }),
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded") || ctx.is("access", "non-admin") || ctx.is("state", "view")) return
    const noun = ctx.is("tab", "links") ? "invite links" : ctx.get("tab")
    if (ctx.is("state", "search-no-match")) return play.type("zz-no-member", `input[aria-label="Search ${noun}"]`)
    if (ctx.is("tab", "links")) return
    if (ctx.is("state", "filter")) return play.click(`[aria-label="Filter ${noun}"]`)
    if (ctx.is("state", "change-role")) {
      if (ctx.is("tab", "members")) await play.click('[aria-label^="Role for "]')
      return
    }
    await play.click("text=Invite members")
    if (ctx.is("state", "invite-role")) return play.click('[aria-label="Invite role"]')
    if (ctx.is("state", "invite")) return
    await play.type(
      ctx.is("state", "invalid-email")
        ? "maya"
        : ctx.is("state", "bulk-invite")
          ? "maya@example.com, priya@example.com"
          : "maya@example.com",
      "#invite-emails",
    )
    if (!ctx.is("state", "bulk-invite")) await play.click('[role="dialog"] button[type="submit"]')
  },
})
