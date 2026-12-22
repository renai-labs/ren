import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox"
import { part } from "../lib/part.js"
import { IconCheck } from "@tabler/icons-react"

export const Checkbox = part(
  CheckboxPrimitive.Root,
  "checkbox",
  "peer relative flex size-[14px]! shrink-0 items-center justify-center rounded-sm border border-(--c-box-edge)! bg-(--ui-control)! ui-flat! transition-colors outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ui-focus-ring disabled:cursor-not-allowed disabled:opacity-50 data-indeterminate:border-(--ui-accent)! data-indeterminate:bg-(--ui-accent)! data-indeterminate:text-(--ui-accent-fg) group-has-[:disabled]/field:opacity-50 data-checked:border-(--ui-accent)! data-checked:bg-(--ui-accent)! data-checked:text-(--ui-accent-fg) [&[aria-invalid=true]]:border-(--destructive)!",
  {
    children: (
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current transition-none [&>svg]:size-[12px]! [&>svg]:[stroke-width:3.5]!"
      >
        <IconCheck />
      </CheckboxPrimitive.Indicator>
    ),
  },
)
