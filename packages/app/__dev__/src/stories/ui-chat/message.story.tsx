import { IconCopy } from "@tabler/icons-react"
import { Avatar, AvatarFallback } from "@ren/ui/avatar"
import { Bubble, BubbleContent } from "@ren/ui/bubble"
import { Button } from "@ren/ui/button"
import { Message, MessageAvatar, MessageContent, MessageFooter, MessageGroup, MessageHeader } from "@ren/ui/message"
import { people, shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const thread = [
  { align: "start", text: "Done. Deliveries that fail with a 5xx now retry three times, 2s, 8s and 30s apart." },
  { align: "end", text: "Can you also keep the last response body?" },
  { align: "start", text: "Yes: it is stored on the delivery and shown in the channel settings." },
  { align: "end", text: "Thanks, ship it once CI is green." },
] as const

const initials = (name: string) =>
  name
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")

export default story({
  title: "Message",
  section: "Chat kit",
  description:
    "One row of a chat: an optional avatar beside a column with a header (the sender's name), the bubble and a footer (time and actions). The transcript draws Ren's replies with it (no avatar, ghost bubble) and the person's messages (avatar, name, muted bubble on the right).",
  source: ["packages/ui/src/components/message.tsx"],
  dropped:
    "Data and Account (the caller passes the message). MessageGroup is not used in the app; it is shown as the Messages quantity.",
  width: 720,
  controls: {
    align: control.select(
      "Align",
      [
        { value: "end", label: "End (the person's message)" },
        { value: "start", label: "Start (Ren's reply)" },
      ],
      "end",
    ),
    avatar: control.boolean("Avatar (MessageAvatar)", true),
    header: control.boolean("Header: sender's name (MessageHeader)", true),
    footer: control.boolean("Footer: time and copy (MessageFooter)", true),
    bubble: control.select(
      "Bubble",
      [
        { value: "muted", label: "Muted (the person)" },
        { value: "ghost", label: "Ghost (Ren, no box)" },
      ],
      "muted",
    ),
    count: control.quantity("Messages (MessageGroup)", 1, [1, 2, 5, 20]),
    name: control.text("Sender", people[0].name, { when: { header: [true] } }),
    message: control.text("Message", "Retry webhook deliveries that fail with a 5xx, three times with backoff.", {
      multiline: true,
    }),
  },
  presets: [
    {
      label: "Ren's reply",
      values: { align: "start", avatar: false, header: false, bubble: "ghost", message: text.paragraph },
    },
    { label: "A thread (5 messages)", values: { count: 5 } },
    {
      label: "No footer",
      values: { footer: false },
      note: "With a footer the avatar is lifted 32px to line up with the bubble; without one it sits on the bubble's last line.",
    },
    { label: "Long name, narrow", values: { name: people[5].name, message: text.sentences }, width: 360 },
    {
      label: "Unbreakable, narrow",
      values: { message: text.unbreakable, name: text.unbreakable },
      width: 360,
    },
    { label: "Right-to-left", values: { message: shape.rtl, name: shape.rtl } },
  ],
  render: (ctx) => {
    const name = ctx.text("name")
    const rows = Array.from({ length: Math.max(1, ctx.number("count")) }, (_unused, index) =>
      index === 0
        ? { align: ctx.get<"start" | "end">("align"), text: ctx.text("message") }
        : thread[(index - 1) % thread.length]!,
    )
    return (
      <MessageGroup className="gap-6">
        {rows.map((row, index) => {
          const mine = row.align === "end"
          const first = index === 0
          return (
            <Message key={`${index}-${row.text}`} align={row.align}>
              {(first ? ctx.on("avatar") : mine) ? (
                <MessageAvatar>
                  <Avatar size="sm">
                    <AvatarFallback>{initials(name) || "?"}</AvatarFallback>
                  </Avatar>
                </MessageAvatar>
              ) : null}
              <MessageContent>
                {(first ? ctx.on("header") : mine) ? (
                  <MessageHeader className="gap-1.5 px-0">{name}</MessageHeader>
                ) : null}
                <Bubble variant={first ? ctx.get<"muted" | "ghost">("bubble") : mine ? "muted" : "ghost"} align={row.align}>
                  <BubbleContent dir="auto" className={mine ? "rounded-xl rounded-tr-lg px-4 py-2 text-base leading-[1.6]" : "text-base leading-[1.7]"}>
                    {row.text}
                  </BubbleContent>
                </Bubble>
                {first && ctx.on("footer") ? (
                  <MessageFooter className="gap-1 px-0">
                    <time dateTime="2026-05-12T09:41:00Z" className="px-1 font-normal tabular-nums">
                      9:41 AM
                    </time>
                    <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Copy">
                      <IconCopy />
                    </Button>
                  </MessageFooter>
                ) : null}
              </MessageContent>
            </Message>
          )
        })}
      </MessageGroup>
    )
  },
})
