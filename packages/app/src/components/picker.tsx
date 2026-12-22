export * as Picker from "./picker.js"

import { Search } from "@ren/schema/search"
import { Suspense, useState, type ComponentProps, type ReactElement, type ReactNode } from "react"
import { PopoverPanel } from "@ren/ui/popover"
import { Spinner } from "@ren/ui/spinner"
import { Cancel } from "./form-dialog-content.js"
import { Checkbox } from "@ren/ui/checkbox"
export { SearchField } from "@ren/ui/input-group"
import { DialogPanel, DialogFooter, OpenDialog } from "@ren/ui/dialog"
import { FieldError } from "@ren/ui/field"
import { ActionButton } from "./action-form.js"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@ren/ui/command"

const command = "rounded-none! **:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:text-xs"

export type Trigger = { trigger: ReactElement; children: ReactNode }

export function Popup<Value>(
  props: Trigger & {
    className?: string
    side?: "top"
    onChange?: (value: Value) => void
    content: (select: (value: Value) => void) => ReactNode
  },
) {
  const [open, setOpen] = useState(false)
  const select = (value: Value) => {
    setOpen(false)
    props.onChange?.(value)
  }
  return (
    <PopoverPanel
      root={{ open, onOpenChange: setOpen }}
      trigger={props.trigger}
      label={props.children}
      align="start"
      {...(props.side && { side: props.side })}
      className={props.className ?? "w-60 gap-0 p-0"}
    >
      <Suspense fallback={<Spinner className="m-4 self-center" />}>{props.content(select)}</Suspense>
    </PopoverPanel>
  )
}

export function useFilter<T>(items: ReadonlyArray<T>, fields: (item: T) => ReadonlyArray<string | undefined>) {
  const [value, setValue] = useState("")
  return {
    input: { value, onChange: setValue },
    shown: value ? items.filter((item) => Search.matches(value, ...fields(item))) : items,
    onOpenChange: (open: boolean) => {
      if (!open) setValue("")
    },
  }
}

export function toggleKey(current: ReadonlySet<string>, key: string, { checked } = { checked: !current.has(key) }) {
  const next = new Set(current)
  if (checked) next.add(key)
  else next.delete(key)
  return next
}

export function useBatch() {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  const [saving, setSaving] = useState(false)
  const toggle = (key: string) => {
    if (!saving) setPicked((current) => toggleKey(current, key))
  }
  async function save<T extends { id: string }>(items: T[], write: (item: T) => Promise<unknown>) {
    setSaving(true)
    const results = await Promise.allSettled(items.map(write))
    const failures = items.flatMap<{ item: T; reason: unknown }>((item, index) => {
      const result = results[index]
      return result?.status === "rejected" ? [{ item, reason: result.reason }] : []
    })
    setPicked(new Set(failures.map((failure) => failure.item.id)))
    setSaving(false)
    return { failures, added: items.filter((_, index) => results[index]?.status === "fulfilled") }
  }
  return { picked, toggle, saving, save, setPicked, reset: () => setPicked(new Set()) }
}

export function Content(props: {
  title: string
  description?: ReactNode
  children: ReactNode
  pending: boolean
  disabled: boolean
  action: ReactNode
  error?: ReactNode
  onSubmit: () => void
  cancelVariant?: "ghost" | "outline"
}) {
  return (
    <DialogPanel title={props.title} description={props.description}>
      {props.children}
      <FieldError>{props.error}</FieldError>
      <DialogFooter className={props.action ? undefined : "sm:justify-end"}>
        <Cancel variant={props.cancelVariant ?? "outline"} disabled={props.pending} />
        {props.action ? (
          <ActionButton pending={props.pending} disabled={props.disabled} onClick={props.onSubmit}>
            {props.action}
          </ActionButton>
        ) : null}
      </DialogFooter>
    </DialogPanel>
  )
}

export function Dialog({ onClose, ...props }: ComponentProps<typeof Content> & { onClose: () => void }) {
  return (
    <OpenDialog pending={props.pending} onClose={onClose}>
      <Content {...props} />
    </OpenDialog>
  )
}

export function SearchList({ children, className = "pt-1", ...input }: ComponentProps<typeof CommandInput>) {
  return (
    <Command className="rounded-none bg-transparent p-0 **:data-[slot=command-input-wrapper]:mx-0 **:data-[slot=command-input-wrapper]:mt-0">
      <CommandInput {...input} />
      <CommandList className={className}>{children}</CommandList>
    </Command>
  )
}

export type Choice = {
  id: string
  name: string
  icon?: ReactNode
  content?: ReactNode
  detail?: ReactNode
  value?: string
  keywords?: string[]
}

export function Group<T extends Choice>(props: {
  choices: ReadonlyArray<T>
  value?: string | Pick<ReadonlySet<string>, "has">
  heading?: string | undefined
  onSelect: (item: T) => void
  children?: ReactNode
}) {
  const selected = props.value
  const single = typeof selected === "string"
  const multiple = typeof selected === "object"
  return (
    <CommandGroup className={multiple ? "p-0" : undefined} heading={props.heading}>
      {props.choices.map((choice) => {
        const checked = multiple && selected.has(choice.id)
        return (
          <CommandItem
            key={choice.id}
            value={choice.value ?? choice.id}
            keywords={choice.keywords ?? [choice.name]}
            className={single ? "gap-2" : undefined}
            data-checked={single ? selected === choice.id : undefined}
            onSelect={() => props.onSelect(choice)}
          >
            {multiple ? <Checkbox checked={checked} tabIndex={-1} aria-hidden className="pointer-events-none" /> : null}
            {choice.icon}
            {choice.content ?? choice.name}
            {checked ? <span className="sr-only">, selected</span> : null}
            {choice.detail}
          </CommandItem>
        )
      })}
      {props.children}
    </CommandGroup>
  )
}

export function Options(props: {
  label: string
  search: string
  empty: string
  heading?: string
  note?: string | undefined
  choices: ReadonlyArray<Choice>
  remote?: { value: string; onValueChange: (value: string) => void }
  value: string | Pick<ReadonlySet<string>, "has">
  onChange: (id: string) => void
  children?: ReactNode
}) {
  return (
    <Command
      label={props.label}
      shouldFilter={!props.remote}
      {...(typeof props.value === "string" && { defaultValue: props.value })}
      filter={(_value, search, keywords) => (Search.matches(search, ...(keywords ?? [])) ? 1 : 0)}
      className={command}
    >
      <CommandInput placeholder={props.search} {...props.remote} />
      {props.note ? <p className="border-b px-3 py-1.5 text-xs text-muted-foreground">{props.note}</p> : null}
      <CommandList className="max-h-72 p-1">
        <CommandEmpty>{props.empty}</CommandEmpty>
        <Group {...props} onSelect={(choice) => props.onChange(choice.id)} />
      </CommandList>
    </Command>
  )
}
