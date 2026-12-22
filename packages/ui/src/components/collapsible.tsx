import { part } from "../lib/part.js"
import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible"

const Collapsible = part(CollapsiblePrimitive.Root, "collapsible")
const CollapsibleTrigger = part(CollapsiblePrimitive.Trigger, "collapsible-trigger")
const CollapsibleContent = part(
  CollapsiblePrimitive.Panel,
  "collapsible-content",
  "h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-200 ease-out data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0",
)

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
