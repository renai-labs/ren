import { Bubble, BubbleContent, BubbleGroup, BubbleReactions } from "@ren/ui/bubble"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const variants = ["default", "secondary", "muted", "tinted", "outline", "ghost", "destructive"] as const
type Variant = (typeof variants)[number]

const replies = [
  "Can you also add a retry for the Slack deliveries?",
  "And keep the last response body.",
  "Thanks, that looks right.",
  "Ship it once CI is green.",
]

export default story({
  title: "Bubble",
  section: "Chat kit",
  description:
    "The box around one chat message: the person's message is a muted bubble on the right, Ren's reply a ghost bubble with no box, and a quote's card sits in one too. Its text is the message the caller passes (transcript, user message, quote cards).",
  source: ["packages/ui/src/components/bubble.tsx"],
  dropped:
    "Data and Account (the caller passes the message). The app never renders BubbleReactions or BubbleGroup today; they are shown here because the file exports them.",
  width: 720,
  controls: {
    variant: control.select("Variant", variants, "muted"),
    align: control.select(
      "Align",
      [
        { value: "end", label: "End (the person's message)" },
        { value: "start", label: "Start (Ren's reply)" },
      ],
      "end",
    ),
    as: control.select(
      "Content element",
      [
        { value: "div", label: "Text (div)" },
        { value: "button", label: "Button (clickable, hover tint)" },
        { value: "a", label: "Link" },
      ],
      "div",
      { help: "BubbleContent takes a render prop: a button or link gets a hover tint and a focus ring." },
    ),
    reactions: control.select(
      "Reactions (BubbleReactions)",
      [
        { value: "none", label: "None" },
        { value: "bottom-end", label: "Below, end" },
        { value: "bottom-start", label: "Below, start" },
        { value: "top-end", label: "Above, end" },
        { value: "top-start", label: "Above, start" },
      ],
      "none",
    ),
    count: control.quantity("Bubbles in the group (BubbleGroup)", 1, [1, 2, 4, 12]),
    message: control.text("Message", "Retry webhook deliveries that fail with a 5xx, three times with backoff.", {
      multiline: true,
    }),
    emoji: control.text("Reactions", "👍 🎉", { when: { reactions: ["bottom-end", "bottom-start", "top-end", "top-start"] } }),
  },
  presets: [
    { label: "Ren's reply (ghost, start)", values: { variant: "ghost", align: "start", message: text.paragraph } },
    { label: "Error (destructive)", values: { variant: "destructive", align: "start", message: "Ren stopped: the model provider is unavailable." } },
    { label: "Primary, with reactions", values: { variant: "default", reactions: "bottom-end" } },
    {
      label: "Reactions in a group",
      values: { reactions: "bottom-end", count: 4 },
      note: "The reactions hang 3/4 of their height below the bubble and BubbleGroup's 8px gap leaves no room: they sit on the next bubble. Unused in the app today.",
    },
    { label: "A conversation (4 bubbles)", values: { count: 4 } },
    { label: "Long message", values: { message: text.paragraph } },
    {
      label: "Unbreakable, narrow",
      values: { message: text.unbreakable },
      width: 320,
      note: "The word breaks inside the bubble (wrap-break-word); the bubble reaches 80% of the row.",
    },
    { label: "URL", values: { message: text.url } },
    { label: "Right-to-left", values: { message: shape.rtl, align: "start" } },
    { label: "Emoji only", values: { message: shape.emojiOnly } },
  ],
  render: (ctx) => {
    const variant = ctx.get<Variant>("variant")
    const align = ctx.get<"start" | "end">("align")
    const reactions = ctx.get("reactions")
    const as = ctx.get("as")
    const render = as === "button" ? <button type="button" /> : as === "a" ? <a href="#bubble" /> : undefined
    const bubbles = Array.from({ length: Math.max(1, ctx.number("count")) }, (_unused, index) =>
      index === 0 ? ctx.text("message") : replies[(index - 1) % replies.length]!,
    )
    return (
      <BubbleGroup className="py-6">
        {bubbles.map((message, index) => (
          <Bubble key={`${index}-${message}`} variant={variant} align={align}>
            <BubbleContent dir="auto" render={render}>
              {message}
            </BubbleContent>
            {index === 0 && reactions !== "none" ? (
              <BubbleReactions
                side={reactions.startsWith("top") ? "top" : "bottom"}
                align={reactions.endsWith("start") ? "start" : "end"}
              >
                {ctx.text("emoji")}
              </BubbleReactions>
            ) : null}
          </Bubble>
        ))}
      </BubbleGroup>
    )
  },
})
