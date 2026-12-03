import type { SettingsInfo, SpaceInfo, SpaceSettingsInfo } from "@ren/client"
import { SpaceInstructionsTab } from "../../../../src/features/spaces/space-instructions.js"
import { SpaceSettingsTab } from "../../../../src/features/spaces/space-settings.js"
import { Page } from "../../../../src/components/page.js"
import { SpacePermissionsTab } from "../../../../src/features/spaces/space-permissions.js"
import { SpaceMemory } from "../../../../src/features/spaces/space-memory.js"
import { SpaceRepositoriesTab } from "../../../../src/features/spaces/space-repositories.js"
import { InviteLinkDialog } from "../../../../src/features/spaces/invite-link-dialog.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import memory from "../content/memory-files.story.js"
import { ids } from "../spaces-core/shape.js"

const id = ids.engineering,
  root = `/spaces/${id}/`,
  section = "Spaces",
  features = "packages/app/src/features/spaces/",
  routes = "packages/app/src/routes/_authed/_shell/spaces/$spaceId/"
const view = (name: string, component = "space-" + name) => ({
  section,
  at: root + name,
  width: 760,
  source: [features + component + ".tsx"],
})
const access = control.account(["editor", "read-only"]),
  data = control.data(["loaded", "empty", "loading", "failed"])
