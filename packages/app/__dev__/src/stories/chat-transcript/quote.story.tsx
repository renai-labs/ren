import { useRef } from "react"
import type { SessionInbox } from "@ren/schema/session/inbox"
import { Markdown } from "../../../../src/components/markdown.js"
import { QuoteCards, QuoteSelection, type QuoteProps } from "../../../../src/features/session/quote.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const reply = `All 7 tests pass: the 5 from before and 2 new ones.

**Changes**
- **Signature:** it is now \`slugify(title, taskId?, maxLength = 40)\`. \`maxLength\` moved to the third argument, so any caller that passed it second needs updating.
- **Task id:** the id goes through the same cleanup as the title. \`slugify("Fix login", "ENG-12")\` returns \`"eng-12-fix-login"\`.
- **Length limit:** the 40-character limit covers the whole name, id included. A long title is cut short so the id always stays.`

const quoted =
  "The 40-character limit covers the whole name, id included. A long title is cut short so the id always stays."

export default story({
  title: "Quote cards",
  section: "Chat",
  description:
    "The quotes a person attached to a message, shown above its bubble in the transcript: two lines of the quoted text that open to all of it, where it came from, and the comment they wrote. They come from the user message's presentation.comments.",
  source: ["packages/app/src/features/session/quote.tsx"],
  dropped: "Data and Account: the cards render the message's quotes and have no data of their own.",
  width: 720,
  controls: {
    count: control.quantity("Quotes", 1, [1, 2, 5]),
    comment: control.boolean("With a comment", true),
    source: control.boolean("Knows its source", true, { help: "The source shows only when the quote is open." }),
    state: control.state([
      { value: "closed", label: "Two lines" },
      { value: "open", label: "Open: the whole quote and its source" },
    ]),
    quote: control.text("Quote", `${quoted} ${text.sentences}`, { multiline: true }),
    note: control.text("Comment", "Make the limit apply to the title only, and keep the id whole.", {
      when: { comment: [true] },
    }),
  },
  presets: [
    { label: "Short quote", values: { quote: "Signature", comment: false } },
    { label: "Unbreakable, narrow", values: { quote: text.unbreakable, note: text.url }, width: 360 },
    { label: "Right-to-left", values: { quote: shape.rtl, note: shape.mixed } },
  ],
  render: (ctx) => (
    <div className="flex flex-col items-end gap-2">
      <QuoteCards
        comments={Array.from({ length: ctx.number("count") }, (_unused, index) => ({
          type: "quote" as const,
          text: index === 0 ? ctx.text("quote") : `${quoted} (${index + 1})`,
          ...(ctx.on("source") ? { source: "Ren's reply" } : {}),
          ...(ctx.on("comment") && index === 0 ? { comment: ctx.text("note") } : {}),
        }))}
      />
    </div>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "open")) await play.click('[aria-label="Show all of the quote"]')
  },
})

function Reading(props: { quote: QuoteProps; long: boolean; body: string }) {
  const root = useRef<HTMLDivElement>(null)
  return (
    <div ref={root} className="relative">
      <QuoteSelection quote={props.quote} root={root} />
      <div data-quotable="Ren's reply" data-story-quotable="">
        <Markdown className="text-base leading-[1.7]">
          {props.long ? Array.from({ length: 60 }, () => props.body).join("\n\n") : props.body}
        </Markdown>
      </div>
    </div>
  )
}

const sendOf = (ctx: Ctx): QuoteProps["onSend"] => {
  if (ctx.is("state", "sending")) return () => new Promise(() => undefined)
  if (ctx.is("state", "failed")) return () => Promise.reject(new Error("The brain is restarting."))
  return () => Promise.resolve()
}

export const Selection = story({
  title: "Quote selection",
  section: "Chat",
  description:
    "What opens when a person selects text in Ren's reply or a message: a small toolbar to quote it into the composer or comment on it, and the comment box that sends the quote with a note. It watches the transcript's selection (QuoteSelection, inside the transcript).",
  source: ["packages/app/src/features/session/quote.tsx"],
  dropped:
    "Data and Account: the quote and the send come from the chat. Alt + select quotes without the toolbar, which is not a resting state.",
  width: 720,
  controls: {
    state: control.state(
      [
        { value: "toolbar", label: "Text selected: toolbar" },
        { value: "too-long", label: "Selection too long" },
        { value: "comment", label: "Comment box" },
        { value: "typed", label: "Comment typed" },
        { value: "sending", label: "Sending" },
        { value: "failed", label: "Send failed" },
        { value: "none", label: "Nothing selected" },
      ],
      "toolbar",
    ),
    working: control.boolean("Ren is working", false, {
      help: "On: the box offers both Queue and Steer, the follow-up preference first.",
    }),
    followUp: control.select("Follow-up preference", ["queue", "steer"], "queue", { when: { working: [true] } }),
    body: control.text("Reply text", reply, { multiline: true, help: "Empty: the recorded reply." }),
    comment: control.text("Comment", "Make the limit apply to the title only.", {
      when: { state: ["typed", "sending", "failed"] },
    }),
  },
  presets: [
    { label: "Working, steer first", values: { working: true, followUp: "steer", state: "comment" } },
    { label: "Long selection in the box", values: { body: text.paragraph, state: "comment" }, width: 420 },
    { label: "Right-to-left", values: { body: shape.rtl, state: "comment" } },
  ],
  render: (ctx) => (
    <Reading
      long={ctx.is("state", "too-long")}
      body={ctx.text("body") || reply}
      quote={{
        working: ctx.on("working"),
        followUp: ctx.get<SessionInbox.Delivery>("followUp"),
        onQuote: () => undefined,
        onSend: sendOf(ctx),
      }}
    />
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "none")) return
    const block = await play.find("[data-story-quotable]")
    const selection = window.getSelection()
    if (ctx.is("state", "too-long")) {
      selection?.selectAllChildren(block)
      window.scrollTo(0, document.documentElement.scrollHeight)
    } else {
      const first = block.querySelector("p, li") ?? block
      selection?.selectAllChildren(first)
    }
    await play.wait(150)
    if (ctx.is("state", "toolbar", "too-long")) return
    await play.click("text=Comment")
    if (ctx.is("state", "comment")) return
    await play.type(ctx.text("comment"), '[aria-label="Comment on the quote"]')
    if (ctx.is("state", "typed")) return
    await play.click(
      ctx.on("working")
        ? `text=${ctx.is("followUp", "queue") ? "Queue quote" : "Steer with quote"}`
        : "text=Send quote",
    )
  },
})
