import { Dialog } from "@base-ui/react/dialog"
import { IconX } from "@tabler/icons-react"
import { cn } from "cn"
import { Button } from "#components/button"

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
      className={cn("fixed inset-0 isolate z-50", className)}
      {...props}
    />
  )
}

export function OverlayIconClose(props: { slot: "dialog-close" | "sheet-close" }) {
  return (
    <Dialog.Close
      data-slot={props.slot}
      data-close="icon"
      render={<Button variant="ghost" className="absolute" size="icon-sm" />}
    >
      <IconX />
      <span className="sr-only">Close</span>
    </Dialog.Close>
  )
}
