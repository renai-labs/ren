import { menuSurface, menuItem } from "../lib/menu-surface.js"
import { menuSeparator } from "#components/overlay-parts"
import { part } from "../lib/part.js"
import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu"
import type { ComponentType } from "react"

export const ContextMenu = part(ContextMenuPrimitive.Root, "context-menu")

export const ContextMenuTrigger = part(ContextMenuPrimitive.Trigger, "context-menu-trigger")

export const ContextMenuContent = menuSurface(ContextMenuPrimitive.Positioner, "context-menu-content", "min-w-40", {
  side: "right",
  sideOffset: 0,
  alignOffset: 4,
})

export const ContextMenuItem = menuItem("context-menu-item")

export function contextAction(label: string, Icon: ComponentType, onClick: (() => void) | undefined) {
  return onClick ? (
    <ContextMenuItem onClick={onClick}>
      <Icon />
      {label}
    </ContextMenuItem>
  ) : null
}

export const ContextMenuSeparator = part(ContextMenuPrimitive.Separator, "context-menu-separator", menuSeparator)
