import { Field, FieldError, FieldLabel } from "@ren/ui/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@ren/ui/select"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const zones = [
  "Europe/Berlin",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
  "Asia/Tokyo",
  "Asia/Kolkata",
  "Australia/Sydney",
  "UTC",
] as const

export default story({
  title: "Select",
  section: "Forms",
  description:
    "The native-feeling single choice in forms and settings rows (time zone, run-as, roles, intervals): Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectLabel, SelectItem and SelectSeparator; SelectScrollUpButton and SelectScrollDownButton appear when the list is taller than the window.",
  source: ["packages/ui/src/components/select.tsx"],
  dropped:
    "Data and Account (callers pass the items). No app caller uses SelectLabel or SelectSeparator today; they are shown under Groups.",
  overlay: true,
  width: 960,
  height: 640,
  controls: {
    state: control.state([
      { value: "closed", label: "Closed" },
      { value: "open", label: "Open" },
      { value: "disabled", label: "Disabled" },
      { value: "invalid", label: "Invalid (aria-invalid, with an error)" },
    ]),
    size: control.select("Size", ["default", "sm"], "default"),
    value: control.boolean("A value is chosen (else the placeholder)", true),
    align: control.boolean("Open over the trigger (alignItemWithTrigger)", false),
    groups: control.boolean("Groups with labels and a separator", false),
    disabledItem: control.boolean("A disabled item", false),
    first: control.text("First item label", "Europe/Berlin"),
    placeholder: control.text("Placeholder", "Choose a time zone"),
    count: control.quantity("Items", 8, [1, 8, 40, 400]),
  },
  presets: [
    { label: "Placeholder", values: { value: false } },
    { label: "Long list, scroll arrows", values: { state: "open", count: 400, align: true } },
    { label: "Grouped", values: { state: "open", groups: true } },
    {
      label: "Long label",
      values: { first: text.sentences },
      note: "In a full-width trigger the value is cut at the chevron with no ellipsis; options are cut before the check.",
    },
    { label: "Unbreakable label", values: { first: text.unbreakable, state: "open" } },
    { label: "Right-to-left", values: { first: shape.rtl, placeholder: shape.rtl } },
  ],
  render: (ctx) => {
    const count = Math.max(1, ctx.number("count"))
    const values = Array.from({ length: count }, (_unused, index) =>
      index === 0
        ? ctx.text("first")
        : index < zones.length
          ? zones[index]!
          : `${zones[index % zones.length]} ${Math.floor(index / zones.length) + 1}`,
    )
    const items = values.map((value) => ({ value, label: value }))
    const invalid = ctx.is("state", "invalid")
    const list = (slice: ReadonlyArray<string>) =>
      slice.map((value) => (
        <SelectItem key={value} value={value} disabled={ctx.on("disabledItem") && value === values[1]}>
          {value}
        </SelectItem>
      ))
    const half = Math.ceil(values.length / 2)
    return (
      <div style={{ display: "grid", placeItems: "center", height: 640 }}>
        <Field className="w-80" data-invalid={invalid || undefined}>
          <FieldLabel htmlFor="select-zone">Time zone</FieldLabel>
          <Select
            items={items}
            defaultValue={ctx.on("value") ? values[0] : null}
            defaultOpen={ctx.is("state", "open")}
            disabled={ctx.is("state", "disabled")}
          >
            <SelectTrigger
              id="select-zone"
              size={ctx.get<"default" | "sm">("size")}
              aria-invalid={invalid || undefined}
            >
              <SelectValue placeholder={ctx.text("placeholder")} />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={ctx.on("align")}>
              {ctx.on("groups") ? (
                <>
                  <SelectGroup>
                    <SelectLabel>Europe and Asia</SelectLabel>
                    {list(values.slice(0, half))}
                  </SelectGroup>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel>Americas and the rest</SelectLabel>
                    {list(values.slice(half))}
                  </SelectGroup>
                </>
              ) : (
                <SelectGroup>{list(values)}</SelectGroup>
              )}
            </SelectContent>
          </Select>
          {invalid ? <FieldError>Choose a time zone so schedules run at the right hour.</FieldError> : null}
        </Field>
      </div>
    )
  },
})
