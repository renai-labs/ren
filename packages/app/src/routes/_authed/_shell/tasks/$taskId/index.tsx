import { createFileRoute } from "@tanstack/react-router"
import { task } from "../../-scoped.js"
import { TaskDetail } from "../-detail.js"

export const Route = createFileRoute("/_authed/_shell/tasks/$taskId/")({
  head: () => ({ meta: [{ title: "Task · Ren" }] }),
  ...task,
  component: TaskDetail,
})
