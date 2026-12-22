export * as TaskScopeContext from "./task-scope-context.js"

import { createContext, use } from "react"
import { useNavigate } from "@tanstack/react-router"

export const SpaceId = createContext<string | undefined>(undefined)

export const useSpaceId = () => use(SpaceId)

export const task = (spaceId: string | undefined, taskId: string) =>
  spaceId
    ? { to: "/spaces/$spaceId/tasks/$taskId" as const, params: { spaceId, taskId } }
    : { to: "/tasks/$taskId" as const, params: { taskId } }

export const tasks = (spaceId: string | undefined) =>
  spaceId ? { to: "/spaces/$spaceId/tasks" as const, params: { spaceId } } : { to: "/tasks" as const }

export function useOpen() {
  const spaceId = useSpaceId()
  const navigate = useNavigate()
  return {
    task: (taskId: string, session?: string) =>
      void navigate({ ...task(spaceId, taskId), search: session ? { session } : {} }),
    tasks: () => void navigate(tasks(spaceId)),
  }
}
