import { Markdown } from "../../../../src/components/markdown.js"
import { MarkdownScroll } from "../../../../src/components/markdown-link.js"
import { useMentionedApps } from "../../../../src/lib/use-app.js"
import { appBySlug, missingImage, screenshots, documents } from "./assets.js"
import { fail } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import type { Play } from "../../kit/play.js"

const chats = ["ses_01M8ABC6VYCBRPAQBEFG9ZZ0D7", "ses_01M8BEHYK7K898QET03YXT23GB", "ses_01M8BD3PYSGQ42B0NVHZTMYG23"]
const task = "tsk_01M8BCE9P8B2MGYB8YW39R1WY6"

const reply = `## Heartbeat for the brain socket

The socket reports **open** while the tunnel behind it is gone, so the outbox flushes into nothing. I changed three things:

1. A ping every 15 s on \`visibilitychange\`, failing after 2 s.
2. A resend of anything not acknowledged within two seconds.
3. A *Reconnecting…* state in the composer while it happens.

| File | Change |
| --- | --- |
| \`packages/chat/src/socket.ts\` | heartbeat and resend |
| \`packages/app/src/features/session/prompt-input.tsx\` | reconnecting state |

\`\`\`ts
const heartbeat = Schedule.spaced("15 seconds").pipe(Schedule.intersect(Schedule.recurs(3)))
\`\`\`

See [PR #663](https://github.com/renai-labs/ren/pull/663) and [REN-412](https://linear.app/ren/issue/REN-412) for the review.`

const lists = `### Rollout

- Ship the heartbeat behind a flag
  - Engineering space first
  - Then every space
- Remove the flag after a week

1. Merge the PR
2. Watch the reconnect metric
3. Close the task

- [x] Heartbeat on \`visibilitychange\`
- [ ] Resend unacknowledged messages
- [ ] Reconnecting state in the composer

> The first message after sleep is the one people notice. Fix that one first.

---

Last line, after a rule.`

const code = `Inline \`Schedule.spaced\`, a block in TypeScript, a shell session, one with no language and one long enough to scroll:

\`\`\`ts
export const heartbeat = (socket: Socket) =>
  Effect.gen(function* () {
    yield* socket.send({ type: "ping" })
    return yield* socket.pong.pipe(Effect.timeout("2 seconds"))
  })
\`\`\`

\`\`\`bash
bun run --filter @ren/chat test socket.test.ts
\`\`\`

\`\`\`
plain text with no language, and a line that is much longer than the column so the block has to scroll sideways instead of wrapping ${text.url}
\`\`\`

\`\`\`json
${JSON.stringify(
  Object.fromEntries(Array.from({ length: 30 }, (_unused, index) => [`delivery_${index + 1}`, { status: index % 4 === 0 ? "failed" : "sent", attempts: (index % 3) + 1 }])),
  null,
  2,
)}
\`\`\``

const callouts = `> [!NOTE]
> The heartbeat runs only while the tab is visible.

> [!TIP]
> Press **Ctrl+K** to open the command palette.

> [!IMPORTANT]
> Every space needs its own GitHub connection.

> [!WARNING]
> Turning this off drops queued messages.

> [!CAUTION]
> Deleting the space deletes its drive for everyone.

\`★ Insight ─────────────────────────────────────\`
The socket's \`open\` state says nothing about the tunnel: only a round trip does.
\`─────────────────────────────────────────────────\`

> A plain quote, with no callout marker.`

const details = `## Findings

<details>
<summary>Why the first message is lost</summary>

The outbox flushes on \`open\`, which the browser reports before the tunnel is back.[^1]

</details>

<details>
<summary>${text.sentences}</summary>

Nothing else to add.

</details>

Jump to [the findings](#findings) or the [footnote](#user-content-fn-1).

[^1]: Seen on macOS and Windows after 10 minutes of sleep.`

