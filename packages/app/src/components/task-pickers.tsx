import { Picker } from "./picker.js"
import type { AgentInfo, TaskInfo } from "@ren/client"
import type { Tasks } from "@ren/client/react"
import { Search } from "@ren/schema/search"
import type { SetTaskField } from "../lib/tasks.js"
import { useState, type ComponentProps, type ReactNode } from "react"
import { cn } from "cn"
import { Button, buttonVariants } from "@ren/ui/button"
import { ColorDot } from "@ren/ui/color-dot"
import { CommandGroup, CommandItem } from "@ren/ui/command"
import { Spinner } from "@ren/ui/spinner"
import { actionButton } from "./action-form.js"
import { reportFailure } from "../lib/errors.js"
import { RouterContext } from "../lib/router-context.js"
import { labelKey, useLabels } from "../lib/use-labels.js"
import { useMembers, type Member } from "../lib/use-members.js"
import { useAgents } from "../lib/use-agents.js"
import { useSpaces } from "../lib/use-spaces.js"
import { IconAgent } from "@ren/ui/heroicons"
import { PersonAvatar } from "./person-avatar.js"
import { IconAlertTriangle, IconCalendarDue, IconChevronDown, IconCube, IconPlus, IconTag } from "@tabler/icons-react"
import { TaskLayout } from "./task-layout.js"
import { Calendar } from "@ren/ui/calendar"
import { Separator } from "@ren/ui/separator"
import { civilDate, formatDate } from "@ren/ui/time"
import { Dropdown, DropdownChoices } from "@ren/ui/dropdown-menu"
import {
  PriorityIcon,
  StatusGlyph,
  UnassignedIcon,
  labelColor,
  priorityChoices,
  priorityLabelOf,
  statusChoices,
  statusOf,
} from "./task-meta.js"

type Fields = Tasks.Draft | TaskInfo
type Control = (control: Picker.Trigger) => ReactNode
type Selection = Pick<ComponentProps<typeof Picker.Options>, "value" | "onChange">

export const noAgent = {
  value: "none",
  label: "No agent",
  icon: (props: { className?: string }) => <IconAgent className={cn("text-muted-foreground/50", props.className)} />,
}
export const noOwner = { value: "none", label: "No assignee", icon: UnassignedIcon }
export const agentChoice = ({ id, name }: AgentInfo) => ({ value: id, label: name, icon: IconAgent })
export const ownerChoice = (member: Member) => ({
  value: member.id,
  label: member.name,
  icon: () => <PersonAvatar {...member} />,
})
const choice = ({ value, label, icon: Icon }: typeof noAgent) => ({ id: value, name: label, icon: <Icon /> })

function AgentOptions({ spaceId, ...selection }: Selection & { spaceId: string }) {
  const choices = [noAgent, ...useAgents(spaceId).agents.map(agentChoice)].map(choice)
  return (
    <Picker.Options {...selection} label="Agent" search="Search agents…" empty="No agent matches." choices={choices} />
  )
}

function PersonOptions(props: Selection) {
  const choices = [noOwner, ...useMembers().members.map(ownerChoice)].map(choice)
  return (
    <Picker.Options {...props} label="Assignee" search="Search people…" empty="No one matches." choices={choices} />
  )
}

function SpaceOptions(props: Selection & { heading: string; note?: string }) {
  const choices = useSpaces().joined.map((space) => ({ id: space.id, name: space.name, icon: <IconCube /> }))
  return <Picker.Options {...props} label="Space" search="Search space…" empty="No spaces match." choices={choices} />
}

