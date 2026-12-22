import { useState } from "react"
import { IconPencil } from "@tabler/icons-react"
import { Button, IconButton } from "@ren/ui/button"
import { Input } from "@ren/ui/input"
import { Spinner } from "@ren/ui/spinner"
import { Textarea } from "@ren/ui/textarea"
import { Tip } from "@ren/ui/tooltip"
import { cn } from "cn"
import { textInput } from "./action-form.js"

export function useTextDraft(value: string) {
  const [draft, setDraft] = useState<string>()
  const text = draft ?? value
  return {
    text,
    change: setDraft,
    editing: draft !== undefined,
    changed: text !== value,
    discard: () => setDraft(undefined),
    onSaved: () => setDraft((current) => (current === text ? undefined : current)),
  }
}

type Props = {
  value: string
  label: string
  placeholder?: string | undefined
  required?: boolean | undefined
  readOnly?: boolean | undefined
  multiline?: boolean | undefined
  className?: string | undefined
  editing?: boolean | undefined
  showIcon?: boolean | undefined
  tooltip?: string | false | undefined
  onEditingChange?: ((editing: boolean) => void) | undefined
  onCommit: (value: string) => Promise<unknown>
}

function TextView(props: Props & { saving: boolean; onEdit: () => void }) {
  const content = props.value || props.placeholder
  const text = cn(
    props.multiline ? "line-clamp-3 break-words whitespace-pre-wrap" : "truncate",
    !props.value && "text-muted-foreground",
  )
  if (props.readOnly) return <span className={cn("min-w-0 text-sm", text)}>{content}</span>
  const spinner = props.saving ? <Spinner /> : null
  return (
    <span
      className={cn("flex min-w-0 gap-1 text-sm", props.multiline ? "items-start" : "items-center", props.className)}
    >
      <Tip label={props.tooltip ?? props.value}>
        <Button
          onClick={props.onEdit}
          variant="ghost"
          className={cn(
            "h-auto min-w-0 cursor-text justify-start p-0 text-left font-normal hover:bg-transparent",
            text,
            props.multiline ? "shrink py-1" : "block shrink",
          )}
        >
          {content}
        </Button>
      </Tip>
      {props.showIcon === false ? (
        spinner
      ) : (
        <IconButton
          icon={props.saving ? Spinner : IconPencil}
          className="shrink-0 text-muted-foreground"
          aria-label={`Edit ${props.label}`}
          onClick={props.onEdit}
        />
      )}
    </span>
  )
}

export function EditableText(props: Props) {
  const draft = useTextDraft(props.value)
  const [localEditing, setLocalEditing] = useState(false)
  const editing = props.editing ?? localEditing
  const setEditing = (next: boolean) => {
    if (!next) draft.discard()
    setLocalEditing(next)
    props.onEditingChange?.(next)
  }
  const [saving, setSaving] = useState(false)
  if (!editing || props.readOnly) return <TextView {...props} saving={saving} onEdit={() => setEditing(true)} />
  const commit = async () => {
    const next = draft.text.trim()
    setEditing(false)
    if (next === props.value || (props.required && !next)) return
    setSaving(true)
    await props.onCommit(next).catch(() => undefined)
    setSaving(false)
  }
  const Control = props.multiline ? Textarea : Input
  return (
    <Control
      // oxlint-disable-next-line jsx-a11y/no-autofocus -- the field opens because the person asked to edit
      autoFocus
      {...textInput(props.label, draft.text, draft.change)}
      placeholder={props.placeholder}
      className={cn("max-w-full", props.multiline ? "max-h-48 w-3xl" : "h-8 w-72", props.className)}
      onFocus={(event) => {
        if (!props.multiline) event.currentTarget.select()
      }}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === "Escape") setEditing(false)
        if (event.key === "Enter" && !(props.multiline && event.shiftKey)) {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )
}
