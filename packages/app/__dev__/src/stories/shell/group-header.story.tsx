import { IconCircle, IconCircleCheck, IconCircleDashed, IconPlus, IconProgress } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Collapsible, CollapsibleContent } from "@ren/ui/collapsible"
import { GroupHeader } from "../../../../src/components/group-header.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const icons = { backlog: IconCircleDashed, todo: IconCircle, in_progress: IconProgress, done: IconCircleCheck } as const

export default story({
  title: "Group header",
  section: "Data display",
  description:
    "The sticky bar above each group of a grouped list (GroupHeader), on the Tasks page grouped by status, priority, assignee or space: a collapse chevron, the group's icon, label and count, and an optional add button. The status tone colours it in dark mode.",
  source: ["packages/app/src/components/group-header.tsx"],
  dropped: "Data and Account: the caller passes the label, count and action.",
  width: 960,
  controls: {
    tone: control.select(
      "Status (tone)",
      [
        { value: "backlog", label: "Backlog" },
        { value: "todo", label: "Todo" },
        { value: "in_progress", label: "In progress (tone)" },
        { value: "done", label: "Done (tone)" },
        { value: "none", label: "No tone (grouped by something else)" },
      ],
      "todo",
    ),
    open: control.boolean("Expanded", true),
    action: control.boolean("Add button", true),
    label: control.text("Label", "Todo"),
    count: control.quantity("Count", 26, [0, 1, 26, 9999]),
  },
  presets: [
    {
      label: "Long label, narrow",
      values: { label: text.sentences },
      width: 320,
      note: "The label truncates; the count stays.",
    },
    { label: "Unbreakable", values: { label: text.unbreakable } },
    { label: "Right-to-left", values: { label: shape.rtl } },
  ],
  render: (ctx) => {
    const tone = ctx.get<keyof typeof icons | "none">("tone")
    return (
      <Collapsible defaultOpen={ctx.on("open")}>
        <GroupHeader
          label={ctx.text("label")}
          icon={tone === "none" ? IconCircle : icons[tone]}
          count={ctx.number("count")}
          tone={tone === "none" ? undefined : tone}
          action={
            ctx.on("action") ? (
              <Button variant="ghost" size="icon-sm" aria-label={`New task in ${ctx.text("label")}`}>
                <IconPlus />
              </Button>
            ) : undefined
          }
        />
        <CollapsibleContent>
          <div className="h-16" />
        </CollapsibleContent>
      </Collapsible>
    )
  },
})
