import { Button } from "@ren/ui/button"
import { IconPlus } from "@tabler/icons-react"
import { EmptyState } from "../../../../src/components/empty-state.js"
import { ReadMore } from "../../../../src/components/read-more.js"
import { TruncatedText } from "../../../../src/components/truncated-text.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const spaceNames = ["Engineering", "Growth", "Support", "Software Factory", "General", "Design", "Finance", "Legal"]

export default story({
  title: "Truncated text",
  section: "Data display",
  description:
    "One line cut with an ellipsis that shows the whole text in a tooltip on hover and keyboard focus (TruncatedText): a member's spaces and an invite link's spaces in the members tables, a join request's note. The text comes from the row's data.",
  source: ["packages/app/src/components/truncated-text.tsx"],
  dropped: "Data and Account: the caller passes the text. The tooltip shows even when the text fits (it does not measure).",
  width: 360,
  controls: {
    form: control.select(
      "Form",
      [
        { value: "plain", label: "Plain text (join request note, invite link spaces)" },
        { value: "spaces", label: "First two spaces and “+N” (members table)" },
      ],
      "plain",
    ),
    state: control.state([
      { value: "rest", label: "At rest" },
      { value: "tooltip", label: "Hovered: whole text in a tooltip" },
      { value: "focus", label: "Keyboard focus: ring and tooltip" },
    ]),
    text: control.text("Text", "Can I join to help triage the webhook failures this week?", {
      when: { form: ["plain"] },
    }),
    spaces: control.quantity("Spaces", 5, [1, 2, 3, 8, 40], { when: { form: ["spaces"] } }),
  },
  presets: [
    { label: "Fits (tooltip still shows)", values: { text: text.word, state: "tooltip" } },
    {
      label: "Invite link with no spaces",
      values: { text: text.empty, state: "focus" },
      note: "An organization link with no spaces leaves a blank cell that still takes keyboard focus, with an empty tooltip.",
    },
    { label: "Unbreakable", values: { text: text.unbreakable, state: "tooltip" } },
    { label: "Paragraph in the tooltip", values: { text: text.paragraph, state: "tooltip" } },
    { label: "Right-to-left", values: { text: shape.rtl }, width: 160 },
    { label: "Forty spaces", values: { form: "spaces", spaces: 40, state: "tooltip" } },
  ],
  render: (ctx) => {
    if (ctx.is("form", "plain"))
      return (
        <div className="flex min-w-0 items-center gap-4 text-sm">
          <span className="shrink-0 font-mono text-xs">…/join/k3J9xQ2mPa…</span>
          <div className="min-w-0 text-muted-foreground">
            <TruncatedText text={ctx.text("text")} />
          </div>
        </div>
      )
    const names = Array.from(
      { length: ctx.number("spaces") },
      (_unused, index) =>
        `${spaceNames[index % spaceNames.length]}${index < spaceNames.length ? "" : ` ${Math.floor(index / spaceNames.length) + 1}`}`,
    )
    return (
      <div className="flex min-w-0 items-center gap-4 text-sm">
        <span className="shrink-0">Priya Raman</span>
        <TruncatedText text={names.join(", ")} className="flex items-center gap-1.5 text-muted-foreground">
        <span className="truncate">{names.slice(0, 2).join(", ")}</span>
        {names.length > 2 ? <span className="shrink-0 text-xs text-muted-foreground">+{names.length - 2}</span> : null}
        </TruncatedText>
      </div>
    )
  },
  play: async (ctx, play) => {
    if (ctx.is("state", "rest")) return
    const trigger = await play.find("[data-slot=tooltip-trigger]")
    if (ctx.is("state", "focus")) {
      await play.press("Tab")
      trigger.focus()
    } else await play.hover(trigger)
    await play.find("[data-slot=tooltip-content]", 3000)
  },
})

const short = "Read, search and send email from your Gmail inbox."

export const More = story({
  title: "Read more",
  section: "Data display",
  description:
    "Long text cut to five lines with a Read more button, and Show less once open (ReadMore); text that fits shows no button. An app's description in the app sheet and on the app page; the text comes from the app's listing.",
  source: ["packages/app/src/components/read-more.tsx"],
  dropped:
    "Data and Account: the caller passes the text. Quantity: one block. The app name above it stands in for the sheet's title.",
  width: 520,
  controls: {
    state: control.state([
      { value: "closed", label: "Cut to five lines" },
      { value: "open", label: "Open (Show less)" },
    ]),
    look: control.select(
      "Placement",
      [
        { value: "page", label: "App page (muted, pre-line)" },
        { value: "sheet", label: "App sheet description" },
      ],
      "page",
    ),
    body: control.text("Text", `${text.paragraph}\n\n${text.sentences}`, { multiline: true }),
  },
  presets: [
    { label: "Short: no button", values: { body: short } },
    { label: "Exactly long enough", values: { body: text.paragraph } },
    { label: "Unbreakable", values: { body: text.unbreakable.repeat(4) } },
    { label: "Long, narrow, open", values: { state: "open" }, width: 300 },
    { label: "Right-to-left", values: { body: `${shape.rtl}. ${shape.mixed}. `.repeat(8) } },
  ],
  render: (ctx) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-lg/7 font-medium">Gmail</span>
      {ctx.is("look", "page") ? (
        <ReadMore className="text-sm/6 whitespace-pre-line text-muted-foreground">{ctx.text("body")}</ReadMore>
      ) : (
        <ReadMore>
          <p data-slot="sheet-description" className="text-sm leading-5 text-muted-foreground">
            {ctx.text("body")}
          </p>
        </ReadMore>
      )}
    </div>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "open")) await play.click("[data-slot=read-more-toggle]")
  },
})

export const Empty = story({
  title: "Empty state",
  section: "Data display",
  description:
    "The message where a list or a section has nothing to show (EmptyState): no tasks yet, no search results, no runs yet, a load that failed, a feature not set up. A muted line, optionally under a title, with an optional action.",
  source: ["packages/app/src/components/empty-state.tsx"],
  dropped: "Data and Account: callers decide when it shows and which action it offers.",
  width: 720,
  controls: {
    title: control.text("Title", "", { help: "Empty: only the line shows." }),
    body: control.text("Text", "No tasks yet"),
    action: control.select(
      "Action",
      [
        { value: "outline", label: "Outline button (“New task”)" },
        { value: "clear", label: "Outline button (“Clear filters”)" },
        { value: "primary", label: "Primary button with icon" },
        { value: "none", label: "None" },
      ],
      "outline",
    ),
  },
  presets: [
    { label: "No search results", values: { body: "No tasks match “webhook retries”", action: "clear" } },
    { label: "No runs yet", values: { title: "No runs yet", body: "Runs from the last 30 days show here.", action: "none" } },
    { label: "Load failed", values: { title: "Couldn’t load its runs", body: "Reload the page to try again.", action: "none" } },
    { label: "Long text", values: { title: text.sentences, body: text.paragraph } },
    { label: "Unbreakable, narrow", values: { body: `No tasks match “${text.unbreakable}”` }, width: 320 },
    { label: "Right-to-left", values: { title: shape.rtl, body: shape.mixed } },
  ],
  render: (ctx) => {
    const action = ctx.get("action")
    return (
      <EmptyState
        title={ctx.text("title") || undefined}
        action={
          action === "none" ? undefined : action === "primary" ? (
            <Button>
              <IconPlus data-icon="inline-start" />
              New automation
            </Button>
          ) : (
            <Button variant="outline">{action === "clear" ? "Clear filters" : "New task"}</Button>
          )
        }
      >
        {ctx.text("body")}
      </EmptyState>
    )
  },
})
