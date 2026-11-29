import { ColorDot } from "@ren/ui/color-dot"
import { labelColor } from "../../../../src/components/task-meta.js"
import { useRecorded } from "../../kit/data.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

interface Label {
  id: string
  name: string
  color: string | null
}

export default story({
  title: "Color dot",
  section: "Data display",
  description:
    "A label's colour as an 8px dot before its name: label chips on tasks, the label picker, the tasks page's label filter. The colour is the label's own, or one picked from its name when it has none (system labels).",
  source: ["packages/ui/src/components/color-dot.tsx"],
  dropped:
    "Data and Account: the dot takes a colour string; the labels below come from the recorded labels list. Quantity beyond the recording: a list of labels is the picker's story.",
  controls: {
    color: control.select(
      "Colour",
      [
        { value: "labels", label: "Every recorded label" },
        { value: "none", label: "No colour: picked from the name" },
        { value: "custom", label: "A custom hex" },
      ],
      "labels",
    ),
    hex: control.text("Hex", "#e5484d", { group: "Props", when: { color: ["custom"] } }),
    name: control.text("Label name", "bug", { when: { color: ["none", "custom"] } }),
  },
  presets: [
    { label: "Long name", values: { color: "none", name: text.sentences }, width: 320 },
    { label: "Emoji name", values: { color: "none", name: shape.emoji } },
  ],
  render: (ctx) => {
    const labels = useRecorded<{ items: Label[] }>("GET /labels").items
    const shown = ctx.is("color", "labels")
      ? labels
      : [{ id: "lbl", name: ctx.text("name"), color: ctx.is("color", "custom") ? ctx.text("hex") : null }]
    return (
      <ul className="flex flex-col gap-2 text-sm">
        {shown.map((label) => (
          <li key={label.id} className="flex items-center gap-2">
            <ColorDot color={labelColor(label.color, label.name)} />
            {label.name}
          </li>
        ))}
      </ul>
    )
  },
})
