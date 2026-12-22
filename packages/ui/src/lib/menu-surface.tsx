import { Menu } from "@base-ui/react/menu"
import { cn } from "cn"
import { part, variantPart } from "./part.js"
import { floatingContent, itemClass, listClass, type Placement } from "#components/overlay-parts"

export function menuItem(slot: string, group?: string) {
  return variantPart<typeof Menu.Item, { variant: "default" | "destructive" }>(
    Menu.Item,
    slot,
    { variant: "default" },
    cn(group, itemClass),
  )
}

export function menuSurface(Positioner: typeof Menu.Positioner, slot: string, width: string, defaults: Placement = {}) {
  const popup = part(Menu.Popup, slot, ["z-50 outline-none", listClass, width])
  return floatingContent<Menu.Popup.Props>({ Portal: Menu.Portal, Positioner }, popup, {
    align: "start",
    className: "isolate z-50 outline-none",
    ...defaults,
  })
}
