import { useState, type ComponentProps, type RefObject } from "react"
import { Button } from "@ren/ui/button"
import { Dialog, DialogFooter, DialogPanel } from "@ren/ui/dialog"
import { ActionButton, useSubmission } from "./action-form.js"
import { Cancel } from "./form-dialog-content.js"
import { IconAlertTriangle } from "@tabler/icons-react"

export type Confirmation = {
  title: string
  description: string
  action: string
  cancel?: string | undefined
  working?: string | undefined
  tone?: "destructive" | "default" | undefined
}

export type Decision = { confirmation: Confirmation; onConfirm: () => void | Promise<unknown> }
type Focus = { finalFocus?: RefObject<HTMLElement | null> | undefined }

export function useConfirmation<T>(decide: (value: T) => Decision & Focus) {
  const [value, setValue] = useState<T>()
  const close = () => setValue(undefined)
  const dialog = value === undefined ? null : <ConfirmDialog open onOpenChange={close} {...decide(value)} />
  return [setValue, dialog] as const
}

const mark = (
  <span
    aria-hidden="true"
    className="absolute top-0 left-0 grid size-(--ui-ctl) place-items-center ui-round bg-(--c-danger-tint) text-(--destructive)"
  >
    <IconAlertTriangle size={16} />
  </span>
)

export function ConfirmButton({
  confirmation,
  onConfirm,
  ...button
}: Decision & Omit<ComponentProps<typeof Button>, "type" | "onClick">) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button {...button} type="button" onClick={() => setOpen(true)} />
      <ConfirmDialog open={open} onOpenChange={setOpen} confirmation={confirmation} onConfirm={onConfirm} />
    </>
  )
}

export function ConfirmDialog(
  props: Decision &
    Focus & {
      open: boolean
      onOpenChange: (open: boolean) => void
    },
) {
  const { pending, onSubmit } = useSubmission(async () => {
    await props.onConfirm()
    props.onOpenChange(false)
  })
  const { title, description, action, cancel, working, tone = "destructive" } = props.confirmation
  const destructive = tone === "destructive"
  return (
    <Dialog open={props.open} onOpenChange={(open) => (pending ? undefined : props.onOpenChange(open))}>
      <DialogPanel
        title={title}
        description={description}
        headerClassName={destructive ? "relative ps-[calc(var(--ui-ctl)+var(--ui-space-2xl))]" : ""}
        headerEnd={destructive ? mark : null}
        finalFocus={props.finalFocus ?? true}
        layout="confirm"
        data-dialog="confirm"
        data-tone={tone}
      >
        <DialogFooter>
          <Cancel disabled={pending}>{cancel}</Cancel>
          <ActionButton variant={tone} pending={pending} onClick={onSubmit}>
            {pending ? (working ?? action) : action}
          </ActionButton>
        </DialogFooter>
      </DialogPanel>
    </Dialog>
  )
}
