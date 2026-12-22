import { createFileRoute } from "@tanstack/react-router"
import { TaskScopeProvider } from "../../../../../../features/tasks/task-scope.js"
import { TasksPage } from "../../../../../../features/tasks/tasks-page.js"
import { useSpace } from "../../../../../../features/spaces/use-space.js"
import { tasks } from "../../../-scoped.js"

export const Route = createFileRoute("/_authed/_shell/spaces/$spaceId/tasks/")({
  head: () => ({ meta: [{ title: "Tasks · Space · Ren" }] }),
  ...tasks,
  wrapInSuspense: false,
  component: SpaceTasks,
})

function SpaceTasks() {
  const navigate = Route.useNavigate()
  const spaceId = useSpace().id
  const page = { spaceId, search: Route.useSearch() }
  return (
    <TaskScopeProvider spaceId={spaceId}>
      <TasksPage key={spaceId} {...page} setSearch={(search) => void navigate({ search })} />
    </TaskScopeProvider>
  )
}
