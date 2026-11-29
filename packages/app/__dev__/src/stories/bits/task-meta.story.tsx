import { LabelBadge, PriorityIcon, SpaceBadge, StatusGlyph, StatusIcon, UnassignedIcon } from "../../../../src/components/task-meta.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"

const statusOptions = [
  { value: "todo", label: "Todo" },
  { value: "backlog", label: "Backlog" },
  { value: "in_progress", label: "In progress" },
  { value: "done", label: "Done" },
  { value: "dismissed", label: "Dismissed" },
  { value: "archived", label: "A status the app does not know (drawn as Todo)" },
] as const

export default story({
  title: "Task status, priority and assignee glyphs",
  section: "Tasks",
  description:
    "The 16px glyphs a task is read by in rows, board cards, pickers, filters and the task page: the status ring (StatusIcon from a task, StatusGlyph from a status value), the priority bars (PriorityIcon) and the dashed person for no assignee (UnassignedIcon). Values come from the task.",
  source: ["packages/app/src/components/task-meta.tsx"],
  dropped: "Data and Account: the caller passes the values. Content and Quantity: glyphs with no text.",
  controls: {
    status: control.select("Status", statusOptions, "in_progress"),
    from: control.select(
      "Status component",
      [
        { value: "glyph", label: "StatusGlyph (a status value)" },
        { value: "icon", label: "StatusIcon (a task)" },
      ],
      "glyph",
    ),
    priority: control.select(
      "Priority",
      [
        { value: "none", label: "No priority (dash)" },
        { value: "low", label: "Low" },
        { value: "medium", label: "Medium" },
        { value: "high", label: "High" },
        { value: "urgent", label: "A priority the app does not know (empty bars)" },
      ],
      "medium",
    ),
    assignee: control.boolean("Show the no-assignee glyph", true),
    big: control.boolean("Drawn larger (24px, to inspect the drawing)", false),
  },
  presets: [
    { label: "Done, high", values: { status: "done", priority: "high" } },
    { label: "Backlog, no priority", values: { status: "backlog", priority: "none" } },
    { label: "Dismissed", values: { status: "dismissed", priority: "low" } },
  ],
  render: (ctx) => {
    const size = ctx.on("big") ? "size-6" : undefined
    const status = ctx.get("status")
    return (
      <span className="flex items-center gap-3">
        {ctx.is("from", "icon") ? <StatusIcon task={{ status: status as "todo" }} /> : <StatusGlyph status={status} className={size} />}
        <PriorityIcon priority={ctx.is("priority", "none") ? null : ctx.get("priority")} className={size} />
        {ctx.on("assignee") ? <UnassignedIcon className={size} /> : null}
      </span>
    )
  },
})

const labels = [
  { name: "bug", color: "#e5484d" },
  { name: "feature", color: "#3e63dd" },
  { name: "design", color: "#8e4ec6" },
  { name: "performance", color: "#ffc53d" },
  { name: "tech debt", color: "#a18072" },
  { name: "onboarding", color: "#30a46c" },
  { name: "infra", color: "#6b7280" },
  { name: "security", color: "#f76b15" },
] as const

export const Badges = story({
  title: "Label and space badges",
  section: "Tasks",
  description:
    "The pills on task rows, board cards and the task page: a label with its colour dot (LabelBadge) and the task's space (SpaceBadge, up to 160px). Labels and space names come from the labels and spaces lists.",
  source: ["packages/app/src/components/task-meta.tsx"],
  dropped: "Data and Account: the caller passes names and colours; loading and failure belong to the lists.",
  width: 520,
  controls: {
    label: control.text("Label name", "bug"),
    color: control.select(
      "Label colour",
      [
        { value: "own", label: "The label's colour" },
        { value: "none", label: "No colour (picked from the name)" },
      ],
      "own",
    ),
    labels: control.quantity("Other labels", 2, [0, 1, 2, 8, 30]),
    rowWidth: control.boolean("Row cap (max 128px each, as in a task row)", true),
    space: control.text("Space name", "Engineering"),
  },
  presets: [
    { label: "Long label and space", values: { label: text.sentences, space: text.sentences } },
    { label: "Unbreakable names", values: { label: text.unbreakable, space: text.unbreakable } },
    { label: "Many labels, narrow", values: { labels: 8 }, width: 280 },
    { label: "Emoji and RTL", values: { label: shape.emoji, space: shape.rtl, color: "none" } },
    { label: "Empty names", values: { label: text.empty, space: text.empty }, note: "An empty pill: only the dot or the cube shows." },
  ],
  render: (ctx) => {
    const className = ctx.on("rowWidth") ? "max-w-32" : undefined
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <LabelBadge
          name={ctx.text("label")}
          color={ctx.is("color", "own") ? "#e5484d" : null}
          className={className}
        />
        {Array.from({ length: ctx.number("labels") }, (_unused, index) => labels[(index + 1) % labels.length]!).map((label, index) => (
          <LabelBadge
            key={`${label.name}-${index}`}
            name={label.name}
            color={ctx.is("color", "own") ? label.color : null}
            className={className}
          />
        ))}
        <SpaceBadge name={ctx.text("space")} />
      </span>
    )
  },
})
