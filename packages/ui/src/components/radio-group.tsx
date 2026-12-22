"use client"

import { part } from "../lib/part.js"
import { Radio as RadioPrimitive } from "@base-ui/react/radio"
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group"
import { Button } from "#components/button"
import { cn } from "cn"

export function RadioGroup<Value>({ className, ...props }: RadioGroupPrimitive.Props<Value>) {
  return <RadioGroupPrimitive data-slot="radio-group" className={cn("grid w-full gap-2", className)} {...props} />
}

export function RadioCard(props: RadioPrimitive.Root.Props) {
  return <RadioPrimitive.Root nativeButton render={<Button variant="ghost" />} {...props} />
}

export const RadioGroupItem = part(
  RadioPrimitive.Root,
  "radio-group-item",
  "group/radio-group-item peer relative flex aspect-square size-[14px] shrink-0 rounded-full border border-(--c-box-edge) bg-(--ui-control) ui-flat outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ui-focus-ring disabled:cursor-not-allowed disabled:opacity-50 data-checked:border-(--ui-accent) data-checked:bg-(--ui-accent) data-checked:text-(--ui-accent-fg) [&[aria-invalid=true]]:border-(--destructive)",
  {
    children: (
      <RadioPrimitive.Indicator
        data-slot="radio-group-indicator"
        className="flex size-[12px] items-center justify-center"
      >
        <span className="absolute top-1/2 left-1/2 size-[6px] -translate-1/2 rounded-full bg-(--ui-accent-fg)" />
      </RadioPrimitive.Indicator>
    ),
  },
)
