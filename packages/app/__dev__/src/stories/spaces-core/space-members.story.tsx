import type { SpaceInfo, SpaceJoinRequestInfo, SpaceMemberInfo } from "@ren/client"
import { after, fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { many, paged, people, shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { chooseInMenu, clickWhere, fakeId, holdToast, ids, recordedSpaces } from "./shape.js"

const membersKey = `GET /space-members?page=1&pageSize=25&spaceId=${ids.engineering}`

interface MemberPage {
  items: SpaceMemberInfo[]
  page: number
  pageSize: number
  total: number
}

const requestNotes = [
  null,
  "Joining the on-call rotation from next week.",
  "Marcus asked me to look at the brain reconnect bug with you.",
]

const requestStates = ["approving", "approved", "declineFailed", "requestSearch"]

const tabOf = (ctx: Ctx) => (ctx.is("tab", "requests") || ctx.is("state", ...requestStates) ? "requests" : "members")

const spaceIdOf = (ctx: Ctx) => (ctx.is("space", "private") ? ids.personal : ids.engineering)

function shapeSpace(space: SpaceInfo, ctx: Ctx): SpaceInfo {
  if (space.id !== spaceIdOf(ctx)) return space
  const member = ctx.is("account", "member")
  return {
    ...space,
    name: ctx.is("space", "private") ? space.name : ctx.text("spaceName"),
    memberCount: ctx.number("count"),
    canAddMember: !member && space.canAddMember,
    canRemoveMember: !member && space.canRemoveMember,
  }
}

function requestsOf(ctx: Ctx): SpaceJoinRequestInfo[] {
  return Array.from({ length: ctx.number("requests") }, (_unused, index) => {
    const person = people[index % people.length]!
    return {
      id: fakeId("sjr", index + 1),
      spaceId: ids.engineering,
      userId: fakeId("usr", index + 1),
      name: index === 0 ? ctx.text("requester") : person.name,
      email: person.email,
      image: null,
      note: index === 0 ? ctx.text("note") || null : (requestNotes[index % requestNotes.length] ?? null),
      status: "pending",
      decidedBy: null,
      createdAt: new Date(Date.parse("2026-11-28T09:00:00.000Z") - index * 5_400_000).toISOString(),
      decidedAt: null,
    }
  })
}

async function membersOf(ctx: Ctx, request: MockRequest): Promise<MemberPage> {
  const body = await recorded<MemberPage>(membersKey)
  const active = body.items
    .filter((member) => !(ctx.is("state", "filterNone") && member.status === "active" && member.userId === ids.priya))
    .map((member) =>
      member.status === "active" && member.userId === ids.marcus
        ? { ...member, name: ctx.text("name"), email: ctx.text("email") }
        : member,
    )
  const invited: SpaceMemberInfo[] = ctx.on("invited")
    ? [
        {
          id: "spp_01M8CS00000000000000000001",
          spaceId: ids.engineering,
          status: "pending",
          email: "qa-jonas@example.com",
          createdAt: "2026-11-27T10:00:00.000Z",
          archivedAt: null,
        },
      ]
    : []
  const items = ctx.is("space", "private")
    ? active.filter((member) => member.status === "active" && member.userId === ids.me)
    : [...many(active, Math.max(0, ctx.number("count") - invited.length)), ...invited]
  return paged(request, body, items)
}

async function pickCandidates(play: Play, names: ReadonlyArray<string>) {
  await play.find("[data-slot=command-item]")
  for (const name of names) {
    const item = [...document.querySelectorAll<HTMLElement>("[data-slot=command-item]")].find((each) =>
      (each.textContent ?? "").startsWith(name),
    )
    if (!item) throw new Error(`play: no candidate ${name}`)
    await play.click(item)
  }
}

export default story({
  title: "Space members page",
  section: "Spaces",
  description:
    "A space's people at /spaces/:spaceId/members (SpaceMembersTab): Members and Requests pills, search, a role filter (dark), Invite link (InviteLinkDialog) and Add members (AddSpaceMemberDialog with a CandidateList of organization members and pending invitations), the MembersTable with role badges (dark) or Active and Pending (light), and a requests table with Approve and Decline. Members are GET /space-members, requests GET /space-join-requests, roles and invitations the organization from Better Auth.",
  source: [
    "packages/app/src/routes/_authed/_shell/spaces/$spaceId/members.tsx",
    "packages/app/src/features/spaces/space-members.tsx",
  ],
  dropped:
    "Organization role: the page reads the space's canAddMember and canRemoveMember (the Account control), not the role. Approve and Decline are shown to anyone who sees a request; the server returns no requests to someone who can't decide them. The invite link dialog's own states are in its story.",
  route: (ctx) => `/spaces/${spaceIdOf(ctx)}/members${tabOf(ctx) === "requests" ? "?tab=requests" : ""}`,
  controls: {
    tab: control.select("Tab", ["members", "requests"], "members"),
    space: control.select(
      "Space",
      [
        { value: "shared", label: "Engineering (shared)" },
        { value: "private", label: "Your personal space (no pills, no invite link)" },
      ],
      "shared",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Members loading" },
      { value: "requestsLoading", label: "Requests loading" },
      {
        value: "failed",
        label: "Members failed to load",
        throws: true,
        note: "No inline state: a failed first load throws to the shell's error screen.",
      },
      {
        value: "requestsFailed",
        label: "Requests failed to load",
        throws: true,
        note: "The members tab reads the requests too (for the pill's count), so a failed requests load takes down the Members tab as well.",
      },
      { value: "offline", label: "Offline", throws: true },
    ]),
    account: control.account([
      { value: "admin", label: "Can add and remove members" },
      { value: "member", label: "Can't add or remove (no Add members, no Remove)" },
    ]),
    invited: control.boolean("An invited person (pending)", true, {
      group: "Data",
      help: "Someone added by email who has not accepted the organization invite yet.",
    }),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "search", label: "Search with results (“qa-m”)" },
      { value: "noMatch", label: "Search that matches nothing" },
      { value: "filter", label: "Role filter open (dark)" },
      { value: "filterNone", label: "Filtered to Admin, nobody matches (Clear filters, dark)" },
      { value: "add", label: "Add members dialog" },
      { value: "addPicked", label: "Add members: two picked" },
      { value: "addSearch", label: "Add members: search matches nobody" },
      { value: "adding", label: "Add members: adding (busy)" },
      { value: "added", label: "Add members: added (toast)" },
      { value: "addFailed", label: "Add members: both failed (toast)" },
      { value: "menu", label: "Row menu open" },
      { value: "remove", label: "Remove: confirmation" },
      { value: "removed", label: "Removed (toast)" },
      { value: "removeFailed", label: "Remove failed (toast)" },
      { value: "invite", label: "Invite link dialog" },
      { value: "requestSearch", label: "Requests: search that matches nothing" },
      { value: "approving", label: "Requests: approving (busy)" },
      { value: "approved", label: "Requests: approved (toast)" },
      { value: "declineFailed", label: "Requests: decline failed (toast)" },
    ]),
    count: control.quantity("Members", 6, [1, 2, 6, 25, 80]),
    requests: control.quantity("Requests", 2, [0, 1, 2, 12, 60]),
    spaceName: control.text("Space name", "Engineering"),
    name: control.text("A member's name", "Marcus Chen"),
    email: control.text("Their email", "qa-marcus@example.com"),
    requester: control.text("A requester's name", "Sofia Alvarez"),
    note: control.text(
      "Their note",
      "I’m pairing with Daniel on the brain reconnect loop and need the runbooks in this space.",
      { multiline: true },
    ),
  },
  presets: [
    { label: "Requests", values: { tab: "requests" } },
    { label: "No requests", values: { tab: "requests", requests: 0 } },
    { label: "Personal space", values: { space: "private" } },
    { label: "Long name and email", values: { name: people[5].name, email: people[5].email } },
    { label: "Unbreakable name and email", values: { name: text.unbreakable, email: text.identifier } },
    { label: "Long note", values: { tab: "requests", note: text.paragraph, requester: text.sentences } },
    { label: "Right-to-left", values: { name: shape.rtl, tab: "members", requester: shape.rtl, note: shape.mixed } },
  ],
  api: (ctx) => {
    const spaceId = spaceIdOf(ctx)
    return {
      [`GET /spaces/${spaceId}`]: async () => {
        const found = (await recordedSpaces()).items.find((space) => space.id === spaceId)
        return found ? shapeSpace(found, ctx) : fail("NotFoundError", "No space with that id.")
      },
      "GET /spaces": async (request: MockRequest) => {
        const body = await recordedSpaces()
        return paged(request, body, body.items.map((space) => shapeSpace(space, ctx)))
      },
      "GET /space-members?pageSize=25": ctx.is("data", "loading")
        ? pending
        : ctx.is("data", "failed")
          ? () => fail(500, "Members are unavailable right now.")
          : ctx.is("data", "offline")
            ? offline
            : (request: MockRequest) => membersOf(ctx, request),
      "GET /space-members?pageSize=100&spaceId=*": (request: MockRequest) => membersOf(ctx, request),
      "GET /space-join-requests": ctx.is("data", "requestsLoading")
        ? pending
        : ctx.is("data", "requestsFailed")
          ? () => fail(500, "Requests are unavailable right now.")
          : ctx.is("data", "offline")
            ? offline
            : (request: MockRequest) =>
                paged(request, { items: [], page: 1, pageSize: 25, total: 0 }, requestsOf(ctx)),
      "GET /spaces/:id/invite-link": {
        spaceId,
        token: "spl_9f3kq2m8x1v7c4b6n0zr5t8w",
        uses: 3,
        createdAt: "2026-11-20T10:00:00.000Z",
      },
      "POST /space-members": ctx.is("state", "adding")
        ? pending
        : ctx.is("state", "addFailed")
          ? () => after(500, fail("ConflictError", "They are already in this space."))
          : async () => after(500, (await recorded<MemberPage>(membersKey)).items[0]),
      "DELETE /space-members/:id": ctx.is("state", "removeFailed")
        ? () => after(500, fail("ForbiddenError", "Only space admins can remove members."))
        : async () => after(500, (await recorded<MemberPage>(membersKey)).items[0]),
      "POST /space-join-requests/:id/approve": ctx.is("state", "approving")
        ? pending
        : () => after(500, { ...requestsOf(ctx)[0], status: "approved" }),
      "POST /space-join-requests/:id/decline": () =>
        after(500, fail("NotFoundError", "That request was already answered by someone else.")),
    }
  },
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle") return
    const search = tabOf(ctx) === "requests" ? "Search requests" : "Search members"
    await play.find(`input[aria-label="${search}"]`, 10_000)
    if (state === "search") return play.type("qa-m", `input[aria-label="${search}"]`)
    if (state === "noMatch" || state === "requestSearch")
      return play.type("nobody is called this", `input[aria-label="${search}"]`)
    if (state === "approving" || state === "approved") {
      await clickWhere(play, "[data-slot=table-row] button", "Approve")
      if (state === "approved") await holdToast(play)
      return
    }
    if (state === "declineFailed") {
      await clickWhere(play, "[data-slot=table-row] button", "Decline")
      return holdToast(play)
    }
    if (state === "filter" || state === "filterNone") {
      await play.click('[aria-label^="Filter members"]')
      if (state === "filter") return
      const sub = await play.find("[data-slot=dropdown-menu-sub-trigger]")
      await play.wait(300)
      await play.focus(sub)
      await play.press("ArrowRight")
      await play.find("[data-slot=dropdown-menu-sub-content]", 1500).catch(async () => {
        await play.hover(sub)
        await play.click(sub)
      })
      await play.wait(300)
      await clickWhere(play, "[data-slot=dropdown-menu-sub-content] [role=menuitemcheckbox]", "Admin")
      return play.press("Escape")
    }
    if (state === "invite") return clickWhere(play, "button", "Invite link")
    if (state.startsWith("add")) {
      await clickWhere(play, "button", "Add members")
      if (state === "add") return
      if (state === "addSearch") {
        await play.find("[data-slot=command-input]")
        return play.type("nobody is called this", "[data-slot=command-input]")
      }
      await pickCandidates(play, state === "added" ? ["Sofia Alvarez"] : ["Sofia Alvarez", "qa-aiko@example.com"])
      if (state === "addPicked") return
      await clickWhere(play, "[data-slot=dialog-footer] button", state === "added" ? "Add member" : "Add 2 members")
      if (state !== "adding") await holdToast(play)
      return
    }
    await clickWhere(play, "[data-slot=table-row] button", `${ctx.text("name")} actions`)
    if (state === "menu") return
    await chooseInMenu(play, "Remove")
    if (state === "remove") return
    await play.find("[data-dialog=confirm]")
    await play.click("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type")
    await holdToast(play)
  },
})
