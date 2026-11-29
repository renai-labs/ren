import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldTitle,
} from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Label } from "@ren/ui/label"
import { Switch } from "@ren/ui/switch"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const orientations = ["vertical", "horizontal", "responsive"] as const

export default story({
  title: "Form field",
  section: "Forms",
  description:
    "The parts every form is built from: a fieldset with a legend, a group of fields, each with a label, a control, help text and an error. Used by the auth pages, the create and rename dialogs, settings forms and sheets; the error text comes from validation or the server.",
  source: ["packages/ui/src/components/field.tsx", "packages/ui/src/components/label.tsx"],
  dropped:
    "Data and Account (the caller owns values and errors). Label alone has no caller: it renders through FieldLabel (and FieldTitle copies its look); the “Bare Label” option shows it on its own. Choice cards (FieldLabel wrapping a Field) are in the Radio group story.",
  width: 480,
  controls: {
    orientation: control.select("Orientation", orientations, "vertical", {
      help: "Responsive is vertical below the group's md container width, horizontal above.",
    }),
    state: control.state(
      [
        { value: "idle", label: "Valid" },
        { value: "invalid", label: "Invalid: one error" },
        { value: "errors", label: "Invalid: several errors (errors prop)" },
        { value: "disabled", label: "Disabled" },
      ],
      "idle",
    ),
    legend: control.select(
      "Legend (FieldSet)",
      [
        { value: "none", label: "None" },
        { value: "legend", label: "Legend" },
        { value: "label", label: "Legend as a label" },
      ],
      "legend",
    ),
    separator: control.select(
      "Separator",
      [
        { value: "none", label: "None" },
        { value: "line", label: "Line" },
        { value: "text", label: "Line with text" },
      ],
      "line",
    ),
    label: control.select(
      "Label element",
      [
        { value: "field", label: "FieldLabel" },
        { value: "bare", label: "Bare Label" },
      ],
      "field",
    ),
    name: control.text("Label", "Space name"),
    help: control.text("Description", "Shown in the sidebar and on every task in the space."),
    error: control.text("Error", "This name is already in use.", { when: { state: ["invalid"] } }),
  },
  presets: [
    { label: "Server error", values: { state: "invalid", error: text.sentences } },
    { label: "Horizontal row", values: { orientation: "horizontal", legend: "none", separator: "none" } },
    { label: "No description", values: { help: "" } },
    {
      label: "Long label and description, narrow",
      values: { name: text.sentences, help: text.paragraph, state: "invalid", error: text.sentences },
      width: 320,
    },
    {
      label: "Unbreakable",
      values: { name: text.unbreakable, help: text.url, state: "invalid", error: text.identifier },
      width: 320,
      note: "The label does not break an unbreakable word and runs past the form's edge (labels are the app's own copy, so this needs a user-named field to happen).",
    },
    { label: "Right-to-left", values: { name: shape.rtl, help: shape.mixed } },
  ],
  render: (ctx) => {
    const invalid = ctx.is("state", "invalid", "errors")
    const disabled = ctx.is("state", "disabled")
    const legend = ctx.get<"none" | "legend" | "label">("legend")
    const errors = [
      { message: "Use 2 to 64 characters." },
      { message: "Use letters, numbers and dashes only." },
      { message: "Use 2 to 64 characters." },
      undefined,
    ]
    const name = ctx.text("name")
    return (
      <FieldSet disabled={disabled}>
        {legend === "none" ? null : <FieldLegend variant={legend}>New space</FieldLegend>}
        {legend === "none" ? null : (
          <FieldDescription>Spaces keep chats, tasks and files for one team.</FieldDescription>
        )}
        <FieldGroup>
          <Field
            orientation={ctx.get<(typeof orientations)[number]>("orientation")}
            data-invalid={invalid ? true : undefined}
            data-disabled={disabled ? true : undefined}
          >
            {ctx.is("label", "bare") ? (
              <Label htmlFor="story-field">{name}</Label>
            ) : (
              <FieldLabel htmlFor="story-field">{name}</FieldLabel>
            )}
            <Input
              id="story-field"
              defaultValue="Engineering"
              disabled={disabled}
              aria-invalid={invalid ? true : undefined}
            />
            {ctx.text("help") ? <FieldDescription>{ctx.text("help")}</FieldDescription> : null}
            {ctx.is("state", "invalid") ? <FieldError>{ctx.text("error")}</FieldError> : null}
            {ctx.is("state", "errors") ? <FieldError errors={errors} /> : null}
          </Field>
          {ctx.is("separator", "none") ? null : (
            <FieldSeparator>{ctx.is("separator", "text") ? "or" : undefined}</FieldSeparator>
          )}
          <Field orientation="horizontal" data-disabled={disabled ? true : undefined}>
            <FieldContent>
              <FieldTitle>Private space</FieldTitle>
              <FieldDescription>Only people you invite can see it.</FieldDescription>
            </FieldContent>
            <Switch disabled={disabled} aria-label="Private space" />
          </Field>
        </FieldGroup>
      </FieldSet>
    )
  },
})
