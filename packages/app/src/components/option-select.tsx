import type { ComponentProps, ComponentType, ReactNode } from "react"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@ren/ui/select"
import { Field, FieldDescription, FieldLabel } from "@ren/ui/field"

export type SelectControl = Pick<
  ComponentProps<typeof SelectTrigger>,
  "id" | "aria-label" | "aria-invalid" | "aria-describedby" | "size" | "className" | "disabled"
>

export type ChoiceOption<V> = {
  readonly value: V
  readonly label: string
  readonly icon?: ComponentType<{ className?: string }> | undefined
  readonly unavailable?: string | undefined
}

type Options<Value> = {
  items: ReadonlyArray<ChoiceOption<Value>>
  value: Value | null
  placeholder?: string | undefined
  children?: ReactNode
}

export function SelectField<Value extends string>(
  props: Options<Value> & { label: string; onChange: (value: Value) => void; invalid?: boolean | undefined },
) {
  const { label, invalid, onChange, children, ...select } = props
  return (
    <Field data-invalid={invalid}>
      <FieldLabel>{label}</FieldLabel>
      <OptionSelect {...select} onValueChange={onChange} aria-label={label} aria-invalid={invalid} className="w-full" />
      {typeof children === "string" ? <FieldDescription>{children}</FieldDescription> : children}
    </Field>
  )
}

export function OptionSelect<Value extends string | number>(
  props: SelectControl &
    Options<Value> & {
      onValueChange?: ((value: Value) => void) | undefined
      align?: "center" | "end"
      contentClassName?: string
    },
) {
  const { items, value, onValueChange, disabled, placeholder, align, contentClassName, children, ...trigger } = props
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange?.(next)
      }}
      disabled={disabled}
    >
      <SelectTrigger {...trigger}>
        <SelectValue placeholder={placeholder}>{children}</SelectValue>
      </SelectTrigger>
      <SelectContent align={align ?? "center"} className={contentClassName}>
        <SelectGroup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value} disabled={item.unavailable !== undefined}>
              {item.icon ? <item.icon className="text-foreground" /> : null}
              {item.label}
              {item.unavailable ? <span className="text-xs text-muted-foreground">{item.unavailable}</span> : null}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
