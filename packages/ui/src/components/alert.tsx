import { part, variantPart } from "../lib/part.js"

const Alert = variantPart<"div", { variant: "default" | "destructive" | null }>(
  "div",
  "alert",
  { variant: "default" },
  "group/alert relative grid w-full gap-0.5 ui-surface-card bg-card p-[10px_12px] text-left text-sm ui-text-small ui-ink-secondary has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 *:[svg]:row-span-2 *:[svg]:translate-y-0.5 *:[svg:not([class*='size-'])]:size-4 data-[variant=destructive]:[&>svg]:text-destructive",
  { role: "alert" },
)

const AlertTitle = part(
  "div",
  "alert-title",
  "min-w-0 font-medium text-foreground wrap-break-word group-data-[variant=destructive]/alert:text-destructive group-has-[>svg]/alert:col-start-2 [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground",
)
const AlertDescription = part(
  "div",
  "alert-description",
  "min-w-0 ui-caption ui-leading-normal text-balance wrap-break-word md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4",
)
const AlertAction = part("div", "alert-action", "absolute top-[8px] right-[8px]")

export { Alert, AlertTitle, AlertDescription, AlertAction }
