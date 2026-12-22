import { Streamdown } from "streamdown"
import { IconPencil } from "@tabler/icons-react"
import { cn } from "cn"
import { Button } from "@ren/ui/button"
import { Textarea } from "@ren/ui/textarea"
import { actionButton, textInput } from "./action-form.js"
import { useTextDraft } from "./editable-text.js"
import { Keyboard } from "../platform/keyboard.js"

export function InstructionsField(props: {
  label: string
  value: string
  placeholder: string
  empty?: string | undefined
  readOnly: boolean
  saving: boolean
  onSave: (value: string) => Promise<unknown>
}) {
  const draft = useTextDraft(props.value)
  if (draft.editing) {
    const disabled = props.saving || !draft.changed || props.readOnly
    const save = () => {
      if (!disabled) void props.onSave(draft.text).then(draft.onSaved, () => undefined)
    }
    return (
      <div className="flex flex-col gap-2">
        <Textarea
          {...textInput(props.label, draft.text, draft.change)}
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the editor opens because the person asked to edit
          autoFocus
          onKeyDown={Keyboard.submit(save, draft.changed ? undefined : draft.discard)}
          placeholder={props.placeholder}
          className="min-h-80 rounded-xl bg-card p-4 font-mono text-sm dark:bg-card"
        />
        <div className="flex justify-end gap-2">
          {actionButton("Cancel", draft.discard, { size: "sm", disabled: props.saving })}
          <Button size="sm" disabled={disabled} onClick={save}>
            {props.saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className="group/instructions relative min-h-24 rounded-xl border bg-card p-4">
      {props.readOnly ? null : (
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            "absolute top-2 right-2 text-muted-foreground",
            props.value &&
              "opacity-0 transition-opacity duration-150 ease-out group-hover/instructions:opacity-100 focus-visible:opacity-100",
          )}
          onClick={() => draft.change(props.value)}
        >
          <IconPencil />
          Edit
        </Button>
      )}
      {props.value ? (
        <Streamdown
          controls={false}
          className="min-w-0 text-sm/relaxed wrap-anywhere [&_h1]:text-lg [&_h2]:text-base [&_h3]:text-sm"
        >
          {props.value}
        </Streamdown>
      ) : (
        <p className="text-sm/relaxed text-muted-foreground">{props.empty ?? "No instructions yet."}</p>
      )}
    </div>
  )
}
