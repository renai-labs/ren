import { Button as ButtonPrimitive } from "@base-ui/react/button"
import type { ComponentProps, ComponentType } from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { variantPart } from "../lib/part.js"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border bg-clip-padding text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,scale] ease-out outline-none select-none focus-visible:ui-focus-ring active:not-aria-[haspopup]:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "ren-button-primary",
        outline: "ren-button-neutral",
        secondary: "ren-button-neutral",
        ghost: "ren-button-ghost",
        destructive: "ren-button-destructive",
        link: "ren-button-link",
      },
      size: {
        default: "h-8 gap-1.5 px-3 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
        sm: "h-6.5 gap-1 px-2 text-xs has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        icon: "size-8",
        "icon-sm": "size-6.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

const Button = variantPart<typeof ButtonPrimitive, VariantProps<typeof buttonVariants>>(
  ButtonPrimitive,
  "button",
  { variant: "default", size: "default" },
  buttonVariants,
)

type IconButtonProps = Omit<ComponentProps<typeof Button>, "children" | "size" | "variant"> & {
  "aria-label": string
  icon: ComponentType
  size?: "icon-sm" | "icon"
}

function IconButton({ icon: Icon, size = "icon-sm", ...props }: IconButtonProps) {
  return (
    <Button variant="ghost" size={size} {...props}>
      <Icon />
    </Button>
  )
}

export { Button, IconButton, buttonVariants }
