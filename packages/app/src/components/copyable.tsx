import { IconCopy } from "@tabler/icons-react"
import { useState, type ReactNode } from "react"
import type { UseMutationResult } from "@tanstack/react-query"
import { Field, FieldError, FieldGroup, FieldLabel } from "@ren/ui/field"
import { DialogClose, DialogFooter } from "@ren/ui/dialog"
import { Button } from "@ren/ui/button"
import { ActionForm, type ReadField } from "./action-form.js"
import { FormFooter } from "./form-dialog-content.js"
import { SelectField } from "./option-select.js"
import { errorMessage } from "../lib/errors.js"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@ren/ui/input-group"
import { useCopy } from "../lib/use-copy.js"

export function CopyResult(props: { children: ReactNode }) {
  return (
    <>
      <FieldGroup>{props.children}</FieldGroup>
      <DialogFooter>
        <DialogClose render={<Button />}>Done</DialogClose>
      </DialogFooter>
    </>
  )
}

const expiry = { never: "Never", "1d": "In 1 day", "7d": "In 7 days", "30d": "In 30 days", "1y": "In 1 year" }
export function IssueForm<T extends keyof typeof expiry>(props: {
  action: Pick<UseMutationResult, "isPending" | "error">
  choices: readonly T[]
  initial: NoInfer<T>
  submit: string
  hint: string
  onSubmit: (expiresIn: T, form: HTMLFormElement, read: ReadField) => void
  children: ReactNode
}) {
  const { isPending, error } = props.action
  const [value, setValue] = useState<T>(props.initial)
  const items = props.choices.map((value) => ({ value, label: expiry[value] }))
  const select = { label: "Expires", items, value, onChange: setValue }
  return (
    <ActionForm onSubmit={(form, read) => !isPending && props.onSubmit(value, form, read)}>
      <FieldGroup>
        {props.children}
        <SelectField {...select}>{`${props.hint} You can revoke it at any time.`}</SelectField>
        {error ? <FieldError>{errorMessage(error)}</FieldError> : null}
      </FieldGroup>
      <FormFooter cancel pending={isPending} submit={props.submit} />
    </ActionForm>
  )
}

export function Copyable(props: { id: string; label: string; value: string }) {
  const label = props.label.toLowerCase()
  const copy = useCopy(`Couldn’t copy the ${label}`)
  const onCopy = () => copy?.(props.value, `${props.label} copied`)
  return (
    <Field>
      <FieldLabel htmlFor={props.id}>{props.label}</FieldLabel>
      <InputGroup>
        <InputGroupInput id={props.id} readOnly value={props.value} className="font-mono text-xs" />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label={`Copy ${label}`} disabled={!copy} onClick={onCopy}>
            <IconCopy />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </Field>
  )
}
