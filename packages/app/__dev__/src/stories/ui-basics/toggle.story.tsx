import { IconLayoutColumns, IconLayoutRows, IconLock, IconMarkdown, IconTextWrap } from "@tabler/icons-react"
import { Toggle } from "@ren/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@ren/ui/toggle-group"
import { useState } from "react"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

function Pressable(props: { pressed: boolean; icon: "wrap" | "markdown" }) {
  const [pressed, setPressed] = useState(props.pressed)
  return (
    <Toggle
      size="sm"
      aria-label={props.icon === "wrap" ? "Wrap long lines" : "Show rendered Markdown"}
      pressed={pressed}
      onPressedChange={setPressed}
      className="text-muted-foreground"
    >
      {props.icon === "wrap" ? <IconTextWrap /> : <IconMarkdown />}
    </Toggle>
  )
}

export default story({
  title: "Toggle",
  section: "Primitives",
  description:
    "A button that stays pressed: “Wrap long lines” in a chat's diff tools, “Show rendered Markdown” in the file browser. Both are small icon toggles; the state is a preference or local view state.",
  source: ["packages/ui/src/components/toggle.tsx"],
  dropped:
    "Data and Account (no data). Content: icon only, no caller gives a toggle text. Other sizes, the outline variant, disabled and invalid: no standalone toggle uses them (the group's items do, see Toggle group). toggleVariants is the recipe ToggleGroupItem reuses.",
  controls: {
    pressed: control.state(
      [
        { value: "off", label: "Not pressed" },
        { value: "on", label: "Pressed" },
      ],
      "off",
    ),
    icon: control.select(
      "Toggle",
      [
        { value: "wrap", label: "Wrap long lines (diff tools)" },
        { value: "markdown", label: "Rendered Markdown (file browser)" },
      ],
      "wrap",
    ),
  },
  render: (ctx) => (
    <Pressable key={ctx.get("pressed")} pressed={ctx.is("pressed", "on")} icon={ctx.get<"wrap" | "markdown">("icon")} />
  ),
})

const decisions = [
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask" },
  { value: "deny", label: "Deny" },
]

const extra = ["Review", "Escalate", "Log only", "Notify", "Quarantine"]

function Group(props: {
  kind: "segmented" | "icons" | "swatches"
  value: string
  disabled: "none" | "locked" | "all"
  count: number
  first: string
}) {
  const [value, setValue] = useState(props.value)
  if (props.kind === "icons")
    return (
      <ToggleGroup
        size="sm"
        aria-label="Diff style"
        value={[value]}
        disabled={props.disabled === "all"}
        onValueChange={(next: ReadonlyArray<string>) => {
          const chosen = next.at(0)
          if (chosen) setValue(chosen)
        }}
      >
        <ToggleGroupItem value="allow" aria-label="Stacked diff" className="text-muted-foreground">
          <IconLayoutRows />
        </ToggleGroupItem>
        <ToggleGroupItem value="ask" aria-label="Split diff" className="text-muted-foreground">
          <IconLayoutColumns />
        </ToggleGroupItem>
      </ToggleGroup>
    )
  if (props.kind === "swatches")
    return (
      <ToggleGroup
        aria-label="Colour"
        spacing={1}
        value={[value]}
        disabled={props.disabled === "all"}
        onValueChange={(next: ReadonlyArray<string>) => {
          const chosen = next.at(0)
          if (chosen) setValue(chosen)
        }}
      >
        {["#e5484d", "#f76b15", "#ffc53d", "#30a46c", "#3e63dd", "#8e4ec6"].map((color, index) => (
          <ToggleGroupItem
            key={color}
            value={index === 0 ? "allow" : color}
            aria-label={color}
            className="size-7 min-w-7 rounded-full p-0"
          >
            <span className="size-4 rounded-full" style={{ background: color }} />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    )
  const options = [
    { value: "allow", label: props.first },
    ...decisions.slice(1),
    ...extra.slice(0, Math.max(0, props.count - 3)).map((label) => ({ value: label, label })),
  ].slice(0, Math.max(2, props.count))
  return (
    <ToggleGroup
      variant="outline"
      size="sm"
      spacing={0}
      aria-label="Run shell commands"
      value={[value]}
      onValueChange={(next: string[]) => {
        const chosen = next.at(0)
        if (chosen) setValue(chosen)
      }}
    >
      {options.map((option) => {
        const locked = props.disabled === "locked" && option.value === "allow"
        return (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            disabled={props.disabled === "all" || locked}
            className="px-3 text-muted-foreground aria-pressed:text-foreground"
          >
            {locked && option.value !== value ? <IconLock data-icon="inline-start" /> : null}
            {option.label}
          </ToggleGroupItem>
        )
      })}
    </ToggleGroup>
  )
}

export const Choice = story({
  title: "Toggle group",
  section: "Primitives",
  description:
    "Pressed buttons that pick one of a few: a permission rule's Allow / Ask / Deny, the custom app key's destination, the diff style (stacked or split) and the icon picker's colours. Options are the app's own; the value is a rule, a preference or a form value.",
  source: ["packages/ui/src/components/toggle-group.tsx", "packages/ui/src/components/toggle.tsx"],
  dropped:
    "Data and Account (the caller passes the value and decides what is locked). Multiple selection and a vertical group: no caller uses them.",
  controls: {
    kind: control.select(
      "Kind",
      [
        { value: "segmented", label: "Segmented, outline, joined (permission decision)" },
        { value: "icons", label: "Icon buttons (diff style)" },
        { value: "swatches", label: "Spaced swatches (icon colour)" },
      ],
      "segmented",
    ),
    value: control.state(
      [
        { value: "first", label: "First chosen" },
        { value: "second", label: "Second chosen" },
      ],
      "second",
      { label: "Value" },
    ),
    disabled: control.select(
      "Disabled",
      [
        { value: "none", label: "None" },
        {
          value: "locked",
          label: "First option locked by a stricter rule",
          note: "Shows a lock on the option it locks.",
        },
        { value: "all", label: "Whole group" },
      ],
      "none",
    ),
    count: control.quantity("Options", 3, [2, 3, 8], { when: { kind: ["segmented"] } }),
    first: control.text("First label", "Allow", { when: { kind: ["segmented"] } }),
  },
  presets: [
    { label: "Locked by space rule", values: { disabled: "locked", value: "second" } },
    { label: "Deny-only action", values: { count: 2 } },
    {
      label: "Eight options, narrow",
      values: { count: 8 },
      width: 320,
      note: "The group never wraps: it runs past the container.",
    },
    { label: "Long label", values: { first: text.typical }, width: 320 },
    { label: "Right-to-left", values: { first: shape.rtl } },
  ],
  render: (ctx) => {
    const kind = ctx.get<"segmented" | "icons" | "swatches">("kind")
    const value = ctx.is("value", "first") ? "allow" : kind === "swatches" ? "#f76b15" : "ask"
    return (
      <Group
        key={`${kind}-${value}-${ctx.number("count")}`}
        kind={kind}
        value={value}
        disabled={ctx.get<"none" | "locked" | "all">("disabled")}
        count={ctx.number("count")}
        first={ctx.text("first")}
      />
    )
  },
})
