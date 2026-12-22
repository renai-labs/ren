import { part, variantPart } from "../lib/part.js"

const Card = variantPart<"div", { size: "default" | "sm" }>(
  "div",
  "card",
  { size: "default" },
  "group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-(--ui-r-card) bg-(--ui-card) py-(--card-spacing) text-sm ui-ink-secondary ui-contact-shadow! [--card-spacing:--spacing(4)] ui-understated-edge has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl",
)

const CardHeader = part(
  "div",
  "card-header",
  "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)",
)
const CardTitle = part(
  "div",
  "card-title",
  "min-w-0 font-heading text-base/snug font-medium wrap-break-word group-data-[size=sm]/card:text-sm",
)
const CardDescription = part("div", "card-description", "min-w-0 text-sm wrap-break-word text-muted-foreground")
const CardAction = part("div", "card-action", "col-start-2 row-span-2 row-start-1 self-start justify-self-end")
const CardContent = part("div", "card-content", "px-(--card-spacing)")
const CardFooter = part(
  "div",
  "card-footer",
  "flex items-center rounded-b-xl border-t border-t-[rgb(var(--ui-ink-rgb)/0.055)] bg-transparent p-(--card-spacing)",
)

export { Card, CardHeader, CardFooter, CardTitle, CardAction, CardDescription, CardContent }
