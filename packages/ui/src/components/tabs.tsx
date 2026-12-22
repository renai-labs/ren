"use client"

import { part } from "../lib/part.js"
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"

const Tabs = part(TabsPrimitive.Root, "tabs", "group/tabs flex gap-2 data-horizontal:flex-col")

const TabsList = part(
  TabsPrimitive.List,
  "tabs-list",
  "group/tabs-list inline-flex w-fit items-center justify-center bg-muted text-muted-foreground group-data-vertical/tabs:flex-col",
)

const TabsTrigger = part(TabsPrimitive.Tab, "tabs-trigger", [
  "relative inline-flex flex-1 items-center justify-center whitespace-nowrap transition-[color,background-color,border-color,box-shadow] group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start [[data-orientation=vertical]>&]:justify-start",
  "focus-visible:ui-focus-ring disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  "[&>span:last-child:not(:first-child)]:ui-weight-normal [&>span:last-child:not(:first-child)]:ui-ink-muted",
])

const TabsContent = part(TabsPrimitive.Panel, "tabs-content", "flex-1 text-sm outline-none")

export { Tabs, TabsList, TabsTrigger, TabsContent }
