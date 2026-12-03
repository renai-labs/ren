import { useState } from "react"
import { Drive } from "@ren/schema/drive"
import { DriveSpace } from "../../../../src/components/drive-file.js"
import { MarkdownEditor, type Attached, type Upload } from "../../../../src/components/markdown-editor.js"
import { fail, pending, type MockRequest } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { documents, driveLink, screenshots } from "./assets.js"

const engineering = "spc_01M8BC4QA84ZWS2AFJ95WW89GK"

const description = `## Context

The brain socket reports **open** after a laptop wakes, while the tunnel behind it is gone. The first message is flushed into nothing.

## Plan

1. Ping on \`visibilitychange\` and fail after 2 s
2. Resend anything not acknowledged
3. Show *Reconnecting…* in the composer

See [the PR](https://github.com/renai-labs/ren/pull/663).`

const checklist = `## Rollout

- [x] Ship the heartbeat behind a flag
- [ ] Turn it on for the Engineering space
- [ ] Remove the flag

| Platform | Drops the first message | Fixed in |
| --- | --- | --- |
| macOS | yes | 0.19.2 |
| Windows | yes | 0.19.2 |
| Linux | no | — |`

const everything = () => `# Heartbeat for the brain socket

A paragraph with **bold**, *italics*, \`inline code\` and [a link](https://linear.app/ren/issue/REN-412).

### Notes

> The socket's open state says nothing about the tunnel.

- One
  - Nested
- Two

\`\`\`ts
const heartbeat = Schedule.spaced("15 seconds")
\`\`\`

---

The spec is in the drive: [heartbeat-spec.md](${Drive.spaceLink("architecture/heartbeat-spec.md")}).

![reconnect-state.png](${Drive.spaceLink("tasks/REN-412/reconnect-state.png")})

[reconnect-after-sleep.webm](${documents.webm()})`

const valueOf = (ctx: Ctx) => {
  const content = ctx.is("data", "loaded") ? ctx.get("content") : "everything"
  if (content === "description") return description
  if (content === "checklist") return checklist
  if (content === "everything") return everything()
  if (content === "paragraph") return ctx.text("paragraph")
  return ""
}

const upload: Upload = (files) =>
  new Promise<ReadonlyArray<Attached | undefined>>((resolve) =>
    setTimeout(
      () =>
        resolve(
          files.map((file) => ({
            name: file.name,
            link: Drive.spaceLink(`tasks/REN-412/${file.name}`),
            image: file.type.startsWith("image/"),
          })),
        ),
      600,
    ),
  )

function Editor(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const [value, setValue] = useState(() => valueOf(ctx))
  return (
    <DriveSpace value={engineering}>
      <div className="flex flex-col">
        <MarkdownEditor
          value={value}
          label="Task description"
          placeholder={ctx.text("placeholder")}
          editable={ctx.is("account", "editor")}
          media={ctx.is("uploads", "yes") ? upload : undefined}
          onChange={() => undefined}
          onCommit={setValue}
        />
      </div>
    </DriveSpace>
  )
}

const pasteImage = async (play: Play, uploads: boolean) => {
  const editor = await play.find('[aria-label="Task description"]')
  editor.focus()
  const response = await fetch(screenshots.review())
  const file = new File([await response.blob()], "reconnect-state.png", { type: "image/png" })
  const data = new DataTransfer()
  data.items.add(file)
  editor.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
  if (uploads) await play.find("[data-node-view-wrapper] img", 4000)
}

export default story({
  title: "Markdown editor",
  section: "App components",
  description:
    "The in-place Markdown editor (Tiptap) of a task's description, the new task dialog and comments: it edits like Linear, saves when it loses focus, opens a link field on Ctrl+K, uploads pasted or dropped files to the space's drive, and draws drive images and video links inline. Its value comes from the caller; drive images load their signed link from /drive/file.",
  source: ["packages/app/src/components/markdown-editor.tsx"],
  dropped:
    "The footer (the caller's attach button: New task dialog story). A failed upload inserts nothing (the caller's upload shows its own toast). Escape restoring the saved value is a keyboard action with no state of its own.",
  width: 720,
  controls: {
    content: control.select(
      "Content",
      [
        { value: "description", label: "Task description (headings, list, link)" },
        { value: "checklist", label: "Checklist and table" },
        { value: "everything", label: "Every block (quote, code, rule, drive file, drive image, video)" },
        { value: "paragraph", label: "One paragraph (edit the text)" },
        { value: "empty", label: "Empty (placeholder)" },
      ],
      "description",
    ),
    account: control.account([
      { value: "editor", label: "Can edit" },
      { value: "reader", label: "Read-only" },
    ]),
    uploads: control.feature("Uploads", [
      { value: "yes", label: "Pasted and dropped files upload" },
      { value: "no", label: "No uploads (paste inserts text only)" },
    ]),
    data: control.data(
      [
        { value: "loaded", label: "Drive image loaded" },
        { value: "loading", label: "Drive image link loading" },
        { value: "failed", label: "Drive image link failed" },
      ],
      "loaded",
      { label: "Drive image", help: "Loading and failed show the Every block content, whose drive image waits for its link." },
    ),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "editing", label: "Editing (focused, typed)" },
      { value: "link", label: "Link field open (Ctrl+K)" },
      { value: "linkTyped", label: "Link field with an address" },
      { value: "paste", label: "Image pasted (uploaded, then inserted)" },
    ]),
    placeholder: control.text("Placeholder", "Add a description…"),
    paragraph: control.text("Paragraph", text.paragraph, { multiline: true, when: { content: ["paragraph"] } }),
  },
  presets: [
    { label: "Empty, editing", values: { content: "empty", state: "editing" } },
    { label: "Read-only checklist", values: { content: "checklist", account: "reader" } },
    { label: "Unbreakable, narrow", values: { content: "paragraph", paragraph: `${text.unbreakable} ${text.url}` }, width: 360 },
    { label: "Right-to-left", values: { content: "paragraph", paragraph: shape.mixed, placeholder: shape.rtl } },
    { label: "Long placeholder, narrow", values: { content: "empty", placeholder: text.sentences }, width: 360 },
  ],
  api: (ctx) => ({
    "GET /drive/file": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? fail("NotFoundError", "The file is not in the drive.")
        : (request: MockRequest) =>
            driveLink((request.query.get("path") ?? "").endsWith(".png") ? screenshots.review() : documents.pdf()),
  }),
  render: (ctx) => <Editor ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "idle" || ctx.is("account", "reader")) return
    if (state === "paste") return pasteImage(play, ctx.is("uploads", "yes"))
    const editor = await play.find('[aria-label="Task description"]')
    await play.focus(editor)
    if (state === "editing") return play.type(" Also log the reconnect time.")
    await play.press("Control+k")
    if (state === "linkTyped") await play.type("https://github.com/renai-labs/ren/pull/663", '[aria-label="Link address"]')
  },
})