function LabelOptions(props: { value: ReadonlyArray<string>; spaceId: string; onChange: (names: string[]) => void }) {
  const labels = useLabels(props.spaceId)
  const create = RouterContext.useAction((api) => api.label.create)
  const [query, setQuery] = useState("")
  const typed = query.trim()
  const selected = new Set(props.value.map(labelKey))
  const toggle = (name: string) =>
    props.onChange(
      selected.has(labelKey(name))
        ? props.value.filter((each) => labelKey(each) !== labelKey(name))
        : [...props.value, name],
    )
  const createLabel = () =>
    create.mutate(
      { ...(props.spaceId && { spaceId: props.spaceId }), name: typed },
      {
        onSuccess: (label) => {
          props.onChange([...props.value, label.name])
          setQuery("")
        },
        onError: reportFailure("Couldn’t create the label"),
      },
    )
  const choices = labels
    .filter((label) => Search.matches(typed, label.name))
    .map((label) => ({
      id: label.name,
      name: label.name,
      icon: <ColorDot color={labelColor(label.color, label.name)} />,
      content: <span className="min-w-0 flex-1 truncate">{label.name}</span>,
    }))
  return (
    <Picker.Options
      label="Labels"
      search="Search or create labels…"
      empty="No labels yet. Type a name to create one."
      remote={{ value: query, onValueChange: setQuery }}
      value={{ has: (name: string) => selected.has(labelKey(name)) }}
      choices={choices}
      onChange={toggle}
    >
      {typed && !labels.some((label) => labelKey(label.name) === labelKey(typed)) ? (
        <CommandGroup>
          <CommandItem value={`create ${typed}`} disabled={create.isPending} onSelect={createLabel}>
            {create.isPending ? <Spinner /> : <IconPlus className="text-muted-foreground" />}
            <span className="min-w-0 flex-1 truncate">
              Create <span className="font-medium">“{typed}”</span>
            </span>
          </CommandItem>
        </CommandGroup>
      ) : null}
    </Picker.Options>
  )
}

const noonUtc = (day: Date) => `${civilDate(day)}T12:00:00.000Z`

const menu = <V extends string>(control: Picker.Trigger, choices: ComponentProps<typeof DropdownChoices<V>>) => (
  <Dropdown trigger={control.trigger} label={control.children} className="w-44">
    <DropdownChoices {...choices} />
  </Dropdown>
)

const popup = (
  control: Picker.Trigger,
  value: string | null,
  onChange: (id: string | null) => void,
  options: (selection: Selection) => ReactNode,
) => (
  <Picker.Popup
    {...control}
    onChange={(id: string) => onChange(id === "none" ? null : id)}
    content={(select) => options({ value: value ?? "none", onChange: select })}
  />
)

export function taskControl(label: string, children: ReactNode, button: TriggerButton): Picker.Trigger {
  return { trigger: <Button variant="ghost" aria-label={label} {...button} />, children }
}

export function taskPickers(task: Fields, set: SetTaskField) {
  const due = task.dueAt ? new Date(task.dueAt) : undefined
  return {
    status: (control) => menu(control, { choices: statusChoices, value: task.status, onChange: set("status") }),
    priority: (control) =>
      menu(control, {
        choices: priorityChoices,
        value: task.priority ?? "none",
        onChange: (value) => set("priority")(value === "none" ? null : value),
      }),
    agent: (control) =>
      popup(control, task.agentId, set("agentId"), (selection) => (
        <AgentOptions {...selection} spaceId={task.spaceId} />
      )),
    owner: (control) => popup(control, task.ownerId, set("ownerId"), (selection) => <PersonOptions {...selection} />),
    due: (control) => (
      <Picker.Popup<string | null>
        {...control}
        className="w-auto gap-1 p-1.5"
        onChange={set("dueAt")}
        content={(pick) => (
          <>
            <Calendar
              mode="single"
              selected={due}
              {...(due && { defaultMonth: due })}
              onSelect={(day: Date | undefined) => pick(day ? noonUtc(day) : null)}
              className="p-0"
            />
            <Separator />
            <div className="flex gap-1">
              {actionButton("Today", () => pick(noonUtc(new Date())), { size: "sm" })}
              {task.dueAt ? actionButton("Clear", () => pick(null), { size: "sm" }) : null}
            </div>
          </>
        )}
      />
    ),
  } satisfies Record<string, Control>
}

type TriggerButton = Pick<ComponentProps<typeof Button>, "className" | "variant" | "size">
type Presentation = { className?: string; prompt?: string; suffix?: string; truncate?: boolean }
type Property = (
  label: string,
  name: string | undefined,
  icon: ReactNode,
  picker: Control,
  options?: Presentation,
) => ReactNode

