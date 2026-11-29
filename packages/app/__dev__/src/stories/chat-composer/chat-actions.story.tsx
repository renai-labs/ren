import type { PullRequestInfo, SessionLinksInfo } from "@ren/client"
import { Session } from "@ren/schema/session"
import { ChatActions } from "../../../../src/features/session/chat-actions.js"
import { after, fail, offline, pending } from "../../kit/mock/fetch.js"
import { text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { holdToast } from "../tasks/task-shape.js"
import { chats } from "../chat-transcript/chat.js"

const taskSamples = [
  {
    id: "tsk_01M8BCEH2A7B5BV70VJG9JJAGV",
    identifier: "EXAMPLE-85",
    title: "Return Retry-After on 429 and document it",
  },
  { id: "tsk_01M8BCEH1KQQ5RPXFFW5G05ER8", identifier: "EXAMPLE-84", title: "Token bucket per organization in Redis" },
  {
    id: "tsk_01M8BCEGY933WER4GF2BTY5HKF",
    identifier: "EXAMPLE-80",
    title: "Call with Acme's platform team to verify a push",
  },
] as const

const pullSamples = [
  {
    url: "https://github.com/renai-labs/ren/pull/1184",
    number: 1184,
    title: "Retry webhook deliveries with backoff",
    state: "open",
  },
  { url: "https://github.com/renai-labs/ren/pull/1201", number: 1201, title: "Slugify with tests", state: "merged" },
  { url: "https://github.com/renai-labs/billing/pull/77", number: 77, title: "Draft: usage export", state: "draft" },
  {
    url: "https://github.com/renai-labs/ren/pull/1150",
    number: 1150,
    title: "Drop the legacy webhook signer",
    state: "closed",
  },
] as const

const issueSamples = [
  { kind: "github_issue", url: "https://github.com/renai-labs/ren/issues/1171" },
  { kind: "linear_issue", url: "https://linear.app/ren/issue/ENG-412/brain-reconnect-loop" },
  { kind: "linear_issue", url: "https://linear.app/ren/project/brain-reliability" },
] as const

const threadSamples = [
  { provider: "slack", url: "https://example.slack.com/archives/C04ENG/p1732787400123456", place: "" },
  { provider: "linear", url: "https://linear.app/ren/issue/ENG-412#comment-9", place: null },
  { provider: "github", url: "https://github.com/renai-labs/ren/pull/1184#issuecomment-1", place: "renai-labs/ren" },
] as const

const nth = <Item,>(items: ReadonlyArray<Item>, index: number) => items[index % items.length]!

const copyOf = (index: number, size: number) => (index < size ? "" : `?copy=${index}`)

function linksOf(ctx: Ctx): SessionLinksInfo {
  if (ctx.is("links", "none")) return { tasks: [], pullRequests: [], issues: [], threads: [] }
  const count = ctx.number("count")
  const indexes = Array.from({ length: count }, (_unused, index) => index)
  return {
    tasks: indexes.map((index) => {
      const task = nth(taskSamples, index)
      const copy = index >= taskSamples.length
      return {
        id: copy ? `${task.id.slice(0, -3)}${String(index).padStart(3, "0")}` : task.id,
        identifier: copy ? `EXAMPLE-${index + 1}` : task.identifier,
        title: index === 0 ? ctx.text("taskTitle") : task.title,
        status: "in_progress",
      }
    }),
    pullRequests: indexes.map((index) => {
      const pull = nth(pullSamples, index)
      return {
        url: `${pull.url}${copyOf(index, pullSamples.length)}`,
        number: pull.number + (index < pullSamples.length ? 0 : index),
      }
    }),
    issues: indexes.map((index) => {
      const issue = nth(issueSamples, index)
      return { kind: issue.kind, url: `${issue.url}${copyOf(index, issueSamples.length)}` }
    }),
    threads: indexes.map((index) => {
      const thread = nth(threadSamples, index)
      return {
        provider: thread.provider,
        url: `${thread.url}${copyOf(index, threadSamples.length)}`,
        place: thread.provider === "slack" ? ctx.text("place") : thread.place,
      }
    }),
  }
}

const pullsOf = (links: SessionLinksInfo): PullRequestInfo[] =>
  links.pullRequests.map((pull, index) => {
    const sample = pullSamples[index % pullSamples.length]!
    return { url: pull.url, number: pull.number, title: sample.title, state: sample.state }
  })

export default story({
  title: "Chat actions menu",
  section: "Chat",
  description:
    "The ⋯ button in the chat page's header bar: what the chat is linked to (tasks, pull requests, issues, Slack, Linear and GitHub threads, from GET /sessions/:id/links and the pull requests' state from GET /sessions/:id/pull-requests, refreshed each time it opens), Rename chat, Copy link and Archive chat with its confirmation.",
  source: ["packages/app/src/features/session/chat-actions.tsx"],
  dropped:
    "Account: the menu reads no role; Rename is offered when the chat page says the viewer can rename (the Rename control), and a subagent gets no Archive (the Archive control). Quantity per link kind is one axis (each kind gets the same count).",
  overlay: true,
  width: 720,
  height: 720,
  controls: {
    links: control.data(
      [
        { value: "typical", label: "Linked to tasks, PRs, issues and threads" },
        { value: "none", label: "No links" },
      ],
      "typical",
      { label: "Links" },
    ),
    pulls: control.data(
      [
        { value: "loaded", label: "Pull request state loaded" },
        { value: "loading", label: "Pull request state loading (repository names, plain icon)" },
        { value: "failed", label: "Pull request state failed (same fallback)" },
      ],
      "loaded",
      { label: "Pull requests", when: { links: ["typical"] } },
    ),
    linksFailed: control.data(
      [
        { value: "loaded", label: "Links loaded" },
        { value: "failed", label: "Links failed (menu shows no links)" },
        { value: "offline", label: "Offline (menu shows no links)" },
      ],
      "loaded",
      { label: "Links request" },
    ),
    rename: control.boolean("Rename chat offered", true),
    archive: control.boolean("Archive chat offered", true, { help: "Off for a subagent." }),
    clipboard: control.feature(
      "Clipboard",
      [
        { value: "available", label: "Available" },
        { value: "missing", label: "Host has no clipboard (no Copy link)" },
        { value: "denied", label: "Write fails" },
      ],
      "available",
    ),
    state: control.state(
      [
        { value: "open", label: "Menu open" },
        { value: "closed", label: "Closed" },
        { value: "archive", label: "Archive: confirmation" },
        { value: "archiving", label: "Archive: working" },
        { value: "archiveFailed", label: "Archive: failed (stays open)" },
        { value: "copied", label: "Copy link: toast" },
      ],
      "open",
    ),
    count: control.quantity("Links of each kind", 2, [1, 2, 3, 12]),
    taskTitle: control.text("Task title", taskSamples[0].title),
    place: control.text("Slack channel", "eng-incidents"),
    chatTitle: control.text("Chat title", "Slugify with tests"),
  },
  presets: [
    { label: "Only actions (nothing linked)", values: { links: "none" } },
    {
      label: "Long task title and channel",
      values: { taskTitle: text.sentences, place: text.identifier, count: 1 },
    },
    { label: "Archive a chat with a long title", values: { state: "archive", chatTitle: text.sentences } },
    { label: "Subagent (no rename, no archive)", values: { rename: false, archive: false } },
  ],
  platform: (ctx) =>
    ctx.is("clipboard", "missing")
      ? { writeClipboardText: undefined }
      : ctx.is("clipboard", "denied")
        ? { writeClipboardText: () => Promise.reject(new Error("The browser blocked clipboard access.")) }
        : {},
  api: (ctx) => {
    const links = linksOf(ctx)
    return {
      "GET /sessions/:id/links": ctx.is("linksFailed", "failed")
        ? () => fail(500, "Links are unavailable right now.")
        : ctx.is("linksFailed", "offline")
          ? offline
          : links,
      "GET /sessions/:id/pull-requests": ctx.is("pulls", "loading")
        ? pending
        : ctx.is("pulls", "failed")
          ? () => fail(500, "GitHub is unavailable.")
          : pullsOf(links),
    }
  },
  render: (ctx) => (
    <div className="flex justify-end p-3">
      <ChatActions
        sessionId={Session.ID.make(chats.slugify.id)}
        archive={
          ctx.on("archive")
            ? {
                title: ctx.text("chatTitle"),
                onArchive: () =>
                  ctx.is("state", "archiving")
                    ? new Promise(() => undefined)
                    : ctx.is("state", "archiveFailed")
                      ? Promise.reject(new Error("The chat is still running."))
                      : after(400, {}),
              }
            : undefined
        }
        onRename={ctx.on("rename") ? () => undefined : undefined}
      />
    </div>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "closed")) return
    await play.click('[aria-label="Chat actions"]')
    await play.find("[role=menu]")
    await play.wait(300)
    if (ctx.is("state", "open")) return
    if (ctx.is("state", "copied")) {
      if (ctx.is("clipboard", "missing")) return
      await play.click("text=Copy link")
      await holdToast(play)
      return
    }
    if (!ctx.on("archive")) return
    await play.click("text=Archive chat")
    if (ctx.is("state", "archive")) return
    await play.find("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type")
    await play.wait(200)
    await play.click("[data-dialog=confirm] [data-slot=dialog-footer] button:last-of-type")
  },
})
