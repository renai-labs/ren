import type { SessionTasks } from "@ren/chat"
import { IconCircle, IconCircleCheck, IconCircleDot, IconCircleX, IconListCheck } from "@tabler/icons-react"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@ren/ui/trace"

const icons = {
  pending: <IconCircle />,
  in_progress: <IconCircleDot />,
  completed: <IconCircleCheck />,
  cancelled: <IconCircleX />,
} as const

export function Queue(props: { tasks: ReadonlyArray<SessionTasks.Task>; running: boolean }) {
  const done = props.tasks.filter((task) => task.status === "completed").length
  const current = props.tasks.find((task) => task.status === "in_progress")
  const running = props.running && current ? "running" : undefined
  const status = { pending: "pending", in_progress: running, completed: undefined, cancelled: undefined } as const
  return (
    <div
      data-slot="chat-todos"
      className="ui-surface-card bg-(--ui-raised) px-(--ui-space-xl) py-(--ui-gutter) [&_[data-slot=trace-line]]:min-h-(--ui-ctl-sm) [&_[data-slot=trace-line]]:ui-text-small [&_[data-slot=trace-line]]:ui-ink-muted"
    >
      <Trace>
        <TraceCollapsible defaultOpen>
          <TraceCollapsibleTrigger>
            <TraceLine status={running}>
              <TraceIcon>
                <IconListCheck />
              </TraceIcon>
              <TraceTitle className="ui-ink-secondary">{current?.content ?? "To-dos"}</TraceTitle>
              <TraceDescription>
                {done} of {props.tasks.length}
              </TraceDescription>
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent className="mt-(--ui-space-xs) ps-(--ui-icon-sm)">
            <Trace className="max-h-48 overflow-y-auto overscroll-contain">
              {props.tasks.map((task) => (
                <TraceLine key={task.id} status={status[task.status]}>
                  <TraceIcon>{icons[task.status]}</TraceIcon>
                  <TraceTitle className={task.status === "cancelled" ? "line-through" : undefined}>
                    {task.content}
                  </TraceTitle>
                </TraceLine>
              ))}
            </Trace>
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
    </div>
  )
}
