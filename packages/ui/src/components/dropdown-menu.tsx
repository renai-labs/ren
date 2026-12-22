import { menuItem, menuSurface } from "../lib/menu-surface.js"
import { Fragment, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react"
import { itemClass, menuIndicatorClass, nudgeClass, triggerPanel } from "#components/overlay-parts"
import { part } from "../lib/part.js"
import { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { cn } from "cn"
import { IconChevronRight, IconCheck } from "@tabler/icons-react"

export const DropdownMenu = part(MenuPrimitive.Root, "dropdown-menu")
export const DropdownMenuTrigger = part(MenuPrimitive.Trigger, "dropdown-menu-trigger")

export const DropdownMenuContent = menuSurface(
  MenuPrimitive.Positioner,
  "dropdown-menu-content",
  cn("w-(--anchor-width) min-w-32", nudgeClass),
)

export const Dropdown = triggerPanel<
  Pick<ComponentProps<typeof DropdownMenu>, "open" | "onOpenChange" | "onOpenChangeComplete">,
  ComponentProps<typeof DropdownMenuContent>
>(DropdownMenu, DropdownMenuTrigger, DropdownMenuContent)

export const DropdownMenuGroup = part(MenuPrimitive.Group, "dropdown-menu-group")

export const DropdownMenuLabel = part(
  MenuPrimitive.GroupLabel,
  "dropdown-menu-label",
  "p-[6px_8px_4px] ui-caption ui-weight-medium!",
)

export const DropdownMenuItem = menuItem("dropdown-menu-item", "group/dropdown-menu-item")

type Action = { label: string; icon?: ReactNode; shortcut?: string; onClick: (() => void) | undefined }

export function DropdownActions(props: { items: readonly Action[]; children?: ReactNode }) {
  return (
    <DropdownMenuGroup>
      {props.children}
      {props.items.map((item) => (
        <DropdownMenuItem key={item.label} disabled={!item.onClick} onClick={item.onClick}>
          {item.icon}
          {item.label}
          {item.shortcut ? <DropdownMenuShortcut>{item.shortcut}</DropdownMenuShortcut> : null}
        </DropdownMenuItem>
      ))}
    </DropdownMenuGroup>
  )
}

export const DropdownMenuSub = part(MenuPrimitive.SubmenuRoot, "dropdown-menu-sub")

export const DropdownMenuSubTrigger = part(MenuPrimitive.SubmenuTrigger, "dropdown-menu-sub-trigger", itemClass, {
  children: (label) => (
    <>
      {label}
      <IconChevronRight className="ml-auto size-[14px]" />
    </>
  ),
})

export const DropdownMenuSubContent = menuSurface(
  MenuPrimitive.Positioner,
  "dropdown-menu-sub-content",
  "w-auto min-w-24",
  {
    alignOffset: -3,
    side: "right",
    sideOffset: 0,
  },
)

function choice<T extends typeof MenuPrimitive.CheckboxItem | typeof MenuPrimitive.RadioItem>(
  Item: T,
  slot: string,
  Indicator: typeof MenuPrimitive.CheckboxItemIndicator | typeof MenuPrimitive.RadioItemIndicator,
) {
  return part(Item, slot, [itemClass, "pe-[32px]!"], {
    children: (label) => (
      <>
        <span className={menuIndicatorClass()} data-slot={`${slot}-indicator`}>
          <Indicator>
            <IconCheck className="size-[14px]" />
          </Indicator>
        </span>
        {label}
      </>
    ),
  })
}

export const DropdownMenuCheckboxItem = choice(
  MenuPrimitive.CheckboxItem,
  "dropdown-menu-checkbox-item",
  MenuPrimitive.CheckboxItemIndicator,
)
export const DropdownMenuRadioGroup = part(MenuPrimitive.RadioGroup, "dropdown-menu-radio-group")
export const DropdownMenuRadioItem = choice(
  MenuPrimitive.RadioItem,
  "dropdown-menu-radio-item",
  MenuPrimitive.RadioItemIndicator,
)

export function DropdownChoices<Value extends string>(props: {
  value: string
  choices: readonly { value: Value; label: ReactNode; icon?: React.ElementType | ReactElement; separator?: boolean }[]
  onChange: (value: Value) => void
  item?: Pick<MenuPrimitive.RadioItem.Props, "className" | "closeOnClick">
  heading?: string
  children?: ReactNode
}) {
  const select = (value: string) => {
    const option = props.choices.find((item) => item.value === value)
    if (option) props.onChange(option.value)
  }
  const list = (
    <DropdownMenuRadioGroup value={props.value} onValueChange={select}>
      {props.children}
      {props.choices.map(({ value, label, icon: Icon, separator }) => (
        <Fragment key={value}>
          <DropdownMenuRadioItem value={value} closeOnClick {...props.item}>
            {Icon && !isValidElement(Icon) ? <Icon /> : Icon}
            {label}
          </DropdownMenuRadioItem>
          {separator ? <DropdownMenuSeparator /> : null}
        </Fragment>
      ))}
    </DropdownMenuRadioGroup>
  )
  return props.heading ? (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{props.heading}</DropdownMenuLabel>
      {list}
    </DropdownMenuGroup>
  ) : (
    list
  )
}

export const DropdownMenuSeparator = part(
  MenuPrimitive.Separator,
  "dropdown-menu-separator",
  "mx-[-4px]! my-[4px]! h-px bg-(--ov-sep)",
)
export const DropdownMenuShortcut = part(
  "span",
  "dropdown-menu-shortcut",
  "ml-auto shrink-0 ui-caption leading-(--text-xs--line-height) tracking-[0] [[data-highlighted]>&]:ui-ink-secondary",
)
