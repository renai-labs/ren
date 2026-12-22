import { useRef, useState, type ChangeEvent } from "react"
import { AuthForm } from "@ren/client"

const required = (label: string, autoComplete: string, placeholder: string, hint?: string) => ({
  label,
  hint,
  input: { autoComplete, placeholder, required: true, type: autoComplete === "email" ? "email" : undefined },
})
const reset = { autoComplete: "new-password" }
const fields = {
  email: required("Email", "email", "you@company.com"),
  name: required("Name", "name", "Maya Chen"),
  password: required("Password", "current-password", "Your password"),
  create: required("Password", "new-password", "Create a password", AuthForm.passwordHint),
  reset: { label: "New password", hint: AuthForm.passwordHint, input: reset },
  confirm: { label: "Confirm new password", hint: undefined, input: reset },
}

export function useAuthInput(kind: keyof typeof fields, id: string, initial = "") {
  const ref = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(initial)
  const [error, setError] = useState("")
  const { input, label, hint } = fields[kind]
  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    setValue(event.currentTarget.value)
    setError("")
  }
  return {
    kind,
    input: { ...input, ref, value, onChange },
    field: { id, label, hint, error },
    value,
    setError,
    validate(message: string) {
      setError(message)
      if (message) ref.current?.focus()
      return !message
    },
  }
}
