import { SessionMessage } from "@ren/schema/session/message"
import { QueuedMessages } from "../../../../src/features/session/queued-messages.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const follow = [
  "Also add a test for titles that are only emoji",
  "Use the task identifier in uppercase in the PR title",
  "Then open a draft pull request",
  "Ping Priya when it is ready for review",
  "Keep the 40-character limit",
]

export default story({
  title: "Queued messages",
  section: "Chat",
  description:
    "The messages a person sent while Ren was working, waiting above the composer to be read after the current turn. They come from the chat's inbox (Composer.queued); each can be sent now or removed.",
  source: ["packages/app/src/features/session/queued-messages.tsx"],
  dropped:
    "Data and Account: it takes the queue as props and renders nothing for an empty queue. Its row actions show on hover (use the panel's Hover).",
  width: 680,
  controls: {
    count: control.quantity("Queued", 2, [1, 2, 4, 5, 12]),
    attachments: control.select("Attachments on the first", ["0", "1", "3"], "0", { group: "Content" }),
    first: control.text("First message", follow[0] ?? ""),
  },
  presets: [
    { label: "Four or more: count heading", values: { count: 4 } },
    { label: "Five or more: list scrolls", values: { count: 12 } },
    { label: "Long message", values: { first: text.sentences, attachments: "3" } },
    { label: "Unbreakable, narrow", values: { first: text.unbreakable, attachments: "1" }, width: 360 },
    { label: "Right-to-left", values: { first: shape.rtl } },
  ],
  render: (ctx) => (
    <QueuedMessages
      items={Array.from({ length: ctx.number("count") }, (_unused, index) => ({
        id: SessionMessage.ID.make(`msg_queued${index}`),
        text: index === 0 ? ctx.text("first") : (follow[index % follow.length] ?? ""),
        attachments: index === 0 ? Number(ctx.get("attachments")) : 0,
      }))}
      onRemove={() => undefined}
      onSendNow={() => undefined}
    />
  ),
})
