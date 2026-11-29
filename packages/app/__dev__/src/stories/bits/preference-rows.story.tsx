import { Rows } from "../../../../src/components/page.js"
import { ChoiceRow, SwitchRow } from "../../../../src/components/preference-rows.js"
import { backgroundActivities, deliveries, stepPlaces, timelineWidths } from "../../../../src/components/settings-shared.js"
import { ChatPreferences } from "../../../../src/lib/chat-preferences.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

export default story({
  title: "Preference rows",
  section: "Settings",
  description:
    "The rows of the Preferences page that each hold one saved preference: a select (ChoiceRow) or a switch (SwitchRow), with a title and an optional description. The value is read from and written to the browser's preferences.",
  source: ["packages/app/src/components/preference-rows.tsx"],
  dropped:
    "Data and Account: preferences are local to the browser, with no request and no role. Quantity: the page's rows are fixed.",
  width: 640,
  height: 520,
  controls: {
    state: control.state([
      { value: "rest", label: "At rest" },
      { value: "open", label: "First select open" },
      { value: "toggled", label: "Switch flipped" },
    ]),
    steps: control.select(
      "Ren’s steps (saved)",
      stepPlaces.map((option) => ({ value: option.value, label: option.label })),
      "panel",
      { group: "Preferences" },
    ),
    fold: control.boolean("Fold long messages (saved)", true, { group: "Preferences" }),
    width: control.select(
      "Timeline width (saved)",
      timelineWidths.map((option) => ({ value: option.value, label: option.label })),
      "comfortable",
      { group: "Preferences" },
    ),
    activity: control.select(
      "Background activity (saved)",
      backgroundActivities.map((option) => ({ value: option.value, label: option.label })),
      "left",
      { group: "Preferences" },
    ),
    title: control.text("First row title", "Ren’s steps"),
    description: control.text("First row description", "How the chat shows the steps Ren took.", {
      help: "Empty: no description line.",
    }),
  },
  presets: [
    { label: "Longest option chosen", values: { steps: "panel" }, width: 420 },
    { label: "Long title and description", values: { title: text.sentences, description: text.paragraph } },
    { label: "Unbreakable title", values: { title: text.unbreakable } },
    { label: "Right-to-left", values: { title: shape.rtl, description: shape.mixed } },
  ],
  storage: (ctx) => ({
    "chat.steps.v1": ctx.get("steps"),
    "chat.fold-messages.v1": ctx.on("fold"),
    "chat.timeline-width.v1": ctx.get("width"),
    "chat.background-activity.v1": ctx.get("activity"),
  }),
  render: (ctx) => (
    <Rows>
      {[
        <ChoiceRow
          key="steps"
          title={ctx.text("title")}
          description={ctx.text("description") || undefined}
          preference={ChatPreferences.steps}
          options={stepPlaces}
        />,
        <SwitchRow key="fold" title="Fold long messages" preference={ChatPreferences.foldMessages} />,
        <ChoiceRow
          key="width"
          title="Timeline width"
          preference={ChatPreferences.timelineWidth}
          options={timelineWidths}
        />,
        <ChoiceRow
          key="activity"
          title="Background activity"
          description="Running subagents and shells, above the composer."
          preference={ChatPreferences.backgroundActivity}
          options={backgroundActivities}
        />,
        <ChoiceRow
          key="delivery"
          title="Messages sent while Ren works"
          preference={ChatPreferences.followUp}
          options={deliveries}
        />,
      ]}
    </Rows>
  ),
  play: async (ctx, play) => {
    if (ctx.is("state", "open")) {
      await play.click("[data-slot=select-trigger]")
      await play.find("[role=listbox]")
    }
    if (ctx.is("state", "toggled")) await play.click("[role=switch]")
  },
})
