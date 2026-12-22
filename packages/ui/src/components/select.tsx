import { part, variantPart } from "../lib/part.js"
import { floatingContent, itemClass, listClass, menuIndicatorClass, nudgeClass } from "#components/overlay-parts"
import { Select as SelectPrimitive } from "@base-ui/react/select"
import { IconCheck, IconChevronUp, IconChevronDown } from "@tabler/icons-react"

export const Select = SelectPrimitive.Root

export const SelectGroup = part(SelectPrimitive.Group, "select-group", "scroll-my-1 p-0")
export const SelectValue = part(SelectPrimitive.Value, "select-value", "flex flex-1 text-left")

export const SelectTrigger = variantPart<typeof SelectPrimitive.Trigger, { size: "sm" | "default" }>(
  SelectPrimitive.Trigger,
  "select-trigger",
  { size: "default" },
  "flex w-fit items-center justify-between gap-1.5 rounded-lg border border-input bg-card px-3 py-2 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground data-[size=default]:h-8 data-[size=sm]:h-7 data-[size=sm]:rounded-[min(var(--radius-md),10px)] *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    children: (value) => (
      <>
        {value}
        <SelectPrimitive.Icon
          render={<IconChevronDown className="pointer-events-none size-4 text-muted-foreground" />}
        />
      </>
    ),
  },
)

const Panel = floatingContent<SelectPrimitive.Popup.Props>(
  SelectPrimitive,
  part(SelectPrimitive.Popup, "select-content", [
    "relative isolate z-50 w-(--anchor-width) min-w-36",
    listClass,
    nudgeClass,
  ]),
)

export function SelectContent({
  children,
  alignItemWithTrigger = false,
  ...props
}: React.ComponentProps<typeof Panel>) {
  return (
    <Panel {...props} alignItemWithTrigger={alignItemWithTrigger}>
      <SelectScrollUpButton />
      <SelectPrimitive.List>{children}</SelectPrimitive.List>
      <SelectScrollDownButton />
    </Panel>
  )
}

export const SelectItem = part(
  SelectPrimitive.Item,
  "select-item",
  [itemClass, "w-full pe-[32px]! *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2"],
  {
    children: (label) => (
      <>
        <SelectPrimitive.ItemText className="flex min-w-0 flex-1 gap-2 overflow-hidden whitespace-nowrap">
          {label}
        </SelectPrimitive.ItemText>
        <SelectPrimitive.ItemIndicator render={<span className={menuIndicatorClass("size-4")} />}>
          <IconCheck className="pointer-events-none" />
        </SelectPrimitive.ItemIndicator>
      </>
    ),
  },
)

function scrollButton(direction: "up" | "down") {
  const up = direction === "up"
  const Arrow = up ? SelectPrimitive.ScrollUpArrow : SelectPrimitive.ScrollDownArrow
  const Icon = up ? IconChevronUp : IconChevronDown
  return part(
    Arrow,
    `select-scroll-${direction}-button`,
    [
      up ? "top-0" : "bottom-0",
      "z-10 flex h-[20px] w-full cursor-default items-center justify-center bg-(--ui-menu) p-0 ui-ink-muted [&_svg:not([class*='size-'])]:size-4",
    ],
    { children: <Icon /> },
  )
}
export const SelectScrollUpButton = scrollButton("up")
export const SelectScrollDownButton = scrollButton("down")
