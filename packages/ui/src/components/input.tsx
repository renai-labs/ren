import type { ComponentProps } from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { part, textControl } from "../lib/part.js"

export const Input: (props: ComponentProps<"input">) => React.ReactElement = part(InputPrimitive, "input", [
  textControl,
  "h-8 min-w-0 py-1 file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground disabled:pointer-events-none",
])
