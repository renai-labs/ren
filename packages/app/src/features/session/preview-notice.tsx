import type { ReactNode } from "react"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@ren/ui/empty"

export function PreviewNotice(props: { icon: ReactNode; title: string; detail: string; children?: ReactNode }) {
  return (
    <Empty className="h-full rounded-none bg-card">
      <EmptyHeader>
        <EmptyMedia className="text-muted-foreground [&_svg]:size-6">{props.icon}</EmptyMedia>
        <EmptyTitle>{props.title}</EmptyTitle>
        <EmptyDescription>{props.detail}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row flex-wrap justify-center gap-2 empty:hidden">{props.children}</EmptyContent>
    </Empty>
  )
}
