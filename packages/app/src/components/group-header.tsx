import type { ComponentType, ReactNode } from "react"
import { IconChevronDown } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { CollapsibleTrigger } from "@ren/ui/collapsible"
import { cn } from "cn"

const tones: Record<string, string> = {
  in_progress: "[--data-tone:var(--chart-3)]",
  done: "[--data-tone:var(--chart-6)]",
}

export function GroupHeader(props: {
  label: string
  icon: ComponentType<{ className?: string }>
  count: number
  title?: ReactNode | undefined
  action?: ReactNode | undefined
  tone?: string | undefined
}) {
  return (
    <div
      data-slot="group-header"
      data-tone={props.tone}
      className={cn("sticky top-0 z-20 bg-(--ui-panel)", props.tone && tones[props.tone])}
    >
      <div
        data-slot="group-bar"
        className="flex h-(--ui-toolbar) items-center gap-(--ui-space-sm) rounded-(--ui-r) bg-(--ui-card) px-(--ui-space-sm) text-sm"
      >
        <CollapsibleTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground aria-expanded:hover:bg-muted aria-expanded:hover:text-foreground [&_svg]:-rotate-90 [&_svg]:transition-transform [&_svg]:duration-150 [&_svg]:ease-out aria-expanded:[&_svg]:rotate-0"
              aria-label={`Toggle ${props.label}`}
            />
          }
        >
          <IconChevronDown className="size-3.5" />
        </CollapsibleTrigger>
        <props.icon className="ms-(--ui-space-2xs) size-(--ui-icon) text-(--data-tone,var(--ui-text-3))" />
        <h2 data-slot="group-label" className="min-w-0 truncate ui-label ui-leading-tight ui-ink-primary">
          {props.title ?? props.label}
        </h2>
        <span data-slot="group-count" className="ui-body ui-leading-compact ui-ink-muted tabular-nums">
          {props.count}
        </span>
        {props.action ? <span className="ml-auto flex">{props.action}</span> : null}
      </div>
    </div>
  )
}
