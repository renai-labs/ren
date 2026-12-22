"use client"

import { part, variantPart } from "../lib/part.js"
import * as React from "react"
import { cn } from "cn"
import { IconSearch } from "@tabler/icons-react"

import { Button } from "#components/button"
import { Input } from "#components/input"
import { Textarea } from "#components/textarea"

const InputGroup = variantPart<"div", { layout?: "editor" | undefined }>(
  "div",
  "input-group",
  { layout: undefined },
  "group/input-group relative flex h-8 w-full min-w-0 items-center rounded-lg border border-input bg-card transition-colors outline-none in-data-[slot=combobox-content]:focus-within:border-inherit in-data-[slot=combobox-content]:focus-within:ring-0 has-[:is(input,textarea):disabled]:bg-input/50 has-[:is(input,textarea):disabled]:opacity-50 has-[[data-slot][aria-invalid=true]]:border-destructive has-[[data-slot][aria-invalid=true]]:ring-3 has-[[data-slot][aria-invalid=true]]:ring-destructive/20 has-[>[data-align=block-end]]:h-auto has-[>[data-align=block-end]]:flex-col has-[>[data-align=block-start]]:h-auto has-[>[data-align=block-start]]:flex-col has-[>textarea]:h-auto dark:has-[:is(input,textarea):disabled]:bg-input/80 dark:has-[[data-slot][aria-invalid=true]]:ring-destructive/40 has-[>[data-align=block-end]]:[&>input]:pt-3 has-[>[data-align=block-start]]:[&>input]:pb-3 has-[>[data-align=inline-end]]:[&>input]:pr-1.5 has-[>[data-align=inline-start]]:[&>input]:pl-1.5",
  { role: "group" },
)

const alignments = {
  "inline-start": "order-first pl-2 has-[>button]:ml-[-0.3rem] has-[>kbd]:ml-[-0.15rem]",
  "inline-end": "order-last pr-2 has-[>button]:mr-[-0.3rem] has-[>kbd]:mr-[-0.15rem]",
  "block-start": "order-first w-full justify-start px-2.5 pt-2 group-has-[>input]/input-group:pt-2 [.border-b]:pb-2",
  "block-end": "order-last w-full justify-start px-2.5 pb-2 group-has-[>input]/input-group:pb-2 [.border-t]:pt-2",
}

const InputGroupAddon = variantPart<"div", { align: keyof typeof alignments | null | undefined }>(
  "div",
  "input-group-addon",
  { align: "inline-start" },
  ({ align }) => [
    "flex h-auto cursor-text items-center justify-center gap-2 py-1.5 text-sm font-medium text-muted-foreground select-none group-data-[disabled=true]/input-group:opacity-50 [&>svg:not([class*='size-'])]:size-4",
    align && alignments[align],
  ],
  {
    role: "group",
    onClick: (event) => {
      if (event.target instanceof Element && event.target.closest("button")) return
      event.currentTarget.parentElement?.querySelector("input")?.focus()
    },
  },
)

const sizes = {
  xs: "h-6 gap-1 rounded-[calc(var(--radius)-3px)] px-1.5 [&>svg:not([class*='size-'])]:size-3.5",
  sm: "",
  "icon-xs": "size-6 rounded-[calc(var(--radius)-3px)] p-0 has-[>svg]:p-0",
  "icon-sm": "size-8 p-0 has-[>svg]:p-0",
}

function InputGroupButton({
  className,
  size = "xs",
  ...props
}: Omit<React.ComponentProps<typeof Button>, "size"> & { size?: keyof typeof sizes | null | undefined }) {
  const classes = cn("flex items-center gap-2 text-sm shadow-none", size && sizes[size], className)
  return <Button type="button" variant="ghost" data-size={size} className={classes} {...props} />
}

const InputGroupText = part(
  "span",
  "input-group-text",
  "flex items-center gap-2 text-sm text-muted-foreground [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4",
)

const control =
  "flex-1 rounded-none border-0 bg-transparent shadow-none ring-0 focus-visible:ring-0 disabled:bg-transparent aria-invalid:ring-0 dark:bg-transparent dark:disabled:bg-transparent"
const InputGroupInput = part(Input, "input-group-control", control)
const InputGroupTextarea = part(Textarea, "input-group-control", [control, "resize-none py-2"])

export function SearchField({
  label,
  onChange,
  groupClassName,
  children,
  "data-toolbar-search": toolbar,
  ...input
}: Omit<React.ComponentProps<typeof InputGroupInput>, "onChange"> & {
  label: string
  onChange: (value: string) => void
  groupClassName?: string
  "data-toolbar-search"?: string
}) {
  return (
    <InputGroup className={groupClassName} data-toolbar-search={toolbar}>
      <InputGroupAddon>
        <IconSearch />
      </InputGroupAddon>
      <InputGroupInput
        aria-label={label}
        placeholder={label}
        onChange={(event) => onChange(event.target.value)}
        {...input}
      />
      {children}
    </InputGroup>
  )
}

export { InputGroup, InputGroupAddon, InputGroupButton, InputGroupText, InputGroupInput, InputGroupTextarea }