type FieldsProps = { task: Fields; set: SetTaskField; render: Property; overdue: boolean; children: ReactNode }

function TaskPropertyFields({ task, set, render, overdue, children }: FieldsProps) {
  const pick = taskPickers(task, set)
  const agent = useAgents().agent(task.agentId)
  const owner = useMembers().member(task.ownerId)
  const avatar = owner ? <PersonAvatar {...owner} /> : <UnassignedIcon />
  const priority = task.priority === "none" ? null : task.priority
  const priorityName = task.priority === "none" ? undefined : priorityLabelOf(priority)
  return (
    <>
      {render("Status", statusOf(task.status).label, <StatusGlyph status={task.status} />, pick.status)}
      {render("Priority", priorityName, <PriorityIcon priority={priority} />, pick.priority)}
      {render("Agent", agent?.name, <IconAgent />, pick.agent, { truncate: true })}
      {render("Assignee", owner?.name, avatar, pick.owner, { truncate: true })}
      {children}
      {render(
        "Due date",
        task.dueAt ? formatDate(task.dueAt) : undefined,
        overdue ? <IconAlertTriangle className="text-destructive" /> : <IconCalendarDue />,
        pick.due,
        { prompt: "Set due date", ...(overdue && { suffix: ", overdue", className: "text-destructive" }) },
      )}
    </>
  )
}

export function taskControls(task: Fields, set: SetTaskField, { overdue } = { overdue: false }) {
  const detail = "canUpdate" in task
  const editable = !detail || task.canUpdate
  const presentation = (label: string, name: string | undefined, options: Presentation) => {
    const missing = detail ? !name : name === undefined
    const placeholder = detail ? options.prompt : label
    const prompt = editable && missing ? placeholder : undefined
    const value = name ?? prompt ?? `No ${label.toLowerCase()}`
    const suffix = options.suffix ?? ""
    const className = detail
      ? cn(TaskLayout.property, missing && "text-muted-foreground", options.className)
      : cn(!missing && "text-foreground")
    return { value, suffix, className, aria: prompt ?? `${label}: ${value}${suffix}` }
  }
  const render: Property = (label, name, icon, picker, options = {}) => {
    const { value, suffix, className, aria } = presentation(label, name, options)
    const children = (
      <>
        {icon}
        {detail && options.truncate ? <span className="truncate">{value}</span> : value}
      </>
    )
    if (!editable)
      return (
        <div data-property="" className={cn(buttonVariants({ variant: "ghost" }), className, "pointer-events-none")}>
          {children}
          {suffix ? <span className="sr-only">{suffix}</span> : null}
        </div>
      )
    return picker(taskControl(aria, children, detail ? { className } : { variant: "outline", size: "sm", className }))
  }
  const names = detail ? task.labels.map((label) => label.name) : task.labels
  const pickLabels: Control = (control) => (
    <Picker.Popup
      {...control}
      className="w-72 gap-0 p-0"
      content={() => <LabelOptions value={names} spaceId={task.spaceId} onChange={set("labels")} />}
    >
      {detail && names.length ? <IconPlus /> : control.children}
    </Picker.Popup>
  )
  const empty = names.length ? null : <span className="text-sm text-muted-foreground">No labels</span>
  const selected = !detail && names.length ? names.join(", ") : undefined
  const labels = editable ? render("Labels", selected, <IconTag />, pickLabels, { prompt: "Add label" }) : empty
  const location = detail
    ? { heading: "Move to a space", note: "Moving a task does not start work." }
    : { heading: "Create in a space" }
  const move: Control = (control) => (
    <Picker.Popup<string>
      {...control}
      onChange={set("spaceId")}
      content={(select) => <SpaceOptions {...location} value={task.spaceId} onChange={select} />}
    >
      {control.children}
      {detail ? null : <IconChevronDown className="text-muted-foreground" />}
    </Picker.Popup>
  )
  return {
    render,
    labels,
    space: (name: string) => render("Space", name, <IconCube />, move, { className: "font-medium", truncate: true }),
    fields: (
      <TaskPropertyFields task={task} set={set} render={render} overdue={overdue}>
        {detail ? null : labels}
      </TaskPropertyFields>
    ),
  }
}
