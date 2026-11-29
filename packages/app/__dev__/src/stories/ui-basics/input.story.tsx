import { Input } from "@ren/ui/input"
import { Textarea } from "@ren/ui/textarea"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const states = control.state(
  [
    { value: "empty", label: "Empty: placeholder" },
    { value: "filled", label: "Filled" },
    { value: "invalid", label: "Invalid" },
    { value: "disabled", label: "Disabled" },
    { value: "readonly", label: "Read-only" },
  ],
  "filled",
)

export default story({
  title: "Input",
  section: "Forms",
  description:
    "The one-line text field in every form: names, emails, passwords, URLs, slugs, search boxes. Its value is what the user typed or the record's current value.",
  source: ["packages/ui/src/components/input.tsx"],
  dropped:
    "Data and Account (the caller owns the value). Focus is in the panel. File inputs: no caller uses one (uploads go through their own buttons).",
  width: 360,
  controls: {
    type: control.select("Type", ["text", "email", "password", "url", "number"], "text"),
    state: states,
    value: control.text("Value", "Engineering", { when: { state: ["filled", "invalid", "disabled", "readonly"] } }),
    placeholder: control.text("Placeholder", "Space name"),
  },
  presets: [
    { label: "Email", values: { type: "email", value: "priya.raman@example.com", placeholder: "you@company.com" } },
    { label: "Password", values: { type: "password", value: "correct horse battery staple" } },
    {
      label: "Long value",
      values: { value: text.url },
      note: "Scrolls inside the field; the start is hidden once the caret is at the end.",
    },
    { label: "Long placeholder, narrow", values: { state: "empty", placeholder: text.sentences }, width: 320 },
    { label: "Right-to-left", values: { value: shape.rtl } },
    { label: "Emoji", values: { value: shape.emoji } },
  ],
  render: (ctx) => (
    <Input
      key={`${ctx.get("state")}-${ctx.get("type")}-${ctx.text("value")}`}
      type={ctx.get("type")}
      aria-label="Story input"
      placeholder={ctx.text("placeholder")}
      defaultValue={ctx.is("state", "empty") ? "" : ctx.text("value")}
      disabled={ctx.is("state", "disabled")}
      readOnly={ctx.is("state", "readonly")}
      aria-invalid={ctx.is("state", "invalid") ? true : undefined}
    />
  ),
})

export const Multiline = story({
  title: "Textarea",
  section: "Forms",
  description:
    "The multi-line text field: task and space descriptions, agent instructions, custom app prompts, the editable text in place. It grows with its content (field-sizing).",
  source: ["packages/ui/src/components/textarea.tsx"],
  dropped: "Data and Account (the caller owns the value). Focus is in the panel.",
  width: 480,
  controls: {
    state: states,
    value: control.text("Value", text.typical, {
      multiline: true,
      when: { state: ["filled", "invalid", "disabled", "readonly"] },
    }),
    placeholder: control.text("Placeholder", "What should the agent do?"),
    rows: control.select(
      "Height",
      [
        { value: "grow", label: "Grows with content" },
        { value: "fixed", label: "Capped (max-h-40, scrolls)" },
      ],
      "grow",
    ),
  },
  presets: [
    { label: "A paragraph", values: { value: text.paragraph } },
    {
      label: "Very long, grows",
      values: { value: `${text.paragraph}\n\n${text.paragraph}\n\n${text.paragraph}` },
      note: "With no cap it grows without limit: the caller has to set a max height.",
    },
    {
      label: "Very long, capped",
      values: { value: `${text.paragraph}\n\n${text.paragraph}\n\n${text.paragraph}`, rows: "fixed" },
    },
    { label: "Unbreakable", values: { value: text.unbreakable }, width: 320 },
    { label: "Right-to-left", values: { value: shape.mixed } },
  ],
  render: (ctx) => (
    <Textarea
      key={`${ctx.get("state")}-${ctx.text("value")}`}
      aria-label="Story textarea"
      placeholder={ctx.text("placeholder")}
      defaultValue={ctx.is("state", "empty") ? "" : ctx.text("value")}
      disabled={ctx.is("state", "disabled")}
      readOnly={ctx.is("state", "readonly")}
      aria-invalid={ctx.is("state", "invalid") ? true : undefined}
      className={ctx.is("rows", "fixed") ? "max-h-40" : undefined}
    />
  ),
})
