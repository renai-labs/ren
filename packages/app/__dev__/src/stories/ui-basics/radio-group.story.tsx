import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@ren/ui/field"
import { RadioGroup, RadioGroupItem } from "@ren/ui/radio-group"
import { useState } from "react"
import { people, shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const effects = [
  { value: "ask", title: "Ask first", caption: "Someone in the chat approves it. In automations it is refused." },
  { value: "deny", title: "Deny", caption: "Agents can’t do it." },
]

const accounts = (count: number, title: string, caption: string) => [
  ...Array.from({ length: count }, (_unused, index) => ({
    value: `account-${index}`,
    title: index === 0 ? title : people[index % people.length]!.name,
    caption: index === 0 ? caption : people[index % people.length]!.email,
  })),
  { value: "new", title: "Connect a new account", caption: "Sign in with another GitHub account." },
]

function Group(props: {
  layout: "list" | "cards"
  options: ReadonlyArray<{ value: string; title: string; caption: string }>
  value: string
  disabled: "none" | "one" | "all"
  inUse: boolean
}) {
  const [value, setValue] = useState(props.value)
  return (
    <FieldSet className="w-full text-left">
      <FieldLegend variant="label">{props.layout === "cards" ? "Connection" : "Effect"}</FieldLegend>
      <RadioGroup
        value={value}
        onValueChange={(next) => {
          if (typeof next === "string") setValue(next)
        }}
        disabled={props.disabled === "all"}
      >
        {props.options.map((option, index) => {
          const id = `story-radio-${option.value}`
          const disabled = props.disabled === "all" || (props.disabled === "one" && index === 0)
          if (props.layout === "list")
            return (
              <Field key={option.value} orientation="horizontal" data-disabled={disabled || undefined}>
                <RadioGroupItem value={option.value} id={id} disabled={disabled} />
                <FieldContent>
                  <FieldLabel htmlFor={id}>{option.title}</FieldLabel>
                  <FieldDescription>{option.caption}</FieldDescription>
                </FieldContent>
              </Field>
            )
          return (
            <FieldLabel key={option.value} htmlFor={id}>
              <Field orientation="horizontal" data-disabled={disabled || undefined}>
                <FieldContent>
                  <FieldTitle>
                    {option.title}
                    {props.inUse && index === 0 ? (
                      <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
                        In use
                      </span>
                    ) : null}
                  </FieldTitle>
                  <FieldDescription>{option.caption}</FieldDescription>
                </FieldContent>
                <RadioGroupItem id={id} value={option.value} disabled={disabled} />
              </Field>
            </FieldLabel>
          )
        })}
      </RadioGroup>
    </FieldSet>
  )
}

export default story({
  title: "Radio group",
  section: "Forms",
  description:
    "One choice of a few: a permission rule's effect (a list of radios with labels) and the app connection chooser in the profile dialog (choice cards, one per connected account, plus “Connect a new account”). Account names and captions come from the app's profiles.",
  source: ["packages/ui/src/components/radio-group.tsx", "packages/ui/src/components/field.tsx"],
  dropped:
    "Data and Account (the caller passes the options). Invalid: no caller marks a radio invalid. Quantity for the list layout: it always has the two effects. Nothing chosen: every caller starts with a value.",
  width: 440,
  controls: {
    layout: control.select(
      "Layout",
      [
        { value: "list", label: "List (permission effect)" },
        { value: "cards", label: "Choice cards (connection)" },
      ],
      "list",
    ),
    value: control.state(
      [
        { value: "first", label: "First chosen" },
        { value: "last", label: "Last chosen" },
      ],
      "first",
      { label: "Value" },
    ),
    disabled: control.select(
      "Disabled",
      [
        { value: "none", label: "None" },
        { value: "one", label: "First option (deny-only rule)" },
        { value: "all", label: "Whole group (saving)" },
      ],
      "none",
    ),
    inUse: control.boolean("First account in use", false, { when: { layout: ["cards"] } }),
    count: control.quantity("Accounts", 2, [0, 1, 2, 6, 24], { when: { layout: ["cards"] } }),
    title: control.text("First account", "renai-labs", { when: { layout: ["cards"] } }),
    caption: control.text("First caption", "Connected by Priya Raman · 3 spaces", { when: { layout: ["cards"] } }),
  },
  presets: [
    { label: "Deny-only rule", values: { disabled: "one", value: "last" } },
    { label: "Connection chooser", values: { layout: "cards", inUse: true } },
    { label: "No accounts yet", values: { layout: "cards", count: 0, value: "last" } },
    {
      label: "Long account, narrow",
      values: { layout: "cards", title: text.sentences, caption: text.sentences },
      width: 320,
    },
    {
      label: "Unbreakable account",
      values: { layout: "cards", title: text.identifier, caption: people[5].email },
      width: 320,
    },
    { label: "Right-to-left", values: { layout: "cards", title: shape.rtl, caption: shape.mixed } },
  ],
  render: (ctx) => {
    const options = ctx.is("layout", "cards")
      ? accounts(ctx.number("count"), ctx.text("title"), ctx.text("caption"))
      : effects
    const value = ctx.is("value", "last") ? options[options.length - 1]!.value : options[0]!.value
    return (
      <Group
        key={`${ctx.get("layout")}-${value}-${options.length}`}
        layout={ctx.get<"list" | "cards">("layout")}
        options={options}
        value={value}
        disabled={ctx.get<"none" | "one" | "all">("disabled")}
        inUse={ctx.on("inUse")}
      />
    )
  },
})
