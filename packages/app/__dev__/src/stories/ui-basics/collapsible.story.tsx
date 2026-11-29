import { IconChevronRight } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@ren/ui/collapsible"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const fields = [
  { label: "Base URL", value: "https://api.example.com/v2", help: "Every tool's path is joined to it." },
  { label: "Timeout (seconds)", value: "30", help: "A call that takes longer fails." },
  { label: "User agent", value: "Ren/1.0", help: "" },
  { label: "Retry on", value: "429, 502, 503", help: "Status codes that are retried once." },
]

export default story({
  title: "Collapsible",
  section: "Primitives",
  description:
    "A section that opens and closes under its trigger: “Advanced” in the custom app form, group headers in tasks and the app list, the timeline detail setting. The trigger and the content come from the caller.",
  source: ["packages/ui/src/components/collapsible.tsx"],
  dropped:
    "Data and Account (no data). The primitive has no look of its own: what changes is the caller's trigger (aria-expanded) and whether the panel is mounted. Disabled: no caller disables one.",
  width: 480,
  controls: {
    state: control.state(
      [
        { value: "closed", label: "Closed" },
        { value: "open", label: "Open" },
      ],
      "closed",
    ),
    count: control.quantity("Fields inside", 2, [0, 1, 2, 4, 12], { when: { state: ["open"] } }),
    label: control.text("Trigger label", "Advanced"),
  },
  presets: [
    { label: "Open, empty", values: { state: "open", count: 0 } },
    {
      label: "Long label, narrow",
      values: { label: text.sentences },
      width: 320,
      note: "The trigger is a button: its label never wraps and runs past a narrow container.",
    },
    { label: "Right-to-left", values: { label: shape.rtl, state: "open" } },
  ],
  render: (ctx) => (
    <Collapsible key={ctx.get("state")} defaultOpen={ctx.is("state", "open")}>
      <CollapsibleTrigger
        render={
          <Button type="button" variant="ghost" size="sm" className="group/disclosure -ml-2 text-muted-foreground" />
        }
      >
        <IconChevronRight
          data-icon="inline-start"
          className="transition-transform duration-150 ease-out group-aria-expanded/disclosure:rotate-90 motion-reduce:transition-none"
        />
        {ctx.text("label")}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <FieldGroup className="gap-4 pt-3">
          {Array.from({ length: ctx.number("count") }, (_unused, index) => {
            const field = fields[index % fields.length]!
            return (
              <Field key={index}>
                <FieldLabel htmlFor={`story-collapsible-${index}`}>{field.label}</FieldLabel>
                <Input id={`story-collapsible-${index}`} defaultValue={field.value} />
                {field.help ? <FieldDescription>{field.help}</FieldDescription> : null}
              </Field>
            )
          })}
        </FieldGroup>
      </CollapsibleContent>
    </Collapsible>
  ),
})
