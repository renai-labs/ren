"use client"

import { Separator as SeparatorPrimitive } from "@base-ui/react/separator"
import { part } from "../lib/part.js"

export const Separator = part(
  SeparatorPrimitive,
  "separator",
  "shrink-0 bg-border data-horizontal:h-px data-horizontal:w-full data-vertical:w-px data-vertical:self-stretch",
)
