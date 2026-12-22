"use client"

import { part } from "../lib/part.js"
import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"

import { Button } from "#components/button"
import { OverlayBackdrop, OverlayContent } from "#components/overlay-parts"

type DialogLayout = "form" | "confirm" | "wide" | "full" | "fill" | "fit"

export const Dialog = part(DialogPrimitive.Root, "dialog")

export function OpenDialog(props: { onClose: () => void; pending?: boolean | undefined; children: React.ReactNode }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !props.pending) props.onClose()
      }}
    >
      {props.children}
    </Dialog>
  )
}

export const DialogTrigger = part(DialogPrimitive.Trigger, "dialog-trigger")
export const DialogClose = part(DialogPrimitive.Close, "dialog-close")

export function DialogContent({
  className,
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
    <OverlayContent
      kind="dialog"
      backdrop={
        <OverlayBackdrop kind="dialog" className={overlayClassName} transparent={transparentBackdrop ?? false} />
      }
      data-width={layout}
      data-flush={flush ? "" : undefined}
      className={cn(
        // oxlint-disable-next-line ren/require-companion-class -- Base UI focuses the popup; its controls show focus rings
        "fixed z-50 grid w-full overlay-motion overflow-y-auto overscroll-contain outline-none [--ov-duration:200ms] [--ov-exit-duration:150ms] [--ov-scale:0.96] not-data-[width=fill]:justify-items-stretch data-[width=confirm]:[--dialog-width:420px] data-[width=full]:[--dialog-width:1000px] data-[width=wide]:[--dialog-width:750px]",
        "[--command-empty-pad:24px_8px] [--command-highlight:var(--ui-hover)] [--command-input-edge:var(--ui-line-3)] [--command-input-focus:var(--ui-accent)] [--command-input-radius:var(--ui-r)] [--command-input-surface:var(--ui-control)] [--command-input-weight:500] [--command-pad:0px] [--command-row-gap:10px] [--command-row-height:36px] [--command-row-weight:500] [--command-search-gap:8px] [--command-search-rule:transparent] [--command-surface:transparent]",
        custom && "top-1/2 left-1/2 max-h-[calc(100dvh-2rem)] -translate-1/2 gap-3 rounded-xl p-4",
        className,
      )}
      {...props}
    />
  )
}

export const DialogHeader = part("div", "dialog-header", "flex flex-col gap-1")

export function DialogFooter({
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
      {showCloseButton ? <DialogClose render={<Button variant="outline" />}>Close</DialogClose> : null}
    </div>
  )
}

export const DialogTitle = part(
  DialogPrimitive.Title,
  "dialog-title",
  "font-heading text-base/6 font-medium wrap-anywhere",
)
export const DialogDescription = part(
  DialogPrimitive.Description,
  "dialog-description",
  "text-sm wrap-anywhere text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
)

export function DialogPanel({
  title,
  description,
  children,
  headerClassName,
  headerStart,
  headerEnd,
  ...props
}: Omit<React.ComponentProps<typeof DialogContent>, "title"> & {
  title: React.ReactNode
  description?: React.ReactNode
  headerClassName?: string
  headerStart?: React.ReactNode
  headerEnd?: React.ReactNode
}) {
  return (
    <DialogContent {...props}>
      <DialogHeader className={headerClassName}>
        {headerStart}
        <DialogTitle>{title}</DialogTitle>
        {description ? <DialogDescription>{description}</DialogDescription> : null}
        {headerEnd}
      </DialogHeader>
      {children}
    </DialogContent>
  )
}
