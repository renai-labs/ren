import { useRef, type ComponentProps, type MouseEvent, type ReactNode } from "react"
import { IconCheck } from "@tabler/icons-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ren/ui/tooltip"
import { CommandDialog } from "@ren/ui/command"
import { Picker } from "./picker.js"
import type { usePalette } from "../lib/use-palette.js"
import { cn } from "cn"

export function PaletteDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onClosed?: () => void
  title: string
  search: Readonly<ReturnType<typeof usePalette>["input"]>
  className?: string | undefined
  children: ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <CommandDialog
      title={props.title}
      description={null}
      initialFocus={input}
      className={cn("flex flex-col", props.className)}
      open={props.open}
      onOpenChange={props.onOpenChange}
      onOpenChangeComplete={(open) => {
        if (!open) props.onClosed?.()
      }}
    >
      <div className="shrink-0 px-(--ui-gutter)">
        <Picker.SearchField
          {...props.search}
          ref={input}
          groupClassName="h-[52px]"
          spellCheck={false}
          autoComplete="off"
        />
        <div aria-hidden className="-mx-(--ui-gutter) h-px bg-(--ov-sep)" />
      </div>
      {props.children}
    </CommandDialog>
  )
}

type Group = [heading: string, rows: ComponentProps<typeof PaletteRow>[]]

export function PaletteList({
  groups,
  empty,
  ...list
}: ComponentProps<"div"> & { groups: Group[]; empty?: ReactNode }) {
  return (
    <div
      className="flex min-h-0 flex-1 scrollbar-thin flex-col gap-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5"
      {...list}
    >
      {empty ? <div className="grid min-h-30 place-items-center text-sm text-muted-foreground">{empty}</div> : null}
      {groups.map(([heading, items]) => (
        <div key={heading} className="flex flex-col gap-1">
          {heading ? (
            <h3 className="sticky top-0 z-10 -mx-1.5 bg-background pt-4 pr-1.5 pb-0.5 pl-8.5 text-xs/4.5 font-normal text-muted-foreground select-none in-data-[dialog=palette]:bg-(--ov-palette) in-data-[dialog=palette]:ui-caption in-data-[dialog=palette]:ui-weight-medium">
              {heading}
            </h3>
          ) : null}
          {items.map((row) => (
            <PaletteRow key={row.id} {...row} />
          ))}
        </div>
      ))}
    </div>
  )
}

function PaletteRow(props: {
  id: string
  active: boolean
  selected: boolean
  disabledReason?: string | undefined
  icon?: ReactNode
  children: ReactNode
  end?: ReactNode
  onPoint: (event: MouseEvent<HTMLButtonElement>) => void
  onPick: () => void
}) {
  const row = (
    // oxlint-disable-next-line react/forbid-elements -- a palette row, laid out as OpenCode's model list
    <button
      type="button"
      data-row={props.id}
      data-active={props.active || undefined}
      aria-current={props.selected || undefined}
      aria-disabled={props.disabledReason ? true : undefined}
      tabIndex={-1}
      className="flex h-7 w-full shrink-0 scroll-mt-8 items-center gap-1.5 rounded-md pr-0.75 pl-1.5 text-left text-sm outline-none focus-visible:bg-foreground/6 in-data-[dialog=palette]:h-(--ui-toolbar) in-data-[dialog=palette]:rounded-(--ui-r) in-data-[dialog=palette]:ui-body in-data-[dialog=palette]:ui-leading-tight in-data-[dialog=palette]:ui-ink-secondary in-data-[dialog=palette]:focus-visible:bg-(--ui-selected) in-data-[dialog=palette]:focus-visible:ui-ink-primary aria-disabled:w-fit aria-disabled:max-w-full aria-disabled:opacity-45 data-active:bg-foreground/6 in-data-[dialog=palette]:data-active:bg-(--ui-selected) in-data-[dialog=palette]:data-active:ui-ink-primary"
      onMouseMove={(event) => {
        if (event.movementX !== 0 || event.movementY !== 0) props.onPoint(event)
      }}
      onClick={props.disabledReason ? undefined : props.onPick}
    >
      <span className="flex w-4 shrink-0 justify-center">
        {props.selected ? <IconCheck className="size-3 text-muted-foreground" /> : null}
      </span>
      {props.icon ? (
        <span className="flex shrink-0 text-muted-foreground [&_svg:not([class*='size-'])]:size-3.5">{props.icon}</span>
      ) : null}
      <span className="flex min-w-0 flex-1 items-center gap-1.5">{props.children}</span>
      {props.end}
    </button>
  )
  if (!props.disabledReason) return row
  return (
    <Tooltip disableHoverablePopup>
      <TooltipTrigger render={row} aria-description={props.disabledReason} />
      <TooltipContent
        role="tooltip"
        side="right"
        sideOffset={8}
        className="data-ending-style:invisible max-sm:max-w-36"
      >
        {props.disabledReason}
      </TooltipContent>
    </Tooltip>
  )
}
