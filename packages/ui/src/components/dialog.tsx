"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"

import { Button } from "#components/button"
import { OverlayBackdrop, OverlayIconClose } from "#components/overlay-parts"

type DialogLayout = "form" | "confirm" | "wide" | "full" | "fill" | "fit"

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay(props: DialogPrimitive.Backdrop.Props & { transparent?: boolean }) {
  return <OverlayBackdrop kind="dialog" {...props} />
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  overlayClassName,
  layout = "form",
  flush,
  transparentBackdrop,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
  overlayClassName?: string
  layout?: DialogLayout
  flush?: boolean
  transparentBackdrop?: boolean
}) {
  const custom = layout === "fit" || layout === "fill"
  return (
    <DialogPortal>
      <DialogOverlay className={overlayClassName} transparent={transparentBackdrop ?? false} />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        data-width={layout}
        data-flush={flush ? "" : undefined}
        className={cn(
          // oxlint-disable-next-line ren/require-companion-class -- Base UI focuses the popup; its controls show focus rings
          "fixed z-50 grid w-full overflow-y-auto outline-none",
          custom && "top-1/2 left-1/2 max-h-[calc(100dvh-2rem)] -translate-1/2 gap-3 rounded-xl p-4",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton ? <OverlayIconClose slot="dialog-close" /> : null}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-header" className={cn("flex flex-col gap-1", className)} {...props} />
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("flex flex-wrap items-center justify-end gap-2", className)}
      {...props}
    >
      {children}
      {showCloseButton ? (
        <DialogPrimitive.Close render={<Button variant="outline" />}>Close</DialogPrimitive.Close>
      ) : null}
    </div>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("font-heading text-base/6 font-medium wrap-anywhere", className)}
      {...props}
    />
  )
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm wrap-anywhere text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className,
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
