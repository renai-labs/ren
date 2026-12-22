import { mediaPart, part, usePart, variantPart } from "../lib/part.js"
import * as React from "react"
import type { useRender } from "@base-ui/react/use-render"

import { Button } from "#components/button"

export const Attachment = variantPart<"div", { state: "idle" | "uploading" | "processing" | "error" | "done" }>(
  "div",
  "attachment",
  { state: "done" },
  "group/attachment relative flex w-fit max-w-full min-w-40 shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-transparent bg-muted/60 text-xs text-foreground transition-colors focus-within:ring-1 focus-within:ring-ring/50 focus-within:outline-none focus-within:[--ring:transparent] has-[>a,>button]:hover:bg-muted has-data-[slot=attachment-content]:px-2 has-data-[slot=attachment-content]:py-1.5 has-data-[slot=attachment-media]:p-1.5 data-[state=error]:border-destructive/30 data-[state=idle]:border-dashed data-[state=idle]:border-border",
)

export const AttachmentMedia = mediaPart(
  "attachment-media",
  "icon",
  "relative group-data-[state=error]/attachment:text-destructive",
  {
    icon: "ms-1 text-muted-foreground *:data-[slot=file-icon]:size-6 [&_svg:not([class*='size-'])]:size-6",
    image:
      "aspect-square w-8 overflow-hidden rounded-md bg-muted opacity-60 group-data-[state=done]/attachment:opacity-100 group-data-[state=idle]/attachment:opacity-100 *:[img]:aspect-square *:[img]:w-full *:[img]:object-cover",
  },
)

export const AttachmentContent = part("div", "attachment-content", "max-w-full min-w-0 flex-1 leading-tight")
export const AttachmentTitle = part(
  "span",
  "attachment-title",
  "block max-w-full min-w-0 truncate font-medium group-data-[state=processing]/attachment:shimmer group-data-[state=uploading]/attachment:shimmer",
)

export const AttachmentDescription = part("span", "attachment-description", [
  "mt-0.5 block min-w-0 truncate text-xs text-muted-foreground group-data-[state=error]/attachment:text-destructive/80",
  "max-w-full",
])

export const AttachmentActions = part("div", "attachment-actions", "relative z-20 flex shrink-0 items-center")

export function AttachmentAction({ variant, size = "icon-sm", ...props }: React.ComponentProps<typeof Button>) {
  return <Button data-slot="attachment-action" variant={variant ?? "ghost"} size={size} {...props} />
}

export function AttachmentTrigger(props: useRender.ComponentProps<"button">) {
  return usePart("button", { slot: "attachment-trigger" }, "absolute inset-0 z-10 outline-none", {
    ...props,
    type: props.render ? props.type : (props.type ?? "button"),
  })
}

export const AttachmentGroup = part(
  "div",
  "attachment-group",
  "flex min-w-0 scroll-fade-x snap-x snap-mandatory scroll-px-1 scrollbar-none gap-3 overflow-x-auto overscroll-x-contain py-1 *:data-[slot=attachment]:flex-none *:data-[slot=attachment]:snap-start",
)