const links = (appUrl: string) => `Links get the mark of where they go:

- [renai-labs/ren#663](https://github.com/renai-labs/ren/pull/663), [REN-412](https://linear.app/ren/issue/REN-412), [#eng-alerts](https://ren-team.slack.com/archives/C04), [Launch plan](https://www.notion.so/ren/launch-plan), [Q1 budget](https://docs.google.com/spreadsheets/d/1abc)
- A task: [Retry webhook deliveries](${appUrl}/tasks/${task}), and a page of Ren: [Settings](${appUrl}/settings/members)
- A public site: [Effect docs](https://effect.website/docs), a private host: [staging](http://10.0.4.12:3000/health), and [mail](mailto:priya.raman@example.com)
- A bare URL: https://vitejs.dev/guide/ and a long one: ${text.url}
- A long word link: [${text.identifier}](https://github.com/renai-labs/ren/actions/runs/1204)`

const mentions = `Mentions of what the composer sent: [planner](#ren-mention:agent:planner), [reviewer](#ren-mention:ren-agent:reviewer), [deploy-checklist](#ren-mention:skill:deploy-checklist), [renai-labs/ren](#ren-mention:repository:renai-labs%2Fren).

Apps: @github opened the PR, @linear has the issue and @figma has the mock. A name that is no app stays text: @ren-bot.

Chats: \`${chats[0]}\`, ${chats[1]} and a chat that is gone: \`ses_01M8BEHYK7K898QET03YXT23GC\`.`

const gallery = (count: number) => {
  const shots = [screenshots.review(), screenshots.catalog(), screenshots.flow(), screenshots.table()]
  const names = ["task-review.png", "app-catalog.png", "factory-flow.png", "chat-table.png"]
  return Array.from(
    { length: count },
    (_unused, index) => `![${names[index % names.length]}](${shots[index % shots.length]})`,
  ).join("\n")
}

const images = (count: number) => `One screenshot on its own line opens in the viewer:

![Task review](${screenshots.review()})

${count === 0 ? "" : `A gallery (one image per line):\n\n${gallery(count)}`}

An image inside a sentence ![inline](${screenshots.catalog()}) stays inline, and one that fails to load shows its alt text: ![export-timing.png](${missingImage()})`

const video = () => `The recording of the reconnect:

[reconnect-after-sleep.webm](${documents.webm()})

And a link to a video inside a sentence stays a link: [clip](${documents.webm()}).`

const mermaid = `\`\`\`mermaid
flowchart LR
  Sleep[Laptop sleeps] --> Wake[Wakes]
  Wake --> Open{Socket open?}
  Open -- yes --> Ping[Ping]
  Ping -- pong --> Flush[Flush outbox]
  Ping -- timeout --> Reconnect[Reconnect]
  Reconnect --> Ping
\`\`\``

const brokenMermaid = `\`\`\`mermaid
flowchart LR
  Sleep[Laptop sleeps] --> --> Wake
  this is not a diagram
\`\`\``

const math = `The backoff after attempt $n$ is $t_n = 2^n \\cdot 250\\,\\text{ms}$, so three retries wait

$$
\\sum_{n=1}^{3} 2^n \\cdot 250 = 3500\\ \\text{ms}
$$`

const table = (rows: number, wide: boolean) => {
  const head = wide
    ? "| Delivery | Receiver | Status | Attempts | First try | Last response | Next retry |\n| --- | --- | --- | ---: | --- | --- | --- |"
    : "| Delivery | Status | Attempts |\n| --- | --- | ---: |"
  const body = Array.from({ length: rows }, (_unused, index) =>
    wide
      ? `| whd_${String(1204 + index).padStart(6, "0")} | https://hooks.slack.com/services/T04/B0${index} | ${index % 3 === 0 ? "failed" : "sent"} | ${(index % 3) + 1} | 2026-11-26 09:${String(index % 60).padStart(2, "0")} | ${index % 3 === 0 ? "502 Bad Gateway from the receiver" : "200 OK"} | ${index % 3 === 0 ? "in 4 min" : "—"} |`
      : `| whd_${String(1204 + index).padStart(6, "0")} | ${index % 3 === 0 ? "failed" : "sent"} | ${(index % 3) + 1} |`,
  )
  return `${head}\n${body.join("\n")}`
}

