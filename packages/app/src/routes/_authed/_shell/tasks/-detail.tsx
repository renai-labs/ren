import { useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router"
import { TaskPage } from "../../../../features/tasks/task-page.js"
import { TaskScopeProvider } from "../../../../features/tasks/task-scope.js"
import { Routing } from "../../../../lib/routing.js"

export function TaskDetail(props: { scoped?: boolean }) {
  const from = props.scoped ? "/_authed/_shell/spaces/$spaceId/tasks/$taskId/" : "/_authed/_shell/tasks/$taskId/"
  const params = useParams({ from })
  const navigate = useNavigate({ from: useRouter().routesById[from].fullPath })
  const page = (
    <TaskPage
      taskId={params.taskId}
      sessionId={useSearch({ from, select: (search) => search.session })}
      onOpenSession={(session) => void navigate(Routing.session(session))}
    />
  )
  return "spaceId" in params ? <TaskScopeProvider spaceId={params.spaceId}>{page}</TaskScopeProvider> : page
}
