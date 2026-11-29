import { Field, FieldContent, FieldDescription, FieldLabel } from "@ren/ui/field"
import { Switch } from "@ren/ui/switch"
import { useState } from "react"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

function Toggle(props: {
  on: boolean
  size: "default" | "sm"
  disabled: boolean
  label: string
  description: string
}) {
  const [on, setOn] = useState(props.on)
  const control = (
    <Switch
      id="story-switch"
      size={props.size}
      checked={on}
      onCheckedChange={setOn}
      disabled={props.disabled}
      aria-label={props.label ? undefined : "Create more"}
    />
  )
  if (!props.label) return control
  return (
    <Field orientation="horizontal" data-disabled={props.disabled ? true : undefined}>
      <FieldContent>
        <FieldLabel htmlFor="story-switch">{props.label}</FieldLabel>
        {props.description ? <FieldDescription>{props.description}</FieldDescription> : null}
      </FieldContent>
      {control}
    </Field>
  )
}

export default story({
  title: "Switch",
  section: "Forms",
  description:
    "An on/off setting that applies at once: preference rows in settings, “Any host” in the key and credential sheets, “Create more” in New task, revoke on remove. The label is the app's own copy.",
  source: ["packages/ui/src/components/switch.tsx"],
  dropped:
    "Invalid: no caller marks a switch invalid. Data and Account (the caller owns the value and decides who may change it). Quantity (one switch; a list of rows is the settings story's).",
  width: 420,
  controls: {
    on: control.state(
      [
        { value: "off", label: "Off" },
        { value: "on", label: "On" },
      ],
      "off",
      { label: "Value" },
    ),
    size: control.select("Size", ["default", "sm"], "default"),
    disabled: control.boolean("Disabled", false),
    label: control.text("Label", "Desktop notifications", { help: "Empty: the bare switch." }),
    description: control.text("Description", "When an agent finishes or needs you."),
  },
  presets: [
    { label: "Bare, on", values: { label: "", on: "on" } },
    { label: "Disabled, on", values: { on: "on", disabled: true } },
    { label: "Long copy, narrow", values: { label: text.sentences, description: text.paragraph }, width: 320 },
    { label: "Right-to-left", values: { label: shape.rtl, description: shape.mixed } },
  ],
  render: (ctx) => (
    <Toggle
      key={ctx.get("on")}
      on={ctx.is("on", "on")}
      size={ctx.get<"default" | "sm">("size")}
      disabled={ctx.on("disabled")}
      label={ctx.text("label")}
      description={ctx.text("description")}
    />
  ),
})
