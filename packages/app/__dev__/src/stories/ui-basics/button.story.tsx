import { IconChevronDown, IconPlus } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Spinner } from "@ren/ui/spinner"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const variants = ["default", "outline", "secondary", "ghost", "destructive", "link"] as const
const sizes = ["default", "sm", "icon", "icon-sm"] as const

export default story({
  title: "Button",
  section: "Primitives",
  description:
    "Every action in the app: page and dialog actions, toolbar and row icons, menu triggers. A pill in dark mode; variants and sizes come from props.",
  source: ["packages/ui/src/components/button.tsx"],
  dropped: "Quantity (a single control). Data and Account (it has no data).",
  controls: {
    variant: control.select("Variant", variants, "default"),
    size: control.select("Size", sizes, "default"),
    icon: control.select("Icon", ["none", "leading", "trailing"], "none"),
    state: control.state([
      "default",
      "disabled",
      { value: "busy", label: "Busy (spinner, disabled)" },
      { value: "expanded", label: "Menu open" },
    ]),
    label: control.text("Label", "New task"),
  },
  presets: [
    { label: "Icon button", values: { size: "icon", variant: "ghost" } },
    { label: "Destructive, busy", values: { variant: "destructive", state: "busy", label: "Deleting" } },
    {
      label: "Long label, narrow",
      values: { label: text.sentences, icon: "leading" },
      width: 320,
      note: "A label wider than its container runs past it: buttons never wrap or truncate.",
    },
    { label: "Right-to-left", values: { label: shape.rtl, icon: "trailing" } },
  ],
  render: (ctx) => {
    const size = ctx.get<(typeof sizes)[number]>("size")
    const iconOnly = size === "icon" || size === "icon-sm"
    const busy = ctx.is("state", "busy")
    const expanded = ctx.is("state", "expanded")
    return (
      <Button
        variant={ctx.get<(typeof variants)[number]>("variant")}
        size={size}
        disabled={busy || ctx.is("state", "disabled")}
        aria-expanded={expanded ? true : undefined}
        aria-haspopup={expanded ? "menu" : undefined}
        aria-label={iconOnly ? ctx.text("label") : undefined}
      >
        {busy ? <Spinner data-icon="inline-start" /> : null}
        {iconOnly && !busy ? <IconPlus /> : null}
        {!iconOnly && !busy && ctx.is("icon", "leading") ? <IconPlus data-icon="inline-start" /> : null}
        {iconOnly ? null : ctx.text("label")}
        {!iconOnly && ctx.is("icon", "trailing") ? <IconChevronDown data-icon="inline-end" /> : null}
      </Button>
    )
  },
})
