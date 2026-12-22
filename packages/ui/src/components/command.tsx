import { part } from "../lib/part.js"
import * as React from "react"
import { Command as CommandPrimitive } from "cmdk"
import { cn } from "cn"

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "#components/dialog"
import { menuItemLayout } from "#components/overlay-parts"
import { InputGroup, InputGroupAddon } from "#components/input-group"
import { IconSearch, IconCheck } from "@tabler/icons-react"

export const Command = part(
  CommandPrimitive,
  "command",
  "flex size-full flex-col overflow-hidden bg-(--command-surface,var(--ui-menu)) p-(--command-pad,4px)",
)

export function CommandDialog({
  title,
  description,
  children,
  className,
  initialFocus,
  ...props
}: Omit<React.ComponentProps<typeof Dialog>, "children"> & {
  title: string
  description: string | null
  initialFocus?: React.ComponentProps<typeof DialogContent>["initialFocus"]
  className?: string
  children: React.ReactNode
}) {
  return (
    <Dialog {...props}>
      <DialogContent
        data-dialog="palette"
        initialFocus={initialFocus}
        transparentBackdrop
        flush
        className={cn(
          "overflow-hidden [--command-empty-pad:28px_0] [--command-heading-pad:10px_12px_6px] [--command-highlight:var(--ui-selected)] [--command-input-weight:400] [--command-pad:6px] [--command-row-gap:8px] [--command-row-height:46px] [--command-row-pad:4px_12px] [--command-row-weight:450] [--command-search-gap:0px] [--ov-duration:0ms] [--ov-exit-duration:0ms]",
          className,
        )}
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {description === null ? null : <DialogDescription className="sr-only">{description}</DialogDescription>}
        {children}
      </DialogContent>
    </Dialog>
  )
}

const SearchInput = part(
  CommandPrimitive.Input,
  "command-input",
  "w-full text-(length:--command-input-font,var(--ui-small)) [font-weight:var(--command-input-weight,450)] ui-ink-primary outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
)

export function CommandInput(props: React.ComponentProps<typeof CommandPrimitive.Input>) {
  return (
    <div
      data-slot="command-input-wrapper"
      className="mb-(--command-search-gap,0px) border-b border-b-(--command-search-rule,var(--ov-sep)) px-(--command-search-inline,0px) focus-within:border-b-(--command-search-rule,var(--ui-accent))"
    >
      <InputGroup className="rounded-(--command-input-radius,0px) border-(--command-input-edge,transparent) bg-(--command-input-surface,transparent) ui-flat focus-within:border-(--command-input-focus,var(--command-input-edge,transparent))">
        <SearchInput {...props} />
        <InputGroupAddon className="in-data-[dialog=palette]:hidden">
          <IconSearch className="ui-ink-muted" />
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}

export const CommandList = part(
  CommandPrimitive.List,
  "command-list",
  // oxlint-disable-next-line ren/require-companion-class -- the input keeps focus; arrow keys move a visible highlight through the list
  "no-scrollbar max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto overscroll-contain outline-none in-data-[dialog=palette]:max-h-[min(25rem,calc(100dvh_-_var(--ov-dialog-top)_-_120px))]! in-data-[dialog=palette]:scroll-py-[6px]!",
)

export const CommandEmpty = part(
  CommandPrimitive.Empty,
  "command-empty",
  "p-(--command-empty-pad,16px_8px) text-center ui-text-small ui-ink-muted",
)
export const CommandGroup = part(
  CommandPrimitive.Group,
  "command-group",
  "overflow-hidden p-1 in-data-[dialog=palette]:p-0 **:[[cmdk-group-heading]]:p-(--command-heading-pad,6px_8px_4px)! **:[[cmdk-group-heading]]:ui-text-mini! **:[[cmdk-group-heading]]:ui-ink-muted **:[[cmdk-group-heading]]:ui-weight-medium!",
)

export const CommandItem = part(
  CommandPrimitive.Item,
  "command-item",
  [
    "group/command-item relative flex cursor-default",
    menuItemLayout,
    "min-h-(--command-row-height,32px)! gap-(--command-row-gap,8px)! rounded-(--ui-r)! p-(--command-row-pad,4px_8px)! ui-text-small! ui-leading-tight! [font-weight:var(--command-row-weight,450)]! ui-ink-secondary! data-[selected=true]:bg-(--command-highlight,var(--ui-selected))! data-[selected=true]:ui-ink-primary! data-[selected=true]:[--muted-foreground:var(--ui-text-2)]",
    "data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground data-selected:*:[svg]:text-foreground",
  ],
  {
    children: (content) => (
      <>
        {content}
        <IconCheck className="ml-auto opacity-0 group-data-[checked=true]/command-item:opacity-100 group-has-[[data-slot=command-shortcut]]/command-item:hidden" />
      </>
    ),
  },
)

export const CommandShortcut = part(
  "span",
  "command-shortcut",
  "ml-auto shrink-0 text-xs tracking-widest text-muted-foreground group-data-selected/command-item:text-foreground",
)

export { defaultFilter } from "cmdk"
