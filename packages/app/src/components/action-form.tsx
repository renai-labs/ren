import { useState, type ChangeEvent, type ComponentProps, type ReactNode } from "react"
import { Button } from "@ren/ui/button"
import { IconChevronRight, type Icon } from "@tabler/icons-react"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@ren/ui/collapsible"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Textarea } from "@ren/ui/textarea"
import { Spinner } from "@ren/ui/spinner"
import { errorMessage } from "../lib/errors.js"
import { formText } from "../lib/format.js"

export function useSubmission<Args extends unknown[]>(
  submit: (...args: Args) => Promise<string | void>,
  failure: (cause: unknown) => string = errorMessage,
) {
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  return {
    pending,
    error,
    clear: () => setError(""),
    onSubmit: (...args: Args) => {
      if (pending) return
      setPending(true)
      setError("")
      void submit(...args)
        .catch(failure)
        .then((message) => {
          setError(message ?? "")
          setPending(false)
        })
    },
  }
}

export type ReadField = (name: string) => string
type Props = Omit<ComponentProps<"form">, "onSubmit"> & { onSubmit: (form: HTMLFormElement, read: ReadField) => void }

export function ActionForm({ onSubmit, className = "contents", ...props }: Props) {
  return (
    <form
      {...props}
      className={className}
      onSubmit={(event) => {
        event.preventDefault()
        const form = event.currentTarget
        let data: FormData | undefined
        onSubmit(form, (name) => formText((data ??= new FormData(form)), name).trim())
      }}
    />
  )
}

export const textInput = (label: string, value: string, change: (value: string) => void) => ({
  "aria-label": label,
  value,
  onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(event.currentTarget.value),
})

export function useFieldError() {
  const [problem, setProblem] = useState<{ id: string; message: string }>()
  const clear = () => setProblem(undefined)
  return {
    clear,
    input: (id: string) => (problem?.id === id ? { id, error: problem.message, onValueChange: clear } : { id }),
    error: (id: string) => (problem?.id === id ? problem.message : undefined),
    reject: (form: HTMLFormElement, id: string, message: string) => {
      setProblem({ id, message })
      form.querySelector<HTMLElement>(`#${CSS.escape(id)}`)?.focus()
    },
  }
}

type FieldInfo = {
  id: string
  label: ReactNode
  error?: string | undefined
  hint?: string | undefined
  help?: string | undefined
  "aria-invalid"?: ComponentProps<"input">["aria-invalid"]
}

type Control = Pick<FieldInfo, "id" | "aria-invalid"> & { "aria-describedby": string | undefined }

export function TextField(
  props: FieldInfo & { labelAction?: ReactNode; extra?: ReactNode; children: (input: Control) => ReactNode },
) {
  const { id, labelAction, error } = props
  const hint = props.help ?? props.hint
  const invalid = props["aria-invalid"] ?? (Boolean(error) || undefined)
  const describedBy = error ? `${id}-error` : hint && `${id}-hint`
  const label = <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
  return (
    <Field data-invalid={invalid}>
      {labelAction ? (
        <div className="flex items-center justify-between gap-3">
          {label}
          {labelAction}
        </div>
      ) : (
        label
      )}
      {props.children({ id, "aria-invalid": invalid, "aria-describedby": describedBy })}
      {props.extra}
      {error ? (
        <FieldError id={describedBy} className={error.includes("\n") ? "whitespace-pre-wrap" : undefined}>
          {error}
        </FieldError>
      ) : null}
      {hint && (!error || props.help) ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
    </Field>
  )
}

type FieldProps<T extends "input" | "textarea"> = Omit<ComponentProps<T>, "onChange"> &
  FieldInfo & {
    onValueChange?: (value: string) => void
  }

function field<T extends FieldProps<"input"> | FieldProps<"textarea">>(props: T) {
  const { label, error, hint, help, children, onValueChange, ...input } = props
  const onChange = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    onValueChange?.(event.currentTarget.value)
  const frame = { id: props.id, label, error, hint, help, extra: children, "aria-invalid": props["aria-invalid"] }
  return { frame, control: { ...input, onChange: onValueChange && onChange } }
}

export function InputField(props: FieldProps<"input">) {
  const input = field(props)
  return <TextField {...input.frame}>{(attrs) => <Input {...attrs} {...input.control} />}</TextField>
}

export function TextareaField(props: FieldProps<"textarea">) {
  const input = field(props)
  return <TextField {...input.frame}>{(attrs) => <Textarea {...attrs} {...input.control} />}</TextField>
}

export function optionalLabel(label: string, className = "font-normal text-muted-foreground") {
  return (
    <>
      {label}
      <span className={className}>Optional</span>
    </>
  )
}

export function OptionalNote({ label, ...props }: FieldProps<"textarea"> & { label: string }) {
  return (
    <TextareaField
      {...props}
      className="min-h-20"
      label={optionalLabel(label, "text-xs font-normal text-muted-foreground")}
    />
  )
}

type ActionProps = ComponentProps<typeof Button> & { pending: boolean }

type Action = Pick<ActionProps, "disabled" | "size" | "variant" | "className" | "aria-label" | "title"> & {
  icon?: Icon | undefined
}

export function actionButton(label: string, onClick?: () => void, { icon: Icon, ...button }: Action = {}) {
  return (
    <Button type="button" variant="ghost" onClick={onClick} {...button}>
      {Icon ? <Icon data-icon="inline-start" /> : null}
      {label}
    </Button>
  )
}

export function ActionButton({ pending, disabled, children, type = "button", ...props }: ActionProps) {
  return (
    <Button {...props} type={type} disabled={pending || disabled}>
      {pending ? <Spinner data-icon="inline-start" /> : null}
      {children}
    </Button>
  )
}

export function SubmitButton(props: Omit<ActionProps, "type">) {
  return <ActionButton {...props} type="submit" />
}

export function Disclosure(props: { label: string; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <Collapsible defaultOpen={props.defaultOpen ?? false}>
      <CollapsibleTrigger
        render={
          <Button type="button" variant="ghost" size="sm" className="group/disclosure -ml-2 text-muted-foreground" />
        }
      >
        <IconChevronRight
          data-icon="inline-start"
          className="transition-transform duration-150 ease-out group-aria-expanded/disclosure:rotate-90 motion-reduce:transition-none"
        />
        {props.label}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <FieldGroup className="gap-4 pt-3">{props.children}</FieldGroup>
      </CollapsibleContent>
    </Collapsible>
  )
}
