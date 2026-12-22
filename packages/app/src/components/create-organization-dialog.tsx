import { ActionForm, SubmitButton, InputField, useSubmission } from "./action-form.js"
import { FormFooter } from "./form-dialog-content.js"
import { useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { Dialog, DialogPanel } from "@ren/ui/dialog"
import { FieldDescription, FieldError, FieldGroup } from "@ren/ui/field"
import { Auth } from "@ren/schema/auth"
import { isSlugTaken, useSlugTaken } from "../lib/auth.js"
import { resetSession } from "../lib/chat.js"
import { RouterContext } from "../lib/router-context.js"

const title = "Create organization"
const submit = (pending: boolean) => <SubmitButton pending={pending}>{title}</SubmitButton>
const footer = (pending: boolean) => <FormFooter pending={pending} submit={title} />

export function CreateOrganizationForm(props: {
  onCreated?: () => void
  footer?: (pending: boolean) => React.ReactNode
}) {
  const { auth, queryClient } = RouterContext.useRouterContext()
  const navigate = useNavigate()
  const [name, setName] = useState("")
  const [takenSlug, setTakenSlug] = useState("")
  const trimmed = name.trim()
  const slug = Auth.organizationSlug(trimmed)
  const unavailable = useSlugTaken(auth, slug)
  const taken = unavailable || (slug !== "" && slug === takenSlug)
  const conflict = taken ? "This slug is already in use." : ""
  const form = useSubmission(async () => {
    if (!trimmed) return "Enter a name."
    if (taken) return
    const result = await auth.organization.create({ name: trimmed, slug })
    if (result.error) {
      if (!isSlugTaken(result.error)) return result.error.message ?? "Failed to create organization."
      return setTakenSlug(slug)
    }
    resetSession(queryClient)
    props.onCreated?.()
    return navigate({ to: "/" })
  })
  return (
    <ActionForm onSubmit={form.onSubmit}>
      <FieldGroup className="gap-4">
        <InputField
          label="Name"
          id="organization-name"
          placeholder="Organization name"
          value={name}
          error={form.error || conflict}
          onValueChange={(value) => {
            setName(value)
            form.clear()
          }}
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the dialog exists to take this name
          autoFocus
        >
          {slug ? (
            <FieldDescription className="font-mono" aria-live="polite">
              {slug}
            </FieldDescription>
          ) : null}
          {form.error ? <FieldError>{conflict}</FieldError> : null}
        </InputField>
      </FieldGroup>
      {(props.footer ?? submit)(form.pending)}
    </ActionForm>
  )
}

export function CreateOrganizationDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPanel title={title} description="A shared home for your teams and their projects.">
        {props.open ? <CreateOrganizationForm onCreated={() => props.onOpenChange(false)} footer={footer} /> : null}
      </DialogPanel>
    </Dialog>
  )
}
