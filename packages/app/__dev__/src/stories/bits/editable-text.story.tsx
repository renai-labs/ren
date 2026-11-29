import { useState } from "react"
import { EditableText } from "../../../../src/components/editable-text.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

function Editable(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const [value, setValue] = useState(ctx.text("value"))
  const mode = ctx.get("mode")
  return (
    <EditableText
      value={value}
      label={ctx.text("label")}
      placeholder={ctx.text("placeholder") || undefined}
      required={ctx.on("required")}
      readOnly={ctx.is("access", "readOnly")}
      multiline={mode === "multiline"}
      showIcon={mode === "breadcrumb" ? false : undefined}
      className={mode === "breadcrumb" ? "max-md:max-w-full max-md:[&_button]:block" : undefined}
      onCommit={(next) =>
        ctx.is("state", "saving")
          ? new Promise(() => undefined)
          : ctx.is("state", "failed")
            ? Promise.reject(new Error("The name is already taken."))
            : Promise.resolve(setValue(next))
      }
    />
  )
}

export default story({
  title: "Editable text",
  section: "Forms",
  description:
    "Text that turns into a field when clicked and saves on Enter or blur (EditableText): the organization, space, subscription and profile names, a space's description, and a page title in the breadcrumb. The value comes from the resource; saving calls the caller's mutation.",
  source: ["packages/app/src/components/editable-text.tsx"],
  dropped:
    "Data: the caller passes the value and owns loading. Quantity: one value. A failed save shows nothing here: the field reverts and the caller is expected to toast (space settings and subscriptions do; the profile name does not).",
  width: 480,
  controls: {
    mode: control.select(
      "Kind",
      [
        { value: "line", label: "One line with a pencil (settings rows)" },
        { value: "multiline", label: "Several lines (space description)" },
        { value: "breadcrumb", label: "No pencil (page title in the breadcrumb)" },
      ],
      "line",
    ),
    access: control.account([
      { value: "edit", label: "Can edit" },
      { value: "readOnly", label: "Cannot edit (plain text)" },
    ]),
    state: control.state([
      { value: "rest", label: "At rest" },
      { value: "tooltip", label: "Hovered: full text in a tooltip" },
      { value: "editing", label: "Editing (field focused, text selected)" },
      { value: "typed", label: "Editing, text changed" },
      {
        value: "saving",
        label: "Saving (spinner)",
        note: "While it saves, the old value shows beside the spinner until the caller's data refreshes.",
      },
      { value: "failed", label: "Save failed (reverts to the old value)" },
      { value: "emptied", label: "Required, cleared and saved (reverts, nothing sent)" },
    ]),
    required: control.boolean("Required", true),
    value: control.text("Value", "Engineering"),
    placeholder: control.text("Placeholder", "No description", { help: "Shown when the value is empty." }),
    label: control.text("Label (for “Edit …” and the field)", "space name"),
  },
  presets: [
    {
      label: "Space description",
      values: { mode: "multiline", label: "space description", value: text.paragraph, required: false },
    },
    { label: "Empty description", values: { mode: "multiline", value: "", required: false } },
    { label: "Read-only long name", values: { access: "readOnly", value: text.sentences } },
    { label: "Long name, narrow", values: { value: text.sentences }, width: 240 },
    { label: "Unbreakable name, narrow", values: { value: text.unbreakable }, width: 240 },
    { label: "Breadcrumb, saving", values: { mode: "breadcrumb", state: "saving" } },
    { label: "Right-to-left", values: { value: shape.rtl } },
  ],
  render: (ctx) => <Editable ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "rest") || ctx.is("access", "readOnly")) return
    const trigger = await play.find("[data-slot=tooltip-trigger]")
    if (ctx.is("state", "tooltip")) {
      await play.hover(trigger)
      await play.find("[data-slot=tooltip-content]", 3000)
      return
    }
    const fieldSelector = "input[aria-label], textarea[aria-label]"
    await play.click(trigger)
    const field = await play.find(fieldSelector, 1500).catch(async () => {
      await play.click(await play.find("[data-slot=tooltip-trigger]"))
      return play.find(fieldSelector)
    })
    if (ctx.is("state", "editing")) return
    await play.type(ctx.is("state", "emptied") ? "" : "Platform engineering", field)
    if (ctx.is("state", "typed")) return
    await play.press("Enter")
  },
})
