import type { ComponentProps, ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { TaskScopeContext } from "./task-scope-context.js"

export function TaskScopeProvider(props: { spaceId: string | undefined; children: ReactNode }) {
  return <TaskScopeContext.SpaceId value={props.spaceId}>{props.children}</TaskScopeContext.SpaceId>
}

type Anchor = Pick<ComponentProps<"a">, "className" | "title" | "draggable">

export function TaskLink({ taskId, ...anchor }: Anchor & { taskId: string; children: ReactNode }) {
  const spaceId = TaskScopeContext.useSpaceId()
  return <Link {...TaskScopeContext.task(spaceId, taskId)} {...anchor} />
}

export function TasksLink(props: { children: ReactNode }) {
  const spaceId = TaskScopeContext.useSpaceId()
  return <Link {...TaskScopeContext.tasks(spaceId)}>{props.children}</Link>
}
