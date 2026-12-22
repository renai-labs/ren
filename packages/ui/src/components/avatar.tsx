"use client"

import { part, variantPart } from "../lib/part.js"
import { Avatar as AvatarPrimitive } from "@base-ui/react/avatar"

const Avatar = variantPart<typeof AvatarPrimitive.Root, { size: "default" | "sm" | "lg" }>(
  AvatarPrimitive.Root,
  "avatar",
  { size: "default" },
  "group/avatar relative flex size-8 shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-darken after:hidden data-[size=lg]:size-10 data-[size=sm]:size-6 dark:after:mix-blend-lighten",
)

const AvatarImage = part(
  AvatarPrimitive.Image,
  "avatar-image",
  "aspect-square size-full rounded-full object-cover [outline:1px_solid_var(--c-image-outline)] outline-offset-[-1px]",
)
const AvatarFallback = part(
  AvatarPrimitive.Fallback,
  "avatar-fallback",
  "flex size-full items-center justify-center rounded-full bg-linear-to-b from-avatar-from to-avatar-to font-avatar text-sm leading-none font-medium tracking-snug [outline:1px_solid_var(--c-image-outline)] outline-offset-[-1px] text-avatar-foreground group-data-[size=lg]/avatar:text-lg group-data-[size=sm]/avatar:text-2xs",
)

const AvatarGroup = part(
  "div",
  "avatar-group",
  "group/avatar-group flex -space-x-2 *:data-[slot=avatar]:isolate *:data-[slot=avatar]:bg-background *:data-[slot=avatar]:ring-2 *:data-[slot=avatar]:ring-background",
)

export { Avatar, AvatarImage, AvatarFallback, AvatarGroup }
