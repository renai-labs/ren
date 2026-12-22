import { part } from "../lib/part.js"
import type { ComponentProps } from "react"
import { floatingContent, nudgeClass, surfaceClass, triggerPanel } from "#components/overlay-parts"
import { Popover as PopoverPrimitive } from "@base-ui/react/popover"

const Popover = part(PopoverPrimitive.Root, "popover")
const PopoverTrigger = part(PopoverPrimitive.Trigger, "popover-trigger")

const PopoverContent = floatingContent<PopoverPrimitive.Popup.Props>(
  PopoverPrimitive,
  part(PopoverPrimitive.Popup, "popover-content", [
    "z-50 flex w-72 flex-col gap-2.5 p-2.5 outline-hidden [--command-surface:transparent]",
    surfaceClass,
    nudgeClass,
  ]),
)

export const PopoverPanel = triggerPanel<
  Pick<ComponentProps<typeof Popover>, "open" | "onOpenChange">,
  ComponentProps<typeof PopoverContent>
>(Popover, PopoverTrigger, PopoverContent)

const PopoverTitle = part(PopoverPrimitive.Title, "popover-title", "ui-label wrap-anywhere ui-ink-primary")

export { Popover, PopoverContent, PopoverTitle, PopoverTrigger }
