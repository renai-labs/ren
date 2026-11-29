import { Bubble, BubbleContent } from "@ren/ui/bubble"
import { Message, MessageContent } from "@ren/ui/message"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScrollerScrollable,
  useMessageScrollerVisibility,
} from "@ren/ui/message-scroller"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const thread = [
  { mine: true, text: "Retry webhook deliveries that fail with a 5xx, three times with backoff." },
  {
    mine: false,
    text: "Done. Deliveries that fail with a 5xx now retry three times, 2s, 8s and 30s apart. After the third failure the delivery is marked failed and shows in the channel settings with the receiver's last response.",
  },
  { mine: true, text: "Does that apply to Slack too?" },
  {
    mine: false,
    text: "Yes: Slack, GitHub and custom receivers share one delivery queue, so all of them retry the same way.",
  },
]

function Readout() {
  const scrollable = useMessageScrollerScrollable()
  const visible = useMessageScrollerVisibility()
  return (
    <div className="pointer-events-none absolute top-2 left-2 z-10 rounded-md bg-popover px-2 py-1 font-mono text-xs text-muted-foreground">
      {`more above: ${scrollable.start ? "yes" : "no"} · more below: ${scrollable.end ? "yes" : "no"} · anchor: ${visible.currentAnchorId ?? "none"}`}
    </div>
  )
}

function Chat(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const rows = Array.from({ length: ctx.number("count") }, (_unused, index) => {
    const row = thread[index % thread.length]!
    return { id: `msg_${index + 1}`, mine: row.mine, text: index === 0 && ctx.text("first") ? ctx.text("first") : row.text }
  })
  return (
    <MessageScrollerProvider
      defaultScrollPosition={ctx.get<"end" | "start" | "last-anchor">("position")}
      autoScroll={ctx.on("autoScroll")}
    >
      <MessageScroller className="rounded-xl border">
        {ctx.on("readout") ? <Readout /> : null}
        <MessageScrollerViewport pinEnd={ctx.on("pinEnd")} className="px-6">
          <MessageScrollerContent className="py-6">
            {rows.length === 0 ? (
              <p className="m-auto text-sm text-muted-foreground">No messages yet</p>
            ) : (
              rows.map((row) => (
                <MessageScrollerItem key={row.id} messageId={row.id} scrollAnchor={row.mine}>
                  <Message align={row.mine ? "end" : "start"}>
                    <MessageContent>
                      <Bubble variant={row.mine ? "muted" : "ghost"} align={row.mine ? "end" : "start"}>
                        <BubbleContent
                          dir="auto"
                          className={row.mine ? "rounded-xl rounded-tr-lg px-4 py-2 text-base leading-[1.6]" : "text-base leading-[1.7]"}
                        >
                          {row.text}
                        </BubbleContent>
                      </Bubble>
                    </MessageContent>
                  </Message>
                </MessageScrollerItem>
              ))
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        {ctx.on("startButton") ? <MessageScrollerButton direction="start" /> : null}
        <MessageScrollerButton direction="end" />
      </MessageScroller>
    </MessageScrollerProvider>
  )
}

export default story({
  title: "Message scroller",
  section: "Chat kit",
  description:
    "The scrolling frame of a chat: it opens at the newest message, keeps the end pinned while a reply streams in, holds a message the person just sent at the top, and shows a round Jump to latest button when there is more below. The transcript and the activity pill use it; the messages are the chat's.",
  source: ["packages/ui/src/components/message-scroller.tsx"],
  dropped:
    "Data and Account (the transcript passes the messages; its loading and empty states are the Transcript story's). Streaming growth is the Transcript story's live states; here the end pin is the Pinned option.",
  width: 720,
  height: 520,
  controls: {
    position: control.select(
      "Opens at",
      [
        { value: "end", label: "The newest message" },
        { value: "start", label: "The first message" },
        { value: "last-anchor", label: "The last message the person sent" },
      ],
      "end",
    ),
    state: control.state(
      [
        { value: "rest", label: "Where it opened" },
        { value: "up", label: "Scrolled to the middle (Jump to latest shows)" },
      ],
      "rest",
    ),
    pinEnd: control.boolean("Keeps the end pinned as content grows", true),
    autoScroll: control.boolean("Scrolls to a new message", true),
    startButton: control.boolean("Jump to the start button", false, { help: "The app shows only the end button." }),
    readout: control.boolean("Show what the hooks report", false, {
      help: "useMessageScrollerScrollable and useMessageScrollerVisibility, drawn over the frame for review.",
    }),
    count: control.quantity("Messages", 12, [0, 1, 12, 300]),
    first: control.text("First message", "", { multiline: true, help: "Empty: the sample thread." }),
  },
  presets: [
    { label: "Scrolled up", values: { state: "up" } },
    { label: "Both buttons, middle", values: { state: "up", startButton: true } },
    { label: "Short chat (nothing to scroll)", values: { count: 1 } },
    { label: "300 messages", values: { count: 300 } },
    { label: "Unbreakable first message", values: { first: text.unbreakable, position: "start" }, width: 360 },
    { label: "Right-to-left", values: { first: shape.rtl, position: "start" } },
  ],
  render: (ctx) => <Chat ctx={ctx} />,
  play: async (ctx, play) => {
    if (!ctx.is("state", "up")) return
    const viewport = await play.find("[data-slot=message-scroller-viewport]")
    await play.wait(200)
    viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true, cancelable: true }))
    viewport.scrollTop = Math.max(0, (viewport.scrollHeight - viewport.clientHeight) / 2)
    viewport.dispatchEvent(new Event("scroll"))
    await play.wait(400)
  },
})
