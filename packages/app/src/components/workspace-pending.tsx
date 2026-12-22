export * as Workspace from "./workspace-pending.js"

import type { ComponentProps, ReactNode } from "react"
import { cn } from "cn"
import { Cause } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Button } from "@ren/ui/button"
import { Spinner } from "@ren/ui/spinner"
import { errorMessage, errorStatus } from "../lib/errors.js"
import { EmptyState } from "./empty-state.js"

export const pane = "flex min-h-0 flex-1 flex-col"

export const subbar = (className?: string) => ({
  "data-slot": "workspace-subbar",
  className: cn(
    "flex h-(--ui-toolbar) shrink-0 items-center border-b border-(--ui-line) px-(--ui-space-xl) ui-label ui-ink-secondary",
    className,
  ),
})

export function action(label: string, props: ComponentProps<typeof Button> & { className?: string } = {}) {
  const className = cn("text-muted-foreground", props.className)
  return <Button variant="ghost" size="icon-sm" aria-label={label} {...props} className={className} />
}

export function WorkspacePending<A, E>({
  result,
  notFound,
  ...empty
}: {
  result: AsyncResult.AsyncResult<A, E>
  icon: ReactNode
  title: string
  onRetry: () => void
  notFound?: ReactNode
}) {
  if (AsyncResult.isFailure(result)) {
    const cause = Cause.squash(result.cause)
    if (notFound && errorStatus(cause) === 404) return notFound
    const message = errorMessage(cause)
    if (message) return <WorkspaceEmpty {...empty}>{message}</WorkspaceEmpty>
  }
  return (
    <div className="flex flex-1 items-center justify-center p-6 text-muted-foreground">
      <Spinner />
    </div>
  )
}

export function WorkspaceEmpty(props: ComponentProps<typeof EmptyState> & { icon: ReactNode; title: string }) {
  return <EmptyState {...props} className={props.className ?? "flex-1"} />
}
