import { useId, type ComponentProps, type ReactNode } from "react"
import { IconCube, IconLineDashed } from "@tabler/icons-react"
import { Badge } from "@ren/ui/badge"
import { cn } from "cn"
import { Task } from "@ren/schema/task"
import { Record, Schema } from "effect"
import { ColorDot } from "@ren/ui/color-dot"

type GlyphProps = { className?: string | undefined; "aria-label"?: string | undefined }

function Glyph(props: GlyphProps & { children: ReactNode; viewBox?: string }) {
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an inline SVG glyph with a label
    <svg viewBox="0 0 16 16" role="img" {...props} />
  )
}

export function StatusGlyph(props: { status: string; className?: string | undefined }) {
  const { ring, color, label } = statusOf(props.status)
  const mask = useId()
  return (
    <Glyph viewBox="-1 -1 16 16" className={cn("size-4 shrink-0", color, props.className)} aria-label={label}>
      {ring === "complete" || ring === "dismissed" ? (
        <>
          <mask id={mask}>
            <circle cx="7" cy="7" r="7" fill="white" />
            <path
              d={ring === "complete" ? "M4 7.2 5.9 9.1 10 5" : "M4.75 4.75 9.25 9.25M9.25 4.75 4.75 9.25"}
              fill="none"
              stroke="black"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </mask>
          <circle cx="7" cy="7" r="7" fill="currentColor" mask={`url(#${mask})`} />
        </>
      ) : (
        <circle
          cx="7"
          cy="7"
          r="6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray={ring === "dashed" ? "1.4 1.74" : undefined}
        />
      )}
      {ring === "half" ? <path fill="currentColor" d="M7 3a4 4 0 0 1 0 8Z" /> : null}
    </Glyph>
  )
}

const heights = [6, 9, 12]

export function PriorityIcon(props: { priority: string | null; className?: string | undefined }) {
  const className = cn("size-4 shrink-0 text-muted-foreground", props.className)
  if (!props.priority) return <IconLineDashed aria-label="No priority" className={className} />
  const level = isPriority(props.priority) ? priorityLevels[props.priority] : 0
  return (
    <Glyph className={className} aria-label={props.priority}>
      {heights.map((height, index) => (
        <rect
          key={height}
          x={1.5 + 5 * index}
          y={level ? 14 - height : 7.25}
          width="3"
          height={level ? height : 1.5}
          rx={level ? 1 : 0.5}
          fill="currentColor"
          opacity={level && index >= level ? 0.5 : 1}
        />
      ))}
    </Glyph>
  )
}

export function UnassignedIcon(props: GlyphSize) {
  return (
    <Glyph className={cn("size-4 text-muted-foreground", props.className)} aria-label="No assignee">
      <g fill="none" stroke="currentColor" strokeLinecap="round">
        <circle cx="8" cy="8" r="7.1" strokeWidth="1.3" strokeDasharray="2.2 1.6" />
        <path d="M4.4 12.4a4.3 4.3 0 0 1 7.2 0" strokeWidth="1.5" />
      </g>
      <circle cx="8" cy="6.6" r="2.2" fill="currentColor" />
    </Glyph>
  )
}

const statuses = {
  backlog: { label: Task.statusLabels.backlog, ring: "dashed", color: "text-muted-foreground" },
  todo: { label: Task.statusLabels.todo, ring: "empty", color: "text-muted-foreground" },
  in_progress: { label: Task.statusLabels.in_progress, ring: "half", color: "text-chart-3" },
  done: { label: Task.statusLabels.done, ring: "complete", color: "text-chart-6" },
  dismissed: { label: Task.statusLabels.dismissed, ring: "dismissed", color: "text-muted-foreground" },
} as const

const priorityLevels = { low: 1, medium: 2, high: 3 } as const

type GlyphSize = Pick<GlyphProps, "className">

export const isStatus = Schema.is(Task.Status)
export const isPriority = Schema.is(Task.Priority)
export const statusOf = (value: string) => (isStatus(value) ? statuses[value] : statuses.todo)
export const priorityLabelOf = (value: string | null) =>
  isPriority(value) ? Task.priorityLabels[value] : "No priority"

export const statusChoices = Task.Status.literals.map((value) => ({
  value,
  label: statuses[value].label,
  icon: (props: GlyphSize) => <StatusGlyph status={value} {...props} />,
}))

export const priorityChoices = (["none", ...Record.keys(Task.priorityLabels)] as const).map((value) => ({
  value,
  label: priorityLabelOf(value),
  icon: (props: GlyphSize) => <PriorityIcon priority={value === "none" ? null : value} {...props} />,
}))

export const labelColor = (color: string | null | undefined, name?: string) => {
  if (color) return color
  if (!name) return "var(--muted-foreground)"
  let hash = 0
  for (const char of name.toLowerCase()) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 9973
  return `var(--chart-${(hash % 6) + 1})`
}

export function TaskBadge({ name, children, ...props }: ComponentProps<typeof Badge> & { name?: string }) {
  return (
    <Badge variant="outline" title={name} {...props}>
      {children}
      {name !== undefined ? <span className="truncate">{name}</span> : null}
    </Badge>
  )
}

export function SpaceBadge(props: { name: string; className?: string }) {
  return (
    <TaskBadge name={props.name} className={cn("max-w-40 min-w-0", props.className)}>
      <IconCube className="shrink-0" />
    </TaskBadge>
  )
}

export function LabelBadge(props: { name: string; color?: string | null | undefined; className?: string }) {
  return (
    <TaskBadge name={props.name} className={cn("max-w-full min-w-0", props.className)}>
      <ColorDot color={labelColor(props.color, props.name)} />
    </TaskBadge>
  )
}
