import { part, variantPart } from "../lib/part.js"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

import { Separator } from "#components/separator"

export const FieldSet = part(
  "fieldset",
  "field-set",
  "flex flex-col gap-4 has-[>[data-slot=checkbox-group]]:gap-3 has-[>[data-slot=radio-group]]:gap-3",
)

export const FieldLegend = variantPart<"legend", { variant: "legend" | "label" }>(
  "legend",
  "field-legend",
  { variant: "legend" },
  "mb-1.5 font-medium data-[variant=label]:text-sm data-[variant=legend]:text-base",
)

export const FieldGroup = part(
  "div",
  "field-group",
  "group/field-group @container/field-group flex w-full flex-col gap-5 data-[slot=checkbox-group]:gap-3 *:data-[slot=field-group]:gap-4",
)

const fieldVariants = cva("group/field flex w-full gap-2 data-[invalid=true]:text-destructive", {
  variants: {
    orientation: {
      vertical: "flex-col *:w-full [&>.sr-only]:w-auto",
      horizontal:
        "flex-row items-center has-[>[data-slot=field-content]]:items-start *:data-[slot=field-label]:flex-auto [&>:is([role=checkbox],[role=radio]):has(~[data-slot=field-content])]:mt-px [&>[data-slot=field-content]~:is([role=checkbox],[role=radio])]:mt-px",
    },
  },
})

export const Field = variantPart<"div", VariantProps<typeof fieldVariants>>(
  "div",
  "field",
  { orientation: "vertical" },
  fieldVariants,
  { role: "group" },
)

export const FieldContent = part(
  "div",
  "field-content",
  "group/field-content flex min-w-0 flex-1 flex-col gap-0.5 leading-snug",
)

export const FieldLabel = part("label", "field-label", [
  "items-center ui-label! ui-leading-tight! ui-ink-secondary! select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
  "group/field-label peer/field-label flex w-fit gap-2 group-data-[disabled=true]/field:opacity-50 has-data-checked:border-primary/30 has-data-checked:bg-primary/5 has-[>[data-slot=field]]:rounded-lg has-[>[data-slot=field]]:border has-[>[data-slot=field]]:hover:bg-muted/50 has-[>[data-slot=field]]:has-focus-visible:border-ring has-[>[data-slot=field]]:has-focus-visible:ring-3 has-[>[data-slot=field]]:has-focus-visible:ring-ring/50 has-[>[data-slot=field]]:has-[:disabled,[data-disabled]]:hover:bg-transparent *:data-[slot=field]:p-2.5 dark:has-data-checked:border-primary/20 dark:has-data-checked:bg-primary/10",
  "has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col",
])

export const FieldTitle = part(
  "div",
  "field-label",
  "flex w-fit items-center gap-2 ui-label! ui-leading-tight! wrap-anywhere ui-ink-secondary! group-data-[disabled=true]/field:opacity-50",
)

export const FieldDescription = part("p", "field-description", [
  "text-left ui-hint! text-pretty wrap-break-word [[data-variant=legend]+&]:-mt-1.5",
  "last:mt-0 nth-last-2:-mt-1",
  "[&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
])

export function FieldSummary(props: { htmlFor?: string; label: React.ReactNode; description: React.ReactNode }) {
  const Label = props.htmlFor ? FieldLabel : FieldTitle
  return (
    <FieldContent>
      <Label htmlFor={props.htmlFor}>{props.label}</Label>
      <FieldDescription>{props.description}</FieldDescription>
    </FieldContent>
  )
}

export function FieldSeparator({ children, className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="field-separator"
      data-content={Boolean(children)}
      className={cn("relative -my-2 h-5 text-sm group-data-[variant=outline]/field-group:-mb-2", className)}
      {...props}
    >
      <Separator className="absolute inset-0 top-1/2" />
      {children ? (
        <span
          className="relative mx-auto block w-fit bg-background px-2 text-muted-foreground"
          data-slot="field-separator-content"
        >
          {children}
        </span>
      ) : null}
    </div>
  )
}

export function FieldError({
  className,
  children,
  errors,
  ...props
}: React.ComponentProps<"div"> & {
  errors?: Array<{ message?: string } | undefined>
}) {
  const messages = [
    ...new Set((errors ?? []).flatMap((error) => (error?.message === undefined ? [] : [error.message]))),
  ]
  const content =
    children ??
    (messages.length > 1 ? (
      <ul className="ml-4 flex list-disc flex-col gap-1">
        {messages.map((message) => (
          <li key={message}>{message}</li>
        ))}
      </ul>
    ) : (
      messages[0]
    ))

  if (!content) return null
  return (
    <div
      role="alert"
      data-slot="field-error"
      className={cn(
        "ui-text-mini! ui-leading-compact! ui-weight-normal! text-pretty wrap-break-word text-destructive!",
        className,
      )}
      {...props}
    >
      {content}
    </div>
  )
}
