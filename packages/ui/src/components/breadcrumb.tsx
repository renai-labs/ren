import { part, usePart } from "../lib/part.js"
import type { useRender } from "@base-ui/react/use-render"

export const Breadcrumb = part("nav", "breadcrumb", "flex min-h-8 min-w-0 items-center", { "aria-label": "breadcrumb" })

export const BreadcrumbList = part(
  "ol",
  "breadcrumb-list",
  "flex min-w-0 flex-nowrap items-center gap-[2px]! text-sm ui-label! ui-ink-secondary wrap-break-word",
)
export const BreadcrumbItem = part(
  "li",
  "breadcrumb-item",
  "inline-flex min-w-0 items-center gap-1 ui-ink-secondary aria-[current=page]:ui-ink-primary [&_button]:text-inherit",
)

export function BreadcrumbLink(props: useRender.ComponentProps<"a">) {
  return usePart("a", { slot: "breadcrumb-link" }, "transition-colors hover:text-foreground", props)
}

export const BreadcrumbPage = part("span", "breadcrumb-page", "font-normal text-muted-foreground", {
  role: "link",
  "aria-disabled": "true",
  "aria-current": "page",
})

export const BreadcrumbSeparator = part(
  "li",
  "breadcrumb-separator",
  "inline-flex w-[10px] shrink-0 justify-center text-(--ui-text-4) before:ui-text-small before:ui-leading-none before:content-['›'] [&>svg]:hidden",
  { role: "presentation", "aria-hidden": true },
)