function fixtures(ctx: Ctx) {
  const canUpdate = !ctx.is("access", "read-only")
  let settings: SettingsInfo = {
    instructions: ctx.is("data", "empty") ? "" : ctx.text("instructions"),
    permissions: Array.from({ length: ctx.is("data", "empty") ? 0 : ctx.number("rules") }, (_, i) => ({
      action: "read",
      resource: `reports/${i + 1}/*`,
      effect: i % 2 ? "deny" : "ask",
    })),
    references: Array.from({ length: ctx.is("data", "empty") ? 0 : ctx.number("count") }, (_, i) => ({
      alias: "handbook" + (i ? "-" + i : ""),
      repository: `https://github.com/example/handbook${i ? "-" + i : ""}`,
      description: ctx.text("description") || "Team guidelines and onboarding",
      ...(ctx.on("branch") ? { branch: "docs/v2" } : {}),
    })),
  }
  const updated: Partial<SpaceInfo> = {}
  const space = async () => ({ ...(await recorded<SpaceInfo>(`GET /spaces/${id}`)), canUpdate, ...updated })
  const document = (): SpaceSettingsInfo => ({ id, settings, canUpdate, updatedAt: "2026-11-27T12:00:00Z" })
  const writing = (req: MockRequest, fn: () => unknown) =>
    ctx.is("state", "saving", "removing", "renaming")
      ? pending
      : ctx.is("state", "save-failed", "remove-failed")
        ? fail("ForbiddenError", "Changes are not allowed.")
        : fn()
  return {
    [`GET /spaces/${id}`]: space,
    "GET /spaces": async () => {
      const page = await recorded<{ items: SpaceInfo[]; page: number; pageSize: number; total: number }>(
        "GET /spaces?page=1&pageSize=100",
      )
      return { ...page, items: page.items.map((s) => (s.id === id ? { ...s, canUpdate, ...updated } : s)) }
    },
    "GET /space-settings/:id": ctx.is("data", "loading") ? pending : ctx.is("data", "failed") ? fail(500) : document,
    "PATCH /space-settings/:id": (req: MockRequest) =>
      writing(req, () => {
        if (req.body && typeof req.body === "object" && "settings" in req.body)
          settings = { ...settings, ...(req.body.settings as SettingsInfo) }
        return document()
      }),
    "PATCH /spaces/:id": (req: MockRequest) =>
      writing(req, () => {
        if (req.body && typeof req.body === "object") Object.assign(updated, req.body)
        return space()
      }),
    "GET /organization-settings/:id": {
      id: ids.organization,
      canUpdate: false,
      updatedAt: null,
      settings: { permissions: ctx.on("inherited") ? [{ action: "read", resource: "private/*", effect: "deny" }] : [] },
    },
  }
}
const instructionsProps = {
  ...view("instructions"),
  title: "Space instructions",
  controls: {
    access,
    data,
    instructions: control.text("Instructions", "# Working agreement\n\nReview changes before release.", {
      multiline: true,
    }),
    state: control.state(["view", "editing", "dirty", "saving", "save-failed", "saved"], "view", {
      when: { access: ["editor"], data: ["loaded", "empty"] },
    }),
  },
  api: fixtures,
  play: async (ctx: Ctx, play: Play) => {
    if (ctx.is("state", "view") || ctx.is("access", "read-only") || ctx.is("data", "loading", "failed")) return
    await play.click("text=Edit")
    if (ctx.is("state", "editing")) return
    await play.type(
      ctx.text("instructions") + "\nConfirm the rollout date.",
      'textarea[aria-label="Space instructions"]',
    )
    if (!ctx.is("state", "dirty")) await play.click("text=Save")
  },
}
export const instructions = story({ ...instructionsProps, render: () => <SpaceInstructionsTab /> })
export const instructionsPage = story({
  ...instructionsProps,
  width: 1440,
  title: "Space instructions page",
  source: [routes + "instructions.tsx"],
  route: () => root + "instructions",
})
const ruleProps = {
  ...view("permissions"),
  controls: {
    access,
    data,
    rules: control.quantity("Space rules", 2, [0, 1, 2, 24]),
    inherited: control.boolean("Organization rule", true),
    state: control.state(["simple", "rules", "add-rule", "json", "invalid-json"]),
  },
  api: fixtures,
  play: async (ctx: Ctx, play: Play) => {
    if (ctx.is("data", "loading") || ctx.is("state", "simple")) return
    if (ctx.is("state", "json", "invalid-json")) {
      await play.click("text=JSON")
      if (ctx.is("state", "invalid-json") && ctx.is("access", "editor") && !ctx.is("data", "failed"))
        await play.type("[{", 'textarea[aria-label="Rules as JSON"]')
      return
    }
    await play.click("text=Rules")
    if (ctx.is("state", "add-rule") && ctx.is("access", "editor") && !ctx.is("data", "failed"))
      await play.click("text=Add rule")
  },
}
export const permissions = story({
  ...ruleProps,
  title: "Space permission rules",
  render: () => (
    <Page title="Permissions">
      <SpacePermissionsTab />
    </Page>
  ),
})
export const permissionsPage = story({
  ...ruleProps,
  title: "Space permissions page",
  width: 1440,
  source: [routes + "permissions.tsx"],
  route: () => root + "permissions",
})
const detailProps = {
  ...view("settings"),
  controls: {
    access,
    data: control.data(["loaded", "loading", "failed"]),
    state: control.state(
      ["view", "edit-name", "edit-description", "renaming", "saved", "save-failed", "icon-picker", "model-picker"],
      "view",
      { when: { access: ["editor"] } },
    ),
  },
  api: fixtures,
  play: async (ctx: Ctx, play: Play) => {
    if (ctx.is("access", "read-only") || ctx.is("state", "view")) return
    if (ctx.is("state", "model-picker")) {
      if (ctx.is("data", "loaded")) await play.click('[aria-label^="Choose model"]')
      return
    }
    if (ctx.is("state", "icon-picker")) {
      await play.click("text=Space icon")
      return
    }
    const desc = ctx.is("state", "edit-description")
    ;(await play.find(desc ? "text=Edit space description" : "text=Edit space name")).click()
    if (!ctx.is("state", "edit-name", "edit-description")) {
      await play.type("Release engineering", 'input[aria-label="space name"]')
      await play.press("Enter")
    }
  },
}
export const details = story({ ...detailProps, title: "Space details settings", render: () => <SpaceSettingsTab /> })
export const detailsPage = story({
  ...detailProps,
  title: "Space settings page",
  width: 1440,
  source: [routes + "settings.tsx"],
  route: () => root + "settings",
})
const memoryProps = {
  ...memory,
  section,
  controls: { ...memory.controls, scope: control.select("Scope", ["space"]) },
  presets: memory.presets?.filter((p) => p.values.scope !== "org") ?? [],
}
export const spaceMemory = story({
  ...memoryProps,
  title: "Space memory page",
  source: [routes + "memory.tsx", features + "space-memory.tsx"],
})
export const memoryTab = story({
  ...memoryProps,
  width: 900,
  height: 650,
  title: "Space memory files",
  at: memory.route,
  route: undefined,
  source: [features + "space-memory.tsx"],
  render: () => <SpaceMemory />,
})
const repos = {
  ...view("repositories"),
  controls: {
    access,
    data: control.data([
      "loaded",
      "empty",
      "loading",
      { value: "failed", label: "Failed request (route error)", throws: true },
    ]),
    count: control.quantity("Repositories", 4, [0, 1, 4, 60]),
    description: control.text("Description", "Team guidelines and onboarding"),
    branch: control.boolean("Branch pinned", true),
  },
  api: fixtures,
}
export const repositories = story({ ...repos, title: "Space repository table", render: () => <SpaceRepositoriesTab /> })
export const repositoriesPage = story({
  ...repos,
  width: 1440,
  title: "Space repositories page",
  source: [routes + "repositories.tsx"],
  route: () => root + "repositories",
  controls: {
    ...repos.controls,
    state: control.state(["view", "search", "add", "menu"], "view", { when: { data: ["loaded"] } }),
  },
  play: async (ctx, play) => {
    if (!ctx.is("data", "loaded")) return
    if (ctx.is("state", "search")) await play.type("zz-missing", 'input[aria-label="Search repositories"]')
    if (ctx.is("state", "add") && ctx.is("access", "editor")) await play.click("text=Add repositories")
    if (ctx.is("state", "menu") && ctx.number("count")) await play.click('tbody button[aria-haspopup="menu"]')
  },
})
const oneRepo = (ctx: Ctx) => fixtures({ ...ctx, number: (key) => (key === "count" ? 1 : ctx.number(key)) })
export const editRepo = story({
  ...view("repositories"),
  title: "Edit space repository dialog",
  overlay: true,
  height: 620,
  controls: {
    description: repos.controls.description,
    branch: repos.controls.branch,
    state: control.state(["open", "invalid-alias", "invalid-branch", "saving", "save-failed", "saved"]),
  },
  api: oneRepo,
  render: () => <SpaceRepositoriesTab />,
  play: async (ctx, play) => {
    await play.click("tbody button[title]")
    if (ctx.is("state", "open")) return
    if (ctx.is("state", "invalid-alias")) await play.type("docs/review", "#repository-alias")
    else if (ctx.is("state", "invalid-branch")) await play.type("bad..branch", "#repository-branch")
    else await play.type("New release guidelines", "#repository-description")
    await play.click("[role=dialog] button[type=submit]")
  },
})
export const removeRepo = story({
  ...view("repositories"),
  title: "Remove space repository dialog",
  overlay: true,
  height: 550,
  controls: { state: control.state(["confirm", "removing", "remove-failed", "removed"]) },
  api: oneRepo,
  render: () => <SpaceRepositoriesTab />,
  play: async (ctx, play) => {
    await play.click('tbody button[aria-haspopup="menu"]')
    await play.click("text=Remove")
    if (!ctx.is("state", "confirm")) await play.click("[role=dialog] button[data-variant=destructive]")
  },
})
function inviteApi(ctx: Ctx) {
  const link = { spaceId: id, uses: ctx.number("uses"), token: "local-example-link", createdAt: "2026-11-27T12:00:00Z" }
  return {
    "GET /spaces/:id/invite-link": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? fail(500)
        : () => link,
    "POST /spaces/:id/invite-link/reset": ctx.is("state", "resetting")
      ? pending
      : ctx.is("state", "reset-failed")
        ? fail(500)
        : () => Object.assign(link, { token: "new-example-link", uses: 0 }),
  }
}
const invite = {
  ...view("members", "invite-link-dialog"),
  overlay: true,
  height: 540,
  api: inviteApi,
  render: () => <InviteLinkDialog />,
}
export const inviteLink = story({
  ...invite,
  title: "Space invite link dialog",
  controls: {
    uses: control.quantity("Link uses", 3, [0, 1, 3, 120]),
    data: control.data(["loaded", "loading", "failed"]),
    state: control.state(["open", "copied", "copy-failed", "closed"]),
  },
  platform: (ctx) =>
    ctx.is("state", "copy-failed")
      ? {
          writeClipboardText: async () => {
            throw new Error("Clipboard unavailable")
          },
        }
      : {},
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click("text=Invite link")
    if (ctx.is("data", "loaded") && ctx.is("state", "copied", "copy-failed")) await play.click("text=Copy link")
  },
})
export const resetLink = story({
  ...invite,
  title: "Reset space invite link dialog",
  controls: { state: control.state(["confirm", "resetting", "reset-failed", "reset"]) },
  play: async (ctx, play) => {
    await play.click("text=Invite link")
    await play.click("text=Reset link")
    if (!ctx.is("state", "confirm")) await play.click("[data-dialog=confirm] button[data-variant=destructive]")
  },
})
