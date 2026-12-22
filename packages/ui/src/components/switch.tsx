"use client"

import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import { variantPart } from "../lib/part.js"

export const Switch = variantPart<typeof SwitchPrimitive.Root, { size: "sm" | "default" }>(
  SwitchPrimitive.Root,
  "switch",
  { size: "default" },
  "peer group/switch relative inline-flex shrink-0 items-center rounded-full border border-(--ui-line-menu) bg-(--ui-control-active) ui-flat transition-[color,background-color,border-color,box-shadow] duration-100 outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ui-focus-ring aria-invalid:border-(--destructive)! data-[size=default]:h-[16px] data-[size=default]:w-[26px] data-[size=sm]:h-[14px] data-[size=sm]:w-[22px] data-checked:border-(--ui-accent) data-checked:bg-(--ui-accent) data-disabled:cursor-not-allowed data-disabled:opacity-50",
  {
    children: (
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none ms-[1px] block rounded-full bg-(--ui-text-2) [box-shadow:0_1px_2px_rgb(var(--ui-scrim-rgb)/0.3)] transition-transform group-data-[size=default]/switch:size-[12px] group-data-[size=sm]/switch:size-[10px] group-data-checked/switch:bg-(--ui-accent-fg) data-checked:translate-x-[calc(100%-2px)] data-unchecked:translate-x-0"
      />
    ),
  },
)
