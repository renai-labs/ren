import { usePart } from "../lib/part.js"
import type { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"

const linkVariants = cva("transition-colors", {
  variants: {
    appearance: {
      inline: "font-medium text-foreground underline underline-offset-2",
      content:
        "rounded-xs font-semibold text-link underline-offset-2 outline-none hover:underline hover:decoration-dotted focus-visible:underline focus-visible:decoration-dotted focus-visible:ring-3 focus-visible:ring-ring/50",
      plain: "",
    },
  },
  defaultVariants: { appearance: "inline" },
})

function Link({
  appearance,
  external,
  ...props
}: useRender.ComponentProps<"a"> & VariantProps<typeof linkVariants> & { external?: boolean }) {
  return usePart("a", { slot: "link" }, linkVariants({ appearance }), {
    ...(external === true && { target: "_blank", rel: "noreferrer" }),
    ...props,
  })
}

export { Link, linkVariants }
