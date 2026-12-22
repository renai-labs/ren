import { part, usePart } from "../lib/part.js"
import type { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"

const markerVariants = cva(
  "group/marker relative flex min-h-4 w-full items-center gap-2 text-left text-sm text-muted-foreground [&_svg:not([class*='size-'])]:size-4 [a]:underline [a]:underline-offset-3 [a]:hover:text-foreground",
  {
    variants: {
      variant: {
        default: "",
        separator:
          "before:mr-1 before:h-px before:min-w-0 before:flex-1 before:bg-border after:ml-1 after:h-px after:min-w-0 after:flex-1 after:bg-border",
      },
    },
  },
)

function Marker({
  variant = "default",
  ...props
}: useRender.ComponentProps<"div"> & VariantProps<typeof markerVariants>) {
  return usePart("div", { slot: "marker", variant }, markerVariants({ variant }), props)
}

const MarkerIcon = part("span", "marker-icon", "size-4 shrink-0 [&_svg:not([class*='size-'])]:size-4", {
  "aria-hidden": "true",
})

const MarkerContent = part(
  "span",
  "marker-content",
  "min-w-0 wrap-break-word group-data-[variant=separator]/marker:flex-initial group-data-[variant=separator]/marker:text-center *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
)

export { Marker, MarkerIcon, MarkerContent, markerVariants }
