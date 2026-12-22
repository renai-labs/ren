import { createFileRoute } from "@tanstack/react-router"
import { task } from "../../../../-scoped.js"
import { TaskDetail } from "../../../../tasks/-detail.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/tasks/$taskId/")({
  head: () => ({ meta: [{ title: "Task · Space · Ren" }] }),
  ...task,
  component: () => <TaskDetail scoped />,
})
