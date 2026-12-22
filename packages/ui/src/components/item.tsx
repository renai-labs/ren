import { mediaPart, part, usePart, variantPart } from "../lib/part.js"
import type { useRender } from "@base-ui/react/use-render"
import type { ReactNode } from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { Separator } from "#components/separator"

export const ItemGroup = variantPart<"div", { surface: "card" | undefined }>(
  "div",
  "item-group",
  { surface: undefined },
  ({ surface }) => [
    "group/item-group flex w-full flex-col",
    !surface && "gap-4 has-data-[size=sm]:gap-2.5 has-data-[size=xs]:gap-2",
  ],
  { role: "list" },
)

export const ItemSeparator = part(Separator, "item-separator", "my-2")

const itemVariants = cva(
  "group/item flex w-full flex-wrap items-center rounded-lg border text-sm transition-colors duration-100 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 [a]:transition-colors [a]:hover:bg-muted",
  {
    variants: {
      variant: {
        default: "border-transparent",
        outline: "border-border",
        muted: "border-transparent bg-muted/50",
      },
      size: {
        default: "gap-2.5 px-3 py-2.5",
        sm: "gap-2.5 px-3 py-2.5",
        xs: "gap-2 px-2.5 py-2 in-data-[slot=dropdown-menu-content]:p-0",
      },
    },
  },
)

export function Item({
  variant = "default",
  size = "default",
  ...props
}: useRender.ComponentProps<"div"> & VariantProps<typeof itemVariants>) {
  return usePart("div", { slot: "item", variant, size }, itemVariants({ variant, size }), props)
}

export const ItemMedia = mediaPart(
  "item-media",
  "default",
  "gap-2 group-has-[[data-slot=item-description]]/item:translate-y-0.5 group-has-[[data-slot=item-description]]/item:self-start",
  {
    default: "bg-transparent",
    icon: "[&_svg:not([class*='size-'])]:size-4",
  },
)

export const ItemContent = part(
  "div",
  "item-content",
  "flex min-w-0 flex-1 flex-col gap-[2px]! [&+[data-slot=item-content]]:flex-none",
)
export const ItemTitle = part(
  "div",
  "item-title",
  "flex w-fit min-w-0 items-center gap-2 wrap-anywhere underline-offset-4",
)
export const ItemDescription = part(
  "p",
  "item-description",
  "line-clamp-2 text-start [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
)
export const ItemActions = part("div", "item-actions", "flex items-center gap-2")
export function ItemSummary(props: {
  children: ReactNode
  description?: ReactNode
  className?: string
  descriptionClassName?: string | undefined
}) {
  return (
    <ItemContent>
      <ItemTitle className={props.className}>{props.children}</ItemTitle>
      {props.description != null ? (
        <ItemDescription className={props.descriptionClassName}>{props.description}</ItemDescription>
      ) : null}
    </ItemContent>
  )
}
export const ItemHeader = part("div", "item-header", "flex basis-full items-center justify-between gap-2")
