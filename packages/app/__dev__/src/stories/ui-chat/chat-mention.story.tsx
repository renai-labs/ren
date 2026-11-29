import { ChatMention, ChatMentionRaw } from "@ren/ui/chat-mention"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const chat = "ses_01M8BEHYK7K898QET03YXT23GB"

export default story({
  title: "Chat mention",
  section: "Chat kit",
  description:
    "A link to another chat inside a message: a chat icon, its title (and a subagent's title after a chevron), and a tooltip with its status and last update. When the chat cannot be read it falls back to the raw id (ChatMentionRaw) with a tooltip saying why. ChatChip feeds it from the session query.",
  source: ["packages/ui/src/components/chat-mention.tsx"],
  dropped:
    "Data and Account: the chip gets its title and details from ChatChip, whose loading, failed and not-shared branches are the Kind and Details options here.",
  width: 560,
  controls: {
    kind: control.select(
      "Kind",
      [
        { value: "chat", label: "A chat you can read (ChatMention)" },
        { value: "raw", label: "Not found or not shared (ChatMentionRaw)" },
      ],
      "chat",
    ),
    state: control.state(
      [
        { value: "rest", label: "At rest" },
        { value: "tooltip", label: "Tooltip open (hover or focus)" },
      ],
      "rest",
    ),
    archived: control.boolean("Archived (muted colour)", false, { when: { kind: ["chat"] } }),
    child: control.boolean("Points at a subagent", false, { when: { kind: ["chat"] } }),
    details: control.select(
      "Details",
      [
        { value: "idle", label: "Idle, updated 2 hours ago" },
        { value: "working", label: "Working now" },
        { value: "loading", label: "Still loading (no tooltip)" },
      ],
      "idle",
      { when: { kind: ["chat"] } },
    ),
    link: control.boolean("Has a link", true, { when: { kind: ["raw"] } }),
    note: control.boolean("Has a reason (tooltip)", true, { when: { kind: ["raw"] } }),
    title: control.text("Chat title", "Branch name slugify function with tests", { when: { kind: ["chat"] } }),
    childTitle: control.text("Subagent title", "Write the edge-case tests", { when: { child: [true] } }),
    label: control.text("Raw label", chat, { when: { kind: ["raw"] } }),
  },
  presets: [
    { label: "Archived, with tooltip", values: { archived: true, state: "tooltip" } },
    { label: "Subagent", values: { child: true } },
    { label: "Not shared, tooltip", values: { kind: "raw", state: "tooltip" } },
    { label: "Long title, narrow", values: { title: text.sentences, child: true }, width: 320 },
    {
      label: "Unbreakable title, narrow",
      values: { title: text.unbreakable },
      width: 320,
      note: "The title does not break: it runs past a narrow reply.",
    },
    { label: "Right-to-left", values: { title: shape.rtl } },
  ],
  render: (ctx) => {
    const details = ctx.get("details")
    return (
      <p className="text-base leading-[1.7]">
        I picked this up from{" "}
        {ctx.is("kind", "raw") ? (
          <ChatMentionRaw
            href={ctx.on("link") ? `/sessions/${ctx.text("label")}` : undefined}
            label={ctx.text("label")}
            note={ctx.on("note") ? "Chat not found or not shared with you" : undefined}
          />
        ) : (
          <ChatMention
            href={`/sessions/${chat}`}
            title={ctx.text("title")}
            childTitle={ctx.on("child") ? ctx.text("childTitle") : undefined}
            archived={ctx.on("archived")}
            details={
              details === "loading" ? undefined : (
                <>
                  <span>{details === "working" ? "Working" : "Idle"}</span>
                  <span>Updated {details === "working" ? "just now" : "2 hours ago"}</span>
                  {ctx.on("archived") ? <span>Archived</span> : null}
                </>
              )
            }
            onOpen={() => undefined}
          />
        )}{" "}
        and finished the tests.
      </p>
    )
  },
  play: async (ctx, play) => {
    if (!ctx.is("state", "tooltip")) return
    if (ctx.is("kind", "raw") && !ctx.on("note")) return
    const target = await play.find(ctx.is("kind", "raw") ? "p [data-slot=tooltip-trigger]" : "[data-slot=chat-mention]")
    await play.hover(target)
    target.focus()
    await play.wait(700)
  },
})