const prose = (ctx: Ctx) =>
  `## ${ctx.text("heading")}\n\n${ctx.text("paragraph")}\n\n**${ctx.text("heading")}** in bold, *in italics* and \`in code\`.`

const userText = `can you check why the first message after sleep is lost?
it happens on mac and windows, not linux
see https://github.com/renai-labs/ren/pull/663 and @github`

const forced: Readonly<Record<string, string>> = { detailsOpen: "details", imageOpen: "images" }

function bodyOf(ctx: Ctx) {
  const appUrl = window.location.origin
  const content = forced[ctx.get("state")] ?? ctx.get("content")
  if (content === "reply") return reply
  if (content === "prose") return prose(ctx)
  if (content === "lists") return lists
  if (content === "code") return code
  if (content === "table") return table(ctx.number("rows"), ctx.on("wide"))
  if (content === "callouts") return callouts
  if (content === "details") return details
  if (content === "links") return links(appUrl)
  if (content === "mentions") return mentions
  if (content === "images") return images(ctx.number("images"))
  if (content === "video") return video()
  if (content === "mermaid") return mermaid
  if (content === "brokenMermaid") return brokenMermaid
  if (content === "math") return math
  if (content === "user") return userText
  if (content === "streamingFence")
    return `Here is the patch so far:\n\n\`\`\`ts\nexport const heartbeat = (socket: Socket) =>\n  Effect.gen(function* () {`
  return ""
}

function Reply(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const body = bodyOf(ctx)
  const apps = useMentionedApps(body)
  return (
    <MarkdownScroll value={() => undefined}>
      <Markdown
          source={ctx.is("source", "user") ? "user" : undefined}
          streaming={ctx.on("streaming")}
          videos={ctx.on("videos")}
          apps={apps}
          className={ctx.is("place", "reply") ? "text-base leading-[1.7]" : "text-sm/6"}
        >
        {body}
      </Markdown>
    </MarkdownScroll>
  )
}

const contextMenu = async (play: Play, target: string) => {
  const element = await play.find(target)
  const box = element.getBoundingClientRect()
  element.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: box.left + 4,
      clientY: box.top + box.height / 2,
    }),
  )
  await play.wait(150)
}

