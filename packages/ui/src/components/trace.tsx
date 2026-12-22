import { part, variantPart } from "../lib/part.js"
import * as React from "react"
import { cn } from "cn"

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "#components/collapsible"
import { IconChevronRight } from "@tabler/icons-react"

export const Trace = part(
  "div",
  "trace",
  "flex w-full min-w-0 flex-col gap-2 *:has-[>[data-slot=trace-line]]:flex *:has-[>[data-slot=trace-line]]:w-fit *:has-[>[data-slot=trace-line]]:max-w-full *:has-[>[data-slot=trace-line]]:min-w-0 *:has-[>[data-slot=trace-line]]:rounded-md *:has-[>[data-slot=trace-line]]:text-left *:has-[>[data-slot=trace-line]]:outline-none *:has-[>[data-slot=trace-line]]:focus-visible:ring-3 *:has-[>[data-slot=trace-line]]:focus-visible:ring-ring/50",
)

export const TraceLine = variantPart<"span", { status: "running" | "error" | "pending" | undefined }>(
  "span",
  "trace-line",
  { status: undefined },
  "flex w-fit max-w-full min-w-0 items-center gap-2 text-sm text-muted-foreground transition-colors in-[a,button]:cursor-pointer in-[a:hover,button:hover]:text-foreground data-[status=error]:text-destructive data-[status=error]:in-[a:hover,button:hover]:text-destructive data-[status=pending]:opacity-60 data-[status=running]:*:data-[slot=trace-title]:shimmer",
)

export const TraceIcon = part(
  "span",
  "trace-icon",
  "flex size-4 shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [[data-slot=trace-title]~&]:-ml-1",
  { "aria-hidden": "true" },
)

export const TraceTitle = part("span", "trace-title", "min-w-0 truncate motion-reduce:shimmer-none")
export const TraceDescription = part(
  "span",
  "trace-description",
  "shrink-0 text-muted-foreground tabular-nums [[data-slot=trace-title]+&]:before:mx-[-2px_6px] [[data-slot=trace-title]+&]:before:text-(--ui-text-4) [[data-slot=trace-title]+&]:before:content-['·']",
)

export const TraceCollapsible = part(Collapsible, "trace-collapsible", "flex w-full min-w-0 flex-col")

export const TraceCollapsibleTrigger = part(
  CollapsibleTrigger,
  "trace-collapsible-trigger",
  "group/trace-collapsible-trigger flex w-full min-w-0 cursor-pointer items-center gap-1 rounded-md text-left text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 has-data-[status=error]:text-destructive",
  {
    children: (line) => (
      <>
        {line}
        <TraceIcon className="transition-transform group-aria-expanded/trace-collapsible-trigger:rotate-90">
          <IconChevronRight />
        </TraceIcon>
      </>
    ),
  },
)

export function TraceCollapsibleContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CollapsibleContent>) {
  return (
    <CollapsibleContent data-slot="trace-collapsible-content" className="min-w-0" {...props}>
      <div
        data-slot="trace-collapsible-content-inner"
        className={cn(
          "ms-[6px] mt-2 mb-1 min-w-0 border-s border-(--ui-line-2) ps-[17px] ui-text-small leading-relaxed wrap-break-word ui-ink-muted",
          className,
        )}
      >
        {children}
      </div>
    </CollapsibleContent>
  )
}
