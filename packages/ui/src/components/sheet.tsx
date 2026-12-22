"use client"

import { part } from "../lib/part.js"
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"

import { OverlayContent } from "#components/overlay-parts"

const Sheet = part(SheetPrimitive.Root, "sheet")
const SheetClose = part(SheetPrimitive.Close, "sheet-close")

function SheetContent({
  className,
  side = "right",
  ...props
}: SheetPrimitive.Popup.Props & {
  side?: "top" | "right" | "bottom" | "left"
  showCloseButton?: boolean
}) {
  return (
    <OverlayContent
      kind="sheet"
      data-overlay="sheet"
      data-side={side}
      className={cn(
        "fixed inset-(--sheet-inset) z-50 flex flex-col bg-clip-padding transition-[opacity,translate] duration-250 ease-drawer [--close-right:8px] [--close-top:8px] [--sheet-inset:var(--ui-gutter)] data-ending-style:opacity-0 data-ending-style:duration-150 data-mobile:[--sheet-inset:0px] data-starting-style:opacity-0 motion-safe:data-ending-style:[translate:var(--sheet-x,0px)_var(--sheet-y,0px)] motion-safe:data-starting-style:[translate:var(--sheet-x,0px)_var(--sheet-y,0px)]",
        "data-[side=bottom]:top-auto data-[side=bottom]:[--sheet-y:24px] data-[side=left]:right-auto data-[side=left]:[--sheet-width:384px] data-[side=left]:[--sheet-x:-24px] data-[side=right]:left-auto data-[side=right]:[--sheet-x:24px] data-[side=top]:bottom-auto data-[side=top]:[--sheet-y:-24px]",
        "data-[slot=sheet-content]:gap-0 data-[slot=sheet-content]:overflow-clip data-[slot=sheet-content]:rounded-(--ui-r-panel) data-[slot=sheet-content]:bg-(--ui-panel) data-[slot=sheet-content]:ui-text-small data-[slot=sheet-content]:ui-ink-secondary data-[slot=sheet-content]:[box-shadow:var(--ui-shadow-dialog)] data-[slot=sheet-content]:[border:1px_solid_var(--ui-line-2)] data-[slot=sheet-content]:[&_[data-slot=field-group]]:overscroll-contain data-[slot=sheet-content]:[&_[data-slot=field-group]]:px-[16px]",
        className,
      )}
      {...props}
    />
  )
}

const SheetHeader = part("div", "sheet-header", "flex flex-col gap-1 p-4 pb-0")
const SheetFooter = part(
  "div",
  "sheet-footer",
  "m-0 flex min-h-[52px] flex-row items-center justify-end gap-[8px] p-[0_16px] [border-top:1px_solid_var(--ui-line)]",
)
const SheetTitle = part(
  SheetPrimitive.Title,
  "sheet-title",
  "font-heading text-base font-medium wrap-anywhere text-foreground",
)
const SheetDescription = part(
  SheetPrimitive.Description,
  "sheet-description",
  "text-sm wrap-anywhere text-muted-foreground",
)

export { Sheet, SheetClose, SheetContent, SheetHeader, SheetFooter, SheetTitle, SheetDescription }
