import { Checkbox } from "@ren/ui/checkbox"
import { Field, FieldContent, FieldDescription, FieldLabel } from "@ren/ui/field"
import { useState } from "react"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

type Value = "unchecked" | "checked"

function Box(props: {
  value: Value
  disabled: boolean
  label: string
  description: string
}) {
  const [value, setValue] = useState(props.value)
  const box = (
    <Checkbox
      id="story-checkbox"
      checked={value === "checked"}
      disabled={props.disabled}
      aria-label={props.label ? undefined : "Select task"}
      onCheckedChange={(checked) => setValue(checked ? "checked" : "unchecked")}
    />
  )
  if (!props.label) return box
  return (
    <Field orientation="horizontal" data-disabled={props.disabled ? true : undefined}>
      {box}
      <FieldContent>
        <FieldLabel htmlFor="story-checkbox">{props.label}</FieldLabel>
        {props.description ? <FieldDescription>{props.description}</FieldDescription> : null}
      </FieldContent>
    </Field>
  )
}

export default story({
  title: "Checkbox",
  section: "Forms",
  description:
    "A box that picks one item of many: task rows when selecting, label and repository pickers, environment checks, markdown task lists. The label comes from the caller (a label, repository or channel name).",
  source: ["packages/ui/src/components/checkbox.tsx"],
  dropped:
    "Invalid: no caller marks a checkbox invalid. Data and Account (the caller owns the value). Quantity: a list of checkboxes is the caller's (see Field and the pickers). Indeterminate: no caller sets it, and the box would draw a check, not a dash.",
  width: 360,
  controls: {
    value: control.state(
      [
        { value: "unchecked", label: "Unchecked" },
        { value: "checked", label: "Checked" },
      ],
      "unchecked",
      { label: "Value" },
    ),
    disabled: control.boolean("Disabled", false),
    label: control.text("Label", "Include archived tasks", { help: "Empty: a bare box, as in a task row." }),
    description: control.text("Description", ""),
  },
  presets: [
    { label: "Bare box in a row", values: { label: "" } },
    { label: "Selected row", values: { label: "", value: "checked" } },
    { label: "Disabled, checked", values: { disabled: true, value: "checked" } },
    { label: "With a description", values: { description: text.typical } },
    { label: "Long label, narrow", values: { label: text.sentences, description: text.sentences }, width: 320 },
    { label: "Unbreakable label", values: { label: text.unbreakable }, width: 320 },
    { label: "Right-to-left", values: { label: shape.rtl } },
  ],
  render: (ctx) => (
    <Box
      key={ctx.get("value")}
      value={ctx.get<Value>("value")}
      disabled={ctx.on("disabled")}
      label={ctx.text("label")}
      description={ctx.text("description")}
    />
  ),
})