export default story({
  title: "Markdown",
  section: "App components",
  description:
    "Every agent reply, user message, task comment, skill and file preview renders through this: Streamdown with Ren's code blocks, tables with a copy menu, callouts, details, links with the mark of where they go, mentions, chat chips, image galleries, video links, Mermaid and math. The text comes from the caller; links read MarkdownContext and a jump to an anchor goes through MarkdownScroll.",
  source: ["packages/app/src/components/markdown.tsx", "packages/app/src/components/markdown-link.tsx"],
  dropped:
    "Empty text (an empty block; callers skip it). Data and Account: it renders the text it is given (chat chips and app mentions read their own records). workspaceImage and fileReference: the caller draws them (Steps story, workspace images and inline files). Drive links and images are the Drive file story. Copy as rich text on select: a clipboard event, not a visible state.",
  width: 720,
  controls: {
    content: control.select(
      "Content",
      [
        { value: "reply", label: "Agent reply (heading, list, table, code, links)" },
        { value: "prose", label: "Heading and paragraph (edit the texts)" },
        { value: "lists", label: "Lists, checklist, quote, rule" },
        { value: "code", label: "Code blocks" },
        { value: "table", label: "Table" },
        { value: "callouts", label: "Callouts and insight" },
        { value: "details", label: "Details, anchors, footnote" },
        { value: "links", label: "Links (brands, task, Ren, favicon, private host)" },
        { value: "mentions", label: "Mentions, apps, chat chips" },
        { value: "images", label: "Images and gallery" },
        { value: "video", label: "Video link (needs Videos on)" },
        { value: "mermaid", label: "Mermaid diagram" },
        { value: "brokenMermaid", label: "Mermaid that does not parse" },
        { value: "math", label: "Math" },
        { value: "user", label: "A user's message (line breaks)" },
        { value: "streamingFence", label: "Code fence still streaming" },
      ],
      "reply",
    ),
    source: control.select(
      "Source",
      [
        { value: "agent", label: "Agent (raw HTML, animated)" },
        { value: "user", label: "User (line breaks kept, no HTML)" },
      ],
      "agent",
    ),
    streaming: control.boolean("Streaming", false, {
      help: "Words fade in, the table copy button hides, an open code fence cannot be copied, and links show a globe instead of a favicon.",
    }),
    videos: control.boolean("Videos", true, { help: "Off: a video link stays a link (task comments)." }),
    place: control.select(
      "Where",
      [
        { value: "reply", label: "Chat reply (reading size)" },
        { value: "panel", label: "Panel or card (small)" },
      ],
      "reply",
    ),
    clipboard: control.feature("Clipboard", [
      { value: "yes", label: "Host can copy" },
      { value: "no", label: "Host cannot copy (no table copy, link menu has Open only)" },
    ]),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "tableMenu", label: "Table copy menu open" },
      { value: "copied", label: "Code block copied (toast)" },
      { value: "linkTip", label: "Link hovered (address tooltip)" },
      { value: "linkMenu", label: "Link right-clicked (menu)" },
      { value: "detailsOpen", label: "Details open (shows the Details sample)" },
      { value: "imageOpen", label: "Image opened in the viewer (shows the Images sample)" },
    ]),
    heading: control.text("Heading", "Why the first message after sleep is lost", {
      when: { content: ["prose"] },
    }),
    paragraph: control.text("Paragraph", text.paragraph, { multiline: true, when: { content: ["prose"] } }),
    rows: control.quantity("Table rows", 6, [0, 1, 6, 40, 300], { when: { content: ["table"] } }),
    wide: control.boolean("Seven columns", false, { group: "Quantity", when: { content: ["table"] } }),
    images: control.quantity("Gallery images", 3, [0, 1, 2, 3, 12], { when: { content: ["images"] } }),
  },
  presets: [
    { label: "User message", values: { content: "user", source: "user" } },
    { label: "Streaming reply", values: { streaming: true } },
    {
      label: "Wide table, narrow",
      values: { content: "table", wide: true, rows: 12 },
      width: 360,
      note: "The table scrolls sideways inside its own box and fades at the edge; the page does not.",
    },
    { label: "Unbreakable heading, narrow", values: { content: "prose", heading: text.unbreakable, paragraph: text.url }, width: 320 },
    { label: "Right-to-left", values: { content: "prose", heading: shape.rtl, paragraph: shape.mixed } },
    { label: "CJK and emoji", values: { content: "prose", heading: shape.cjk, paragraph: `${shape.emoji} ${shape.emojiOnly} ${shape.diacritics}` } },
    { label: "Links, narrow", values: { content: "links" }, width: 360 },
  ],
  api: () => ({
    "GET /apps/:slug": appBySlug,
    "GET /sessions/ses_01M8BEHYK7K898QET03YXT23GC": fail("NotFoundError", "No chat with that id."),
  }),
  platform: (ctx) => (ctx.is("clipboard", "no") ? { writeClipboardText: undefined } : {}),
  render: (ctx) => <Reply ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle") return
    await play.find("[data-slot=markdown]")
    if (state === "tableMenu") return play.click('[aria-label="Copy table"]')
    if (state === "copied") return play.click("[data-slot=code-block-copy-button]")
    if (state === "linkTip") return play.hover("[data-slot=markdown] a[target=_blank]")
    if (state === "linkMenu") return contextMenu(play, "[data-slot=markdown] a[target=_blank]")
    if (state === "detailsOpen") return play.click("[data-slot=markdown] summary")
    if (state === "imageOpen") return play.click("[data-slot=markdown] [data-slot=image-trigger]")
  },
})
