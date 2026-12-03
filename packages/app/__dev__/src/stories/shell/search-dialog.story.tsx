import type { SessionInfo } from "@ren/client"
import { Search as SearchText } from "@ren/schema/search"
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
    "The command palette (SearchDialog) that opens from the sidebar's search button or Ctrl+K: actions and your eight most recent chats before you type; then chats from GET /sessions?search (a title or a message body), spaces from GET /spaces, every action and the settings pages you may open.",
  source: ["packages/app/src/components/search-dialog.tsx"],
  dropped: "Running an action navigates away (each page has its own story).",
  overlay: true,
  width: 1024,
  height: 720,
  controls: {
    state: control.state([
      { value: "open", label: "Open, nothing typed" },
      { value: "typed", label: "Typed 'e': chats, spaces, actions, settings" },
      { value: "searching", label: "Typed, first chat search still loading" },
      { value: "refetching", label: "Typed again, previous chats still on screen" },
      { value: "no-match", label: "Typed, nothing matches ('@@@@')" },
      {
        value: "body-match",
        label: "Typed 'deploy': only a message body matches",
        note: "The server matches a chat's title or its message text. No title contains 'deploy', so these rows stay only because the matched word is a keyword.",
      },
      {
        value: "id-match",
        label: "Typed 'zzzz': ids do not match",
        note: "A row's value is its id, but the id is not part of the match text, so 'zzzz' shows 'Nothing matches' instead of three spaces.",
      },
    ]),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Recent chats still loading" },
      { value: "empty", label: "No chats yet" },
      {
        value: "failed",
        label: "Chats failed: a failure row, not 'Nothing matches'",
        note: "With a query the search request fails too; spaces, actions and settings still match, and the failure row sits above them.",
      },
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
    {
      label: "Search failed, spaces still match",
      values: { state: "typed", data: "failed" },
      note: "A failure row replaces the chats; the spaces, actions and settings that match 'e' still show.",
    },
    {
      label: "Only a message body matches",
      values: { state: "body-match" },
      note: "No title contains 'deploy'; the chats stay because the server matched their message text.",
    },
  ],
  api: (ctx) => {
    let searches = 0
    return {
      ...(ctx.is("account", "member") ? account.member : {}),
      "GET /spaces": () => spacesOf({ joined: ctx.number("spaces"), name: ctx.text("space") }),
      "GET /sessions": async (request: MockRequest) => {
        const needle = request.query.get("search")
        if (needle) {
          searches += 1
          if (ctx.is("state", "searching") && searches === 1) return pending
          if (ctx.is("state", "refetching") && searches > 1) return pending
          if (ctx.is("data", "failed")) return fail(500, "Chats are unavailable right now.")
        }
        if (!needle && ctx.is("data", "loading")) return pending
        if (!needle && ctx.is("data", "failed")) return fail(500, "Chats are unavailable right now.")
        const body = await recorded<SessionPage>(chatList)
        const count = ctx.is("data", "empty") ? 0 : ctx.number("chats")
        const items = many(body.items, count).map((chat, index) =>
          ctx.text("title") && index % 2 === 0 ? { ...chat, title: ctx.text("title") } : chat,
        )
        const found = needle
          ? items.filter((chat, index) =>
              SearchText.matches(
                needle,
                chat.title ?? "",
                index % 3 === 0
                  ? "Deploy the webhook retry worker after the first failure."
                  : "Review the launch plan.",
              ),
            )
          : items
        return paged(request, body, found)
      },
    }
  },
  render: () => <Search />,
  play: async (ctx, play) => {
    const input = await play.find("[data-slot=command-input]")
    if (ctx.is("state", "open")) {
      await play.wait(400)
      return
    }
    if (ctx.is("state", "refetching")) {
      await play.type("e", input)
      await play.wait(400)
      await play.type("w", input)
      await play.wait(400)
      return
    }
    const typed = ctx.is("state", "no-match")
      ? "@@@@"
      : ctx.is("state", "id-match")
        ? "zzzz"
        : ctx.is("state", "body-match")
          ? "deploy"
          : "e"
    await play.type(typed, input)
    await play.wait(400)
  },
})
