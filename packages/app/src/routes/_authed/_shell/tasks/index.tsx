import { createFileRoute } from "@tanstack/react-router"
import { TasksPage } from "../../../../features/tasks/tasks-page.js"
import { tasks } from "../-scoped.js"

export const Route = createFileRoute("/_authed/_shell/tasks/")({
  head: () => ({ meta: [{ title: "Tasks · Ren" }] }),
  ...tasks,
  component: HomeTasks,
})

function HomeTasks() {
  const navigate = Route.useNavigate()
  return <TasksPage search={Route.useSearch()} setSearch={(update) => void navigate({ search: update })} />
}
