import type { SessionInfo } from "@ren/client"
import { useState } from "react"
import { SearchDialog } from "../../../../src/components/search-dialog.js"
import { account } from "../../kit/account.js"
import { fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { many, paged, shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"
import { spacesOf } from "./mock.js"

const chatList = "GET /sessions?createdBy=usr_01M8A7MYNSJVW4BMJ39W6H0WHC&origin=chat&page=1&pageSize=30"

interface SessionPage {
  items: SessionInfo[]
  page: number
  pageSize: number
  total: number
}

function Search() {
  const [open, setOpen] = useState(true)
  return <SearchDialog open={open} onOpenChange={setOpen} />
}

export default story({
  title: "Search",
  section: "Shell",
  description:
    "The command palette (SearchDialog) that opens from the sidebar's search button or Ctrl+K: actions and your eight most recent chats before you type; then chats from GET /sessions?search, spaces from GET /spaces, every action and the settings pages you may open.",
  source: ["packages/app/src/components/search-dialog.tsx"],
  dropped:
    "A failed search: the query keeps the previous results (keepPreviousData) or shows nothing, so it looks like 'Nothing matches'. Running an action navigates away (each page has its own story).",
  overlay: true,
  width: 1024,
  height: 720,
  controls: {
    state: control.state([
      { value: "open", label: "Open, nothing typed" },
      { value: "typed", label: "Typed 'e': chats, spaces, actions, settings" },
      { value: "searching", label: "Typed, chat search still loading" },
      { value: "no-match", label: "Typed, nothing matches ('@@@@')" },
      {
        value: "id-match",
        label: "Typed 'zzzz': spaces still match",
        note: "Each space row's search value includes its id, so letters that happen to appear in the id in order match: 'zzzz' lists three spaces instead of 'Nothing matches'.",
      },
    ]),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Recent chats still loading" },
      { value: "empty", label: "No chats yet" },
      { value: "failed", label: "Recent chats failed: no Recent group" },
    ]),
    account: control.account([
      { value: "admin", label: "Admin: every settings page" },
      { value: "member", label: "Member: no admin pages" },
    ]),
    chats: control.quantity("Chats", 14, [0, 1, 8, 60]),
    spaces: control.quantity("Joined spaces", 6, [1, 6, 40]),
    title: control.text("Chat title (every second)", "", { help: "Empty: the recorded titles." }),
    space: control.text("Space name (third)", "Engineering"),
  },
  presets: [
    {
      label: "Long titles and space names",
      values: { title: text.sentences, space: text.unbreakable, state: "typed" },
      note: "Long titles truncate; the space name next to the time is capped and truncates too.",
    },
    { label: "Right-to-left", values: { title: shape.rtl, space: shape.mixed } },
    { label: "Member searching", values: { account: "member", state: "typed" } },
  ],
  api: (ctx) => ({
    ...(ctx.is("account", "member") ? account.member : {}),
    "GET /spaces": () => spacesOf({ joined: ctx.number("spaces"), name: ctx.text("space") }),
    "GET /sessions": async (request: MockRequest) => {
      const needle = request.query.get("search")
      if (needle && ctx.is("state", "searching")) return pending
      if (!needle && ctx.is("data", "loading")) return pending
      if (!needle && ctx.is("data", "failed")) return fail(500, "Chats are unavailable right now.")
      const body = await recorded<SessionPage>(chatList)
      const count = ctx.is("data", "empty") ? 0 : ctx.number("chats")
      const items = many(body.items, count).map((chat, index) =>
        ctx.text("title") && index % 2 === 0 ? { ...chat, title: ctx.text("title") } : chat,
      )
      const found = needle
        ? items.filter((chat) => (chat.title ?? "New chat").toLowerCase().includes(needle.toLowerCase()))
        : items
      return paged(request, body, found)
    },
  }),
  render: () => <Search />,
  play: async (ctx, play) => {
    if (ctx.is("state", "open")) return
    const input = await play.find("[data-slot=command-input]")
    await play.type(ctx.is("state", "no-match") ? "@@@@" : ctx.is("state", "id-match") ? "zzzz" : "e", input)
    await play.wait(400)
  },
})
