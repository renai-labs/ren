import type { ComponentProps, ReactNode } from "react"
import { DialogClose, DialogFooter, DialogPanel, OpenDialog } from "@ren/ui/dialog"
import { ActionForm, SubmitButton } from "./action-form.js"
import { Button } from "@ren/ui/button"
import { FieldGroup } from "@ren/ui/field"

type Actions = {
  submit: string
  pending: boolean
  disabled?: boolean
  cancel?: boolean | "outline"
  dismissible?: boolean
}

export function Cancel(props: { disabled?: boolean; variant?: "ghost" | "outline"; children?: ReactNode }) {
  return (
    <DialogClose render={<Button type="button" variant={props.variant ?? "ghost"} />} disabled={props.disabled}>
      {props.children ?? "Cancel"}
    </DialogClose>
  )
}

export function FormFooter(props: Actions) {
  return (
    <DialogFooter>
      {props.cancel ? (
        <Cancel
          variant={props.cancel === "outline" ? "outline" : "ghost"}
          disabled={props.dismissible === false && props.pending}
        />
      ) : null}
      <SubmitButton pending={props.pending} disabled={props.disabled}>
        {props.submit}
      </SubmitButton>
    </DialogFooter>
  )
}

type FormProps = Actions & {
  title: ReactNode
  description: ReactNode
  children: ReactNode
  onSubmit: ComponentProps<typeof ActionForm>["onSubmit"]
  noValidate?: boolean
  fields?: "group" | "scroll"
}

export function OpenForm({ onClose, ...props }: FormProps & { onClose: () => void }) {
  return (
    <OpenDialog pending={!props.dismissible && props.pending} onClose={onClose}>
      <FormDialogContent cancel dismissible={false} {...props} />
    </OpenDialog>
  )
}

export function FormDialogContent(props: FormProps) {
  const scroll = props.fields === "scroll"
  const panel = scroll ? { "data-scroll": "body", className: "max-h-[90dvh] overflow-y-auto overscroll-contain" } : {}
  const submit: FormProps["onSubmit"] = (form, read) => {
    if (!props.pending && !props.disabled) props.onSubmit(form, read)
  }
  return (
    <DialogPanel {...panel} title={props.title} description={props.description}>
      <ActionForm noValidate={props.noValidate} onSubmit={submit}>
        {props.fields ? (
          <FieldGroup data-part={scroll ? "body" : undefined} className="gap-4">
            {props.children}
          </FieldGroup>
        ) : (
          props.children
        )}
        <FormFooter {...props} />
      </ActionForm>
    </DialogPanel>
  )
}
