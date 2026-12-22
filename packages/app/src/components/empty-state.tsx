import type { ReactNode } from "react"
import { Button } from "@ren/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@ren/ui/empty"
import { cn } from "cn"

export function RetryLoad(props: { resource: string; query: { refetch: () => Promise<unknown> }; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-3 text-sm text-muted-foreground", props.className ?? "items-center py-12")}>
      Couldn’t load {props.resource}.
      <Button variant="outline" size="sm" onClick={() => void props.query.refetch()}>
        Try again
      </Button>
    </div>
  )
}

export function LoadFailure(props: { resource: string; onRetry: () => void }) {
  return (
    <EmptyState title={`Couldn’t load ${props.resource}`} onRetry={props.onRetry}>
      Check your connection and try again.
    </EmptyState>
  )
}

export function EmptyState(props: {
  title?: string | undefined
  children: ReactNode
  action?: ReactNode | undefined
  onRetry?: () => void
  page?: boolean
  icon?: ReactNode
  iconClassName?: string
  className?: string
}) {
  const description = <EmptyDescription>{props.children}</EmptyDescription>
  const action =
    props.action ??
    (props.onRetry ? (
      <Button variant="outline" onClick={props.onRetry}>
        Try again
      </Button>
    ) : null)
  return (
    <Empty data-page-empty={props.page ? "" : undefined} className={props.className ?? "py-12"}>
      {props.title ? (
        <EmptyHeader>
          {props.icon ? (
            <EmptyMedia className={props.iconClassName ?? "text-muted-foreground [&_svg]:size-6"}>
              {props.icon}
            </EmptyMedia>
          ) : null}
          <EmptyTitle>{props.title}</EmptyTitle>
          {description}
        </EmptyHeader>
      ) : (
        description
      )}
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  )
}
