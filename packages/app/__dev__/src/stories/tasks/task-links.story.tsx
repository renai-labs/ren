import type { PullRequestInfo, TaskLinkInfo } from "@ren/client"
import { useState } from "react"
import { LinkChip, TaskLinkSections } from "../../../../src/features/tasks/task-links.js"
import type { Play } from "../../kit/play.js"
import { text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { linksOf } from "./task-shape.js"

const pullOf = (ctx: Ctx, link: TaskLinkInfo): PullRequestInfo => {
  const known = !ctx.is("pull", "unknown")
  return {
    url: link.url,
    number: Number(link.url.split("/").at(-1)?.split("?")[0] ?? 0),
    title: known ? ctx.text("pullTitle") : null,
    state: known ? ctx.get<NonNullable<PullRequestInfo["state"]>>("pull") : null,
  }
}

function Sections(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const [links, setLinks] = useState(() =>
    linksOf(
      ctx.is("state", "full")
        ? 32
        : ctx.is("state", "duplicate")
          ? Math.max(1, ctx.number("links"))
          : ctx.number("links"),
    ),
  )
  const pulls = ctx.is("pull", "loading")
    ? undefined
    : links.filter((link) => link.kind === "github_pr").map((link) => pullOf(ctx, link))
  return (
    <aside className="flex w-64 flex-col gap-6">
      <TaskLinkSections
        links={links}
        pullRequests={pulls}
        edit={
          ctx.is("account", "editor")
            ? {
                onAdd: (url) =>
                  setLinks((current) => [
                    ...current,
                    { id: `tlk_01M8BCE9PGZX6RZZVSP77R8${String(current.length).padStart(3, "0")}`, kind: "url", url },
                  ]),
                onRemove: (link) => setLinks((current) => current.filter((each) => each.id !== link.id)),
              }
            : undefined
        }
      />
    </aside>
  )
}

const typeLink = async (play: Play, value: string) => {
  const input = await play.find('input[type="url"]')
  await play.type(value, input)
}

export default story({
  title: "Task links",
  section: "Tasks",
  description:
    "The Links section of the task page's side column: pull requests, GitHub and Linear issues, Slack threads and plain links, each with its mark, and an Add link popover that recognises what was pasted. The links come from the task; pull request titles and states from a separate request.",
  source: ["packages/app/src/features/tasks/task-links.tsx"],
  dropped:
    "Saving: adding or removing a link calls the task page's update, which is not awaited here, so there is no busy state in this section (the change shows after the task refetches).",
  width: 320,
  controls: {
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "remove", label: "Remove button shown (keyboard focus)" },
      { value: "add", label: "Add link open" },
      { value: "detected", label: "Add link, a link typed (kind detected)" },
      { value: "empty", label: "Add link, submitted empty" },
      { value: "invalid", label: "Add link, not a web link" },
      { value: "duplicate", label: "Add link, already linked" },
      { value: "full", label: "Add link, 32 links already (the most a task has)" },
    ]),
    account: control.account(
      [
        { value: "editor", label: "Can change the task" },
        { value: "reader", label: "Cannot change the task (read-only)" },
      ],
      "editor",
      { help: "Read-only with no links: the whole section is hidden." },
    ),
    pull: control.data(
      [
        { value: "open", label: "Pull request open" },
        { value: "draft", label: "Pull request draft" },
        { value: "merged", label: "Pull request merged" },
        { value: "closed", label: "Pull request closed" },
        { value: "unknown", label: "GitHub could not be read (no title or state)" },
        { value: "loading", label: "Pull requests still loading" },
      ],
      "open",
      { label: "Pull requests" },
    ),
    links: control.quantity("Links", 5, [0, 1, 2, 5, 12, 32]),
    pullTitle: control.text("Pull request title", "Queue sends until the socket answers a ping after wake"),
    typed: control.text("Typed link", "https://linear.app/ren/issue/ENG-433/socket-heartbeat", {
      when: { state: ["detected"] },
    }),
  },
  presets: [
    { label: "No links, can add", values: { links: 0 } },
    {
      label: "Long pull request title",
      values: { pullTitle: text.sentences, links: 1 },
      note: "Truncates on one line; the full URL is in the title tooltip.",
    },
    { label: "Typed a long URL", values: { state: "detected", typed: text.url } },
  ],
  render: (ctx) => <Sections ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle" || ctx.is("account", "reader")) return
    if (state === "remove") return play.focus('[aria-label^="Remove "]')
    await play.click("text=Add link")
    if (state === "add") return
    if (state === "detected") return typeLink(play, ctx.text("typed"))
    if (state === "invalid") await typeLink(play, "linear.app/ren/issue/ENG-433")
    if (state === "duplicate") await typeLink(play, "https://github.com/renai-labs/ren/pull/1184")
    if (state === "full") await typeLink(play, "https://docs.example.com/runbooks/new-page")
    await play.click('[data-slot=popover-content] button[type="submit"]')
  },
})

export const Chip = story({
  title: "Task link chip",
  section: "Tasks",
  description:
    "The compact link on a board card: the first pull request of the task, or its first link, as a mark and a short label (#1184, ENG-412, Slack, a host).",
  source: ["packages/app/src/features/tasks/task-links.tsx"],
  dropped:
    "Data and Account: LinkChip takes one link. Pull request state is not passed to it, so its mark is always neutral.",
  controls: {
    kind: control.select(
      "Kind",
      [
        { value: "0", label: "GitHub pull request" },
        { value: "1", label: "Linear issue" },
        { value: "2", label: "GitHub issue" },
        { value: "3", label: "Slack thread" },
        { value: "4", label: "Any link" },
      ],
      "0",
    ),
    url: control.text("Custom URL (replaces the kind's URL)", ""),
  },
  presets: [
    { label: "Long plain link", values: { kind: "4", url: text.url }, note: "Truncates at 112px." },
    { label: "Not a URL", values: { kind: "4", url: text.unbreakable } },
  ],
  render: (ctx) => {
    const link = linksOf(5)[Number(ctx.get("kind"))]!
    return <LinkChip link={ctx.text("url") ? { ...link, url: ctx.text("url") } : link} />
  },
})
