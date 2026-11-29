import { ChatSkeleton, ComposerFrame, MessagesSpinner } from "../../../../src/components/chat-skeleton.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Chat skeleton",
  section: "Chat",
  description:
    "What a chat shows while its page loads (ChatSkeleton: the page bar with a generic 'Chat' crumb, MessagesSpinner after 300 ms, and a read-only ComposerFrame). ComposerFrame is also the composer placeholder on the New chat skeleton. Dark mode draws the redesigned composer frame; light mode the original.",
  source: ["packages/app/src/components/chat-skeleton.tsx"],
  dropped: "Data, Account, Content and Quantity: it is a fixed loading state with no data of its own.",
  overlay: true,
  width: 1100,
  height: 760,
  controls: {
    part: control.select(
      "Part",
      [
        { value: "page", label: "Whole chat skeleton (ChatSkeleton)" },
        { value: "composer", label: "Composer frame alone (ComposerFrame)" },
        { value: "spinner", label: "Messages spinner alone (MessagesSpinner)" },
      ],
      "page",
    ),
  },
  render: (ctx) =>
    ctx.is("part", "composer") ? (
      <div className="mx-auto w-full max-w-3xl p-6">
        <ComposerFrame />
      </div>
    ) : ctx.is("part", "spinner") ? (
      <div className="flex h-full flex-col">
        <MessagesSpinner />
      </div>
    ) : (
      <div className="flex h-full flex-col">
        <ChatSkeleton />
      </div>
    ),
})
