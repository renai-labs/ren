import { Dialog } from "@base-ui/react/dialog"
import type { Popover } from "@base-ui/react/popover"
import { IconX } from "@tabler/icons-react"
import { cn } from "cn"
import { createElement, type ComponentType, type PropsWithChildren, type ReactElement, type ReactNode } from "react"
import { Button } from "#components/button"

type PanelControls<R> = {
  trigger: ReactElement
  label?: ReactNode
  disabled?: boolean | undefined
  root?: R
}

export function triggerPanel<R extends object, P extends object>(
  Root: ComponentType<R>,
  Trigger: ComponentType<PropsWithChildren<{ render: ReactElement; disabled: boolean | undefined }>>,
  Content: ComponentType<Omit<P & PanelControls<R>, keyof PanelControls<R>>>,
) {
  return ({ trigger, label, disabled, root, ...content }: P & PanelControls<R>) =>
    createElement(
      Root,
      root,
      <Trigger render={trigger} disabled={disabled}>
        {label}
      </Trigger>,
      <Content {...content} />,
    )
}

export type Placement = Pick<Popover.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset" | "anchor">
type Position = Placement & { alignItemWithTrigger?: boolean | undefined }
type Surface = {
  Portal: ComponentType<PropsWithChildren>
  Positioner: ComponentType<PropsWithChildren<Position & { className: string }>>
}

export function floatingContent<P extends object>(
  { Portal, Positioner }: Surface,
  Popup: ComponentType<Omit<P & Position, keyof Position>>,
  defaults: Placement & { className?: string } = {},
) {
  return ({
    align = defaults.align ?? "center",
    alignOffset = defaults.alignOffset ?? 0,
    side = defaults.side ?? "bottom",
    sideOffset = defaults.sideOffset ?? 4,
    anchor,
    alignItemWithTrigger,
    ...popup
  }: P & Position) => (
    <Portal>
      <Positioner
        {...{ align, alignOffset, side, sideOffset, anchor }}
        {...(alignItemWithTrigger !== undefined && { alignItemWithTrigger })}
        className={defaults.className ?? "isolate z-50"}
      >
        <Popup {...popup} />
      </Positioner>
    </Portal>
  )
}

export const menuItemLayout = "items-center wrap-anywhere outline-hidden select-none"
export const surfaceClass =
  "origin-(--transform-origin) overlay-motion overscroll-contain rounded-(--ui-r-panel)! ui-menu-surface! ui-body! ui-ink-secondary!"
export const listClass = cn(surfaceClass, "max-h-(--available-height)! overflow-x-hidden! overflow-y-auto! p-[4px]!")
export const nudgeClass =
  "data-[side=bottom]:[translate:0_3px] data-[side=left]:[translate:-3px_0] data-[side=right]:[translate:3px_0] data-[side=top]:[translate:0_-3px]"

export const itemClass = cn(
  "relative flex cursor-default",
  menuItemLayout,
  "min-h-(--ui-ctl-lg)! gap-[8px]! rounded-(--ui-r)! p-[4px_8px]! ui-text-small! ui-leading-normal! font-[400]! ui-ink-secondary! data-disabled:pointer-events-none data-disabled:text-(--ui-text-4)! [&_svg]:pointer-events-none [&_svg]:flex-none [&_svg:not([class*=size-])]:size-[16px]!",
  "menu-active:bg-(--ui-selected)! menu-active:[--muted-foreground:var(--ui-text-2)] not-data-[variant=destructive]:menu-active:ui-ink-primary! not-data-[variant=destructive]:[&_svg:not([class*=text-])]:text-muted-foreground!",
  "data-[variant=destructive]:text-(--destructive)! data-[variant=destructive]:[&:is([data-highlighted],:focus)]:bg-[color-mix(in_srgb,var(--destructive)_16%,transparent)]!",
)
export const menuSeparator = "mx-[-4px] my-[4px] h-px bg-(--ov-sep)"

export function menuIndicatorClass(size?: "size-4") {
  return cn("pointer-events-none absolute right-2 flex", size, "items-center justify-center ui-ink-muted")
}

export function OverlayBackdrop({
  kind,
  transparent,
  className,
  ...props
}: Dialog.Backdrop.Props & {
  kind: "dialog" | "sheet"
  transparent?: boolean
}) {
  return (
    <Dialog.Backdrop
      data-slot={kind === "dialog" ? "dialog-overlay" : "sheet-overlay"}
      data-transparent={transparent ? "" : undefined}
      className={cn(
        "fixed inset-0 isolate z-50",
        "transition-opacity duration-200 ease-out data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:opacity-0",
        kind === "dialog" ? "bg-(--ov-backdrop)! data-transparent:bg-transparent!" : "bg-(--ov-backdrop-sheet)",
        className,
      )}
      {...props}
    />
  )
}

export function OverlayContent({
  kind,
  showCloseButton = true,
  backdrop,
  children,
  ...popup
}: Dialog.Popup.Props & {
  kind: "dialog" | "sheet"
  showCloseButton?: boolean
  backdrop?: ReactNode
}) {
  return (
    <Dialog.Portal data-slot={`${kind}-portal`}>
      {backdrop ?? <OverlayBackdrop kind={kind} />}
      <Dialog.Popup data-slot={`${kind}-content`} {...popup}>
        {children}
        {showCloseButton ? (
          <Dialog.Close
            data-slot={`${kind}-close`}
            data-close="icon"
            render={<Button variant="ghost" className="absolute" size="icon-sm" />}
          >
            <IconX />
            <span className="sr-only">Close</span>
          </Dialog.Close>
        ) : null}
      </Dialog.Popup>
    </Dialog.Portal>
  )
}
