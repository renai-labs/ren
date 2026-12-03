import { IconArrowUp, IconEye, IconEyeOff, IconPaperclip, IconSearch, IconX } from "@tabler/icons-react"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
  InputGroupTextarea,
} from "@ren/ui/input-group"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const kinds = [
  { value: "search", label: "Search (leading icon, clear button)" },
  { value: "password", label: "Password (show/hide button)" },
  { value: "link", label: "Link (prefix and suffix text)" },
  { value: "composer", label: "Composer (textarea and toolbar)" },
] as const
type Kind = (typeof kinds)[number]["value"]

const placeholders: Record<Kind, string> = {
  search: "Search apps",
  password: "Password",
  link: "pricing-calculator",
  composer: "Ask Ren anything",
}

export default story({
  title: "Input group",
  section: "Forms",
  description:
    "A field with parts inside its border: the search boxes in dialogs and pickers, the password field on sign-in, the artifact link field (https:// … .ren.app), the chat skeleton's composer. The value is typed by the user; the suffix comes from the artifact's host.",
  source: ["packages/ui/src/components/input-group.tsx"],
  dropped:
    "Data and Account (the caller owns the value). A block-start addon: no caller puts one above the field. The live chat composer has its own story.",
  width: 420,
  controls: {
    kind: control.select("Kind", kinds, "search"),
    state: control.state(
      [
        { value: "empty", label: "Empty: placeholder" },
        { value: "filled", label: "Filled" },
        { value: "invalid", label: "Invalid" },
        { value: "disabled", label: "Disabled" },
      ],
      "empty",
    ),
    shown: control.boolean("Password shown", false, { when: { kind: ["password"] } }),
    value: control.text("Value", "github", { when: { state: ["filled", "invalid", "disabled"] } }),
    suffix: control.text("Suffix", "ren.app", { when: { kind: ["link"] } }),
  },
  presets: [
    { label: "Search, typed", values: { state: "filled", value: "github" } },
    {
      label: "Password, shown",
      values: { kind: "password", state: "filled", value: "correct horse battery", shown: true },
    },
    { label: "Link, taken", values: { kind: "link", state: "invalid", value: "pricing-calculator" } },
    {
      label: "Long suffix, narrow",
      values: { kind: "link", state: "filled", value: "pricing", suffix: text.identifier },
      width: 320,
      note: "The suffix never shrinks: a long host squeezes the input to nothing.",
    },
    { label: "Composer, long prompt", values: { kind: "composer", state: "filled", value: text.paragraph } },
    { label: "Right-to-left", values: { state: "filled", value: shape.rtl } },
  ],
  render: (ctx) => {
    const kind = ctx.get<Kind>("kind")
    const disabled = ctx.is("state", "disabled")
    const invalid = ctx.is("state", "invalid") ? true : undefined
    const value = ctx.is("state", "empty") ? "" : ctx.text("value")
    const key = `${kind}-${ctx.get("state")}-${value}`
    if (kind === "composer")
      return (
        <InputGroup layout="editor" key={key}>
          <InputGroupTextarea
            aria-label="Message"
            placeholder={placeholders.composer}
            defaultValue={value}
            disabled={disabled}
            aria-invalid={invalid}
            className="max-h-48 min-h-20"
          />
          <InputGroupAddon align="block-end">
            <InputGroupButton size="icon-xs" aria-label="Attach files" disabled={disabled}>
              <IconPaperclip />
            </InputGroupButton>
            <InputGroupText className="ml-auto">Sonnet 4.5</InputGroupText>
            <InputGroupButton size="icon-xs" variant="default" aria-label="Send" disabled={disabled || !value}>
              <IconArrowUp />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      )
    return (
      <InputGroup key={key}>
        {kind === "search" ? (
          <InputGroupAddon>
            <IconSearch />
          </InputGroupAddon>
        ) : null}
        {kind === "link" ? (
          <InputGroupAddon>
            <InputGroupText>https://</InputGroupText>
          </InputGroupAddon>
        ) : null}
        <InputGroupInput
          aria-label={placeholders[kind]}
          type={kind === "password" && !ctx.on("shown") ? "password" : "text"}
          placeholder={placeholders[kind]}
          defaultValue={value}
          disabled={disabled}
          aria-invalid={invalid}
          className={kind === "link" && ctx.text("suffix") ? "pr-0.5" : undefined}
        />
        {kind === "link" && ctx.text("suffix") ? (
          <InputGroupAddon align="inline-end">
            <InputGroupText>.{ctx.text("suffix")}</InputGroupText>
          </InputGroupAddon>
        ) : null}
        {kind === "search" && value ? (
          <InputGroupAddon align="inline-end">
            <InputGroupButton size="icon-xs" aria-label="Clear search" disabled={disabled}>
              <IconX />
            </InputGroupButton>
          </InputGroupAddon>
        ) : null}
        {kind === "password" ? (
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-xs"
              aria-label={ctx.on("shown") ? "Hide password" : "Show password"}
              aria-pressed={ctx.on("shown")}
              disabled={disabled}
            >
              {ctx.on("shown") ? <IconEyeOff /> : <IconEye />}
            </InputGroupButton>
          </InputGroupAddon>
        ) : null}
      </InputGroup>
    )
  },
})
