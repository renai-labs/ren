import { IconCircleCheck, IconX } from "@tabler/icons-react"
import { Badge, badgeVariants } from "@ren/ui/badge"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const variants = ["default", "secondary", "outline", "destructive", "ghost", "link"] as const

export default story({
  title: "Badge",
  section: "Primitives",
  description:
    "A short status, category or count beside a title or in a table cell: app categories, “Unsaved”, status badges, label chips, a chat's model. The text comes from the caller, often from data (a category, a label's name).",
  source: ["packages/ui/src/components/badge.tsx"],
  dropped:
    "Data and Account (it has no data). Invalid (aria-invalid styles exist but no caller sets it). Quantity: a row of badges is its caller's layout. badgeVariants is the same recipe used on a non-badge element; the Link render covers it.",
  controls: {
    variant: control.select("Variant", variants, "secondary"),
    element: control.select(
      "Element",
      [
        { value: "span", label: "Text (span)" },
        { value: "link", label: "Link (render a): hover tints" },
        { value: "recipe", label: "badgeVariants on a button" },
      ],
      "span",
    ),
    icon: control.select("Icon", ["none", "leading", "trailing"], "none"),
    label: control.text("Label", "Unsaved"),
  },
  presets: [
    { label: "Category", values: { variant: "outline", label: "Developer tools" } },
    { label: "Error", values: { variant: "destructive", label: "Failed", icon: "leading" } },
    {
      label: "Long label",
      values: { label: text.sentences },
      width: 320,
      note: "A badge never wraps: it clips its own text with no ellipsis and runs past a narrow container.",
    },
    { label: "Unbreakable", values: { label: text.identifier }, width: 320 },
    { label: "Count", values: { variant: "default", label: shape.numbers[3] } },
    { label: "Emoji", values: { label: shape.emoji } },
  ],
  render: (ctx) => {
    const variant = ctx.get<(typeof variants)[number]>("variant")
    const content = (
      <>
        {ctx.is("icon", "leading") ? <IconCircleCheck data-icon="inline-start" /> : null}
        {ctx.text("label")}
        {ctx.is("icon", "trailing") ? <IconX data-icon="inline-end" /> : null}
      </>
    )
    if (ctx.is("element", "recipe"))
      return (
        <button type="button" className={badgeVariants({ variant })}>
          {content}
        </button>
      )
    return (
      <Badge
        variant={variant}
        {...(ctx.is("element", "link")
          ? { render: <a href="#badge" onClick={(event) => event.preventDefault()} /> }
          : {})}
      >
        {content}
      </Badge>
    )
  },
})
