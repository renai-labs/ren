import { part } from "../lib/part.js"
import { floatingContent } from "#components/overlay-parts"
import type { ReactElement, ReactNode } from "react"
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"

function TooltipProvider({ delay = 0, ...props }: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider data-slot="tooltip-provider" delay={delay} {...props} />
}

const Tooltip = part(TooltipPrimitive.Root, "tooltip")
const TooltipTrigger = part(TooltipPrimitive.Trigger, "tooltip-trigger")

const TooltipContent = floatingContent<TooltipPrimitive.Popup.Props>(
  TooltipPrimitive,
  part(
    TooltipPrimitive.Popup,
    "tooltip-content",
    "z-50 inline-flex w-fit max-w-xs origin-(--transform-origin) overlay-motion [--ov-duration:125ms] [--ov-exit-duration:80ms] [--ov-to:none]! items-center gap-[6px]! rounded-(--ui-r-sm) ui-menu-surface p-[4px_8px] ui-text-mini ui-leading-compact ui-weight-medium wrap-anywhere ui-ink-secondary has-data-[slot=kbd]:pe-[4px] **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:shrink-0",
  ),
  { side: "top" },
)

export function Tip(props: {
  label: ReactNode
  children: ReactElement
  side?: "top" | "left" | "bottom" | "right"
  className?: string
}) {
  return (
    <Tooltip disabled={!props.label}>
      <TooltipTrigger render={props.children} />
      {props.label ? (
        <TooltipContent side={props.side ?? "top"} className={props.className}>
          {props.label}
        </TooltipContent>
      ) : null}
    </Tooltip>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
