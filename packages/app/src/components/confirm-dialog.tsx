import { useState, type RefObject } from "react"
import { Button } from "@ren/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ren/ui/dialog"
import { Spinner } from "@ren/ui/spinner"

export type Confirmation = {
  title: string
  description: string
  action: string
  cancel?: string | undefined
  working?: string | undefined
  tone?: "destructive" | "default" | undefined
}

export function ConfirmDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  confirmation: Confirmation
  onConfirm: () => void | Promise<unknown>
  finalFocus?: RefObject<HTMLElement | null> | undefined
}) {
  const [pending, setPending] = useState(false)
  const confirm = () => {
    setPending(true)
    return Promise.resolve()
      .then(() => props.onConfirm())
      .then(
        () => props.onOpenChange(false),
        () => undefined,
      )
      .finally(() => setPending(false))
  }
  return (
    <Dialog open={props.open} onOpenChange={(open) => (pending ? undefined : props.onOpenChange(open))}>
      <DialogContent
        finalFocus={props.finalFocus ?? true}
        data-dialog="confirm"
        data-tone={props.confirmation.tone ?? "destructive"}
      >
        <DialogHeader>
          <DialogTitle>{props.confirmation.title}</DialogTitle>
          <DialogDescription>{props.confirmation.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />} disabled={pending}>
            {props.confirmation.cancel ?? "Cancel"}
          </DialogClose>
          <Button
            variant={props.confirmation.tone === "default" ? "default" : "destructive"}
            className={
              props.confirmation.tone === "default"
                ? undefined
                : "bg-destructive text-primary-foreground hover:bg-destructive/90 dark:bg-destructive dark:hover:bg-destructive/90"
            }
            disabled={pending}
            onClick={() => void confirm()}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {pending ? (props.confirmation.working ?? props.confirmation.action) : props.confirmation.action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
