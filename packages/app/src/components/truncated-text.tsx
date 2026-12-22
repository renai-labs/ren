import type { ReactNode } from "react"
import { Tip } from "@ren/ui/tooltip"
import { cn } from "cn"

export function TruncatedText(props: { text: string; children?: ReactNode; className?: string | undefined }) {
  return (
    <Tip label={props.text}>
      <span
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- keyboard users reach the tooltip that shows the whole text
        tabIndex={0}
        className={cn(
          "block min-w-0 truncate rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          props.className,
        )}
      >
        {props.children ?? props.text}
      </span>
    </Tip>
  )
}
