import { TaskLink, TaskScopeProvider, TasksLink } from "../../../../src/features/tasks/task-scope.js"
import { shape, text } from "../../kit/samples.js"
import { control, story } from "../../kit/story.js"
import { ids } from "./task-shape.js"

export default story({
  title: "Task links by scope",
  section: "Tasks",
  description:
    "TaskScopeProvider, TaskLink and TasksLink: the links every task row, card and breadcrumb uses. Inside a space's tasks they point to /spaces/:spaceId/tasks/…, everywhere else to /tasks/…; they take the look of where they are placed.",
  source: ["packages/app/src/features/tasks/task-scope.tsx", "packages/app/src/features/tasks/task-scope-context.ts"],
  dropped:
    "Data and Account: plain links with no data. Their real looks are in the Task row, Task board and Task page stories; hover a link to see where it goes.",
  controls: {
    scope: control.select(
      "Scope",
      [
        { value: "all", label: "All tasks (/tasks)" },
        { value: "space", label: "A space's tasks (/spaces/…/tasks)" },
      ],
      "all",
    ),
    title: control.text("Task title", "Brain reconnect loop after laptop sleep drops the first message"),
  },
  presets: [
    { label: "Long title, narrow", values: { title: text.sentences }, width: 320 },
    { label: "Right-to-left", values: { title: shape.rtl } },
  ],
  at: "/tasks",
  render: (ctx) => (
    <TaskScopeProvider spaceId={ctx.is("scope", "space") ? ids.engineering : undefined}>
      <nav className="flex flex-col gap-3 text-sm">
        <TasksLink>Tasks</TasksLink>
        <TaskLink taskId={ids.task} title={`Open ${ctx.text("title")}`} className="font-medium">
          {ctx.text("title")}
        </TaskLink>
      </nav>
    </TaskScopeProvider>
  ),
})
