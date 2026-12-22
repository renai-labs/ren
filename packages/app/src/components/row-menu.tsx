import { Fragment, useState, type ReactElement, type ReactNode, type RefObject } from "react"
import { IconDots, type Icon } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Dropdown, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator } from "@ren/ui/dropdown-menu"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@ren/ui/context-menu"
import { useConfirmation, type Confirmation, type Decision } from "./confirm-dialog.js"

export interface RowMenuItem {
  readonly label: string
  readonly icon: Icon
  readonly onSelect: () => void | Promise<unknown>
  readonly confirm?: Confirmation | undefined
  readonly destructive?: boolean | undefined
  readonly disabled?: boolean
}

const separated = (items: ReadonlyArray<RowMenuItem>, index: number) =>
  Boolean(items[index]?.confirm) && index > 0 && !items[index - 1]?.confirm

const variantOf = (item: RowMenuItem) => ((item.destructive ?? Boolean(item.confirm)) ? "destructive" : "default")

function useChoice(items: readonly RowMenuItem[], finalFocus?: RefObject<HTMLElement | null>, onChoose?: () => void) {
  const choose = (item: RowMenuItem) => {
    onChoose?.()
    return item.onSelect()
  }
  const [ask, dialog] = useConfirmation<Decision>((decision) => ({ ...decision, finalFocus }))
  const [chosen, setChosen] = useState<RowMenuItem>()
  return {
    render: (Item: typeof DropdownMenuItem, Separator: typeof DropdownMenuSeparator) =>
      items.map((item, index) => (
        <Fragment key={item.label}>
          {separated(items, index) ? <Separator /> : null}
          <Item
            disabled={item.disabled}
            variant={variantOf(item)}
            onClick={() => (item.confirm ? setChosen(item) : void choose(item))}
          >
            <item.icon />
            {item.label}
          </Item>
        </Fragment>
      )),
    onOpenChangeComplete: (open: boolean) => {
      if (open || !chosen?.confirm) return
      setChosen(undefined)
      ask({ confirmation: chosen.confirm, onConfirm: () => choose(chosen) })
    },
    dialog,
  }
}

export function RowMenu(props: {
  label: string
  items: ReadonlyArray<RowMenuItem>
  className?: string | undefined
  trigger?: ReactElement
  children?: ReactNode
  before?: ReactNode
  onChoose?: () => void
  finalFocus?: RefObject<HTMLElement | null>
  menuClassName?: string
  side?: "top" | "right" | "bottom" | "left"
}) {
  const choice = useChoice(props.items, props.finalFocus, props.onChoose)
  if (props.items.length === 0 && !props.before) return null
  return (
    <>
      <Dropdown
        root={{ onOpenChangeComplete: choice.onOpenChangeComplete }}
        trigger={
          props.trigger ?? (
            <Button
              variant="ghost"
              size="icon-sm"
              className={props.className ?? "-my-1 flex text-muted-foreground"}
              aria-label={props.label}
            />
          )
        }
        label={props.children ?? <IconDots />}
        side={props.side ?? "bottom"}
        align={props.side === "top" ? "center" : "end"}
        className={props.menuClassName ?? "w-auto max-w-80 min-w-44"}
      >
        {props.before}
        <DropdownMenuGroup>{choice.render(DropdownMenuItem, DropdownMenuSeparator)}</DropdownMenuGroup>
      </Dropdown>
      {choice.dialog}
    </>
  )
}

export function RowContextMenu(props: {
  items: ReadonlyArray<RowMenuItem>
  render: ReactElement
  children: ReactNode
}) {
  const choice = useChoice(props.items)
  return (
    <>
      <ContextMenu onOpenChangeComplete={choice.onOpenChangeComplete}>
        <ContextMenuTrigger render={props.render}>{props.children}</ContextMenuTrigger>
        <ContextMenuContent className="w-44">{choice.render(ContextMenuItem, ContextMenuSeparator)}</ContextMenuContent>
      </ContextMenu>
      {choice.dialog}
    </>
  )
}
