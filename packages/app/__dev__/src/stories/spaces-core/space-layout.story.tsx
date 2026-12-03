import type { SpaceInfo } from "@ren/client"
import { after, fail, offline, pending, type MockRequest } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { clickWhere, holdToast, ids, recordedSpaces, withAccess, type Access } from "./shape.js"

const tabs = {
  inbox: "",
  overview: "/overview",
  members: "/members",
  settings: "/settings",
  instructions: "/instructions",
  memory: "/memory",
  permissions: "/permissions",
  tasks: "/tasks",
  drive: "/drive",
  agent: `/agents/${ids.reviewer}`,
} as const

const spaceOf = (ctx: Ctx) =>
  ctx.is("data", "notFound") ? ids.missing : ctx.is("space", "factory") ? ids.factory : ids.engineering

const implied: Readonly<Record<string, Access>> = {
  joining: "join",
  joinFailed: "join",
  ask: "ask",
  cancelling: "requested",
}

const accessOf = (ctx: Ctx) => implied[ctx.get("state")] ?? ctx.get<Access>("access")

function shaped(space: SpaceInfo, ctx: Ctx): SpaceInfo {
  if (space.id !== spaceOf(ctx)) return space
  const named = ctx.is("space", "factory")
    ? space
    : { ...space, name: ctx.text("name"), description: ctx.text("description") || null }
  return withAccess(named, accessOf(ctx))
}

export default story({
  title: "Space layout",
  section: "Spaces",
  description:
    "The frame every /spaces/:spaceId page renders in (SpaceLayout, with SpaceFrame's Screen, Crumb, CrumbInto, Tools and ToolsSlot): the section's title, description and width from the route, the drive's Files and Artifacts pills, a breadcrumb back to the space on full-width and detail pages, and, for someone who is not a member, the NotJoined page with Join space, Ask to join or Requested. The space is GET /spaces/:spaceId, seeded from the sidebar's GET /spaces list.",
  source: [
    "packages/app/src/routes/_authed/_shell/spaces/$spaceId/route.tsx",
    "packages/app/src/features/spaces/space-page.tsx",
    "packages/app/src/features/spaces/space-frame.tsx",
  ],
  dropped:
    "Account by organization role: the layout reads only the space's membership. Each section's own states are in its page story (Space inbox, overview, members, settings, instructions, memory, permissions; Tasks, Drive and Agents in their lanes). The Ask to join dialog's states are in the Ask to join story.",
  route: (ctx) => `/spaces/${spaceOf(ctx)}${tabs[ctx.get<keyof typeof tabs>("tab")]}`,
  controls: {
    tab: control.select(
      "Section",
      [
        { value: "inbox", label: "Inbox (full width)" },
        { value: "overview", label: "Overview (full width; wide in light)" },
        { value: "members", label: "Members (column)" },
        { value: "settings", label: "Settings (settings column)" },
        { value: "instructions", label: "Instructions (settings column)" },
        { value: "memory", label: "Memory (column)" },
        { value: "permissions", label: "Permissions (column)" },
        { value: "tasks", label: "Tasks (own page, crumb in its bar)" },
        { value: "drive", label: "Drive (Files and Artifacts pills)" },
        { value: "agent", label: "An agent's page (detail, crumb in its bar)" },
      ],
      "members",
    ),
    space: control.select(
      "Space",
      [
        { value: "engineering", label: "Engineering" },
        { value: "factory", label: "Software Factory (Overview is the factory dashboard; name and description stay)" },
      ],
      "engineering",
    ),
    access: control.account(
      [
        { value: "member", label: "A member" },
        { value: "join", label: "Not a member, can join (open space)" },
        { value: "ask", label: "Not a member, can ask to join" },
        { value: "requested", label: "Not a member, request sent" },
        { value: "closed", label: "Not a member, can't join or ask" },
        { value: "private", label: "Someone else's private space" },
      ],
      "member",
      { label: "Membership" },
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading (not in the sidebar's list yet)" },
      {
        value: "notFound",
        label: "Space not found",
        throws: true,
        note: "No not-found state of its own: a 404 throws to the shell's error screen.",
      },
      { value: "failed", label: "Failed to load", throws: true },
      { value: "offline", label: "Offline", throws: true },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "joining", label: "Can join: Join space sent, waiting" },
      { value: "joinFailed", label: "Can join: Join failed (toast)" },
      { value: "ask", label: "Can ask: Ask to join dialog" },
      { value: "cancelling", label: "Request sent: cancelling it" },
    ]),
    name: control.text("Space name", "Engineering"),
    description: control.text(
      "Description",
      "Agent runtime, brains, hands and the web app. Weekly cycles, ship on Thursdays.",
      { help: "Shown under the title on the page for people who are not members." },
    ),
  },
  presets: [
    { label: "Open space, not a member", values: { access: "join" } },
    { label: "Request sent", values: { access: "requested" } },
    { label: "Private space", values: { access: "private" } },
    { label: "Factory overview", values: { space: "factory", tab: "overview" } },
    { label: "Long name, not a member", values: { access: "ask", name: text.sentences, description: text.paragraph } },
    { label: "Unbreakable name, crumb", values: { tab: "tasks", name: text.unbreakable } },
    { label: "Right-to-left name", values: { name: shape.rtl, tab: "inbox" } },
  ],
  api: (ctx) => {
    const id = spaceOf(ctx)
    return {
      [`GET /spaces/${ids.missing}`]: () => fail("NotFoundError", "No space with that id."),
      [`GET /spaces/${id}`]: ctx.is("data", "loading")
        ? pending
        : ctx.is("data", "failed")
          ? () => fail(500, "Spaces are unavailable right now.")
          : ctx.is("data", "offline")
            ? offline
            : async () => {
                const found = (await recordedSpaces()).items.find((space) => space.id === id)
                return found ? shaped(found, ctx) : fail("NotFoundError", "No space with that id.")
              },
      "GET /spaces": async (request: MockRequest) => {
        const body = await recordedSpaces()
        const items = body.items
          .filter((space) => !(ctx.is("data", "loading", "failed", "offline") && space.id === id))
          .map((space) => shaped(space, ctx))
        return { ...body, items, total: items.length, page: 1, pageSize: Number(request.query.get("pageSize") ?? 100) }
      },
      "POST /space-members": ctx.is("state", "joinFailed")
        ? () => after(400, fail("ForbiddenError", "This space no longer accepts new members."))
        : pending,
      "POST /space-join-requests/:id/cancel": pending,
    }
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "idle")) return
    if (ctx.is("state", "joining", "joinFailed")) {
      await clickWhere(play, "button", "Join space", 10_000)
      if (ctx.is("state", "joinFailed")) await holdToast(play)
      return
    }
    if (ctx.is("state", "ask")) return clickWhere(play, "button", "Ask to join", 10_000)
    await clickWhere(play, "button", "Cancel", 10_000)
  },
})
