import type { ComponentProps } from "react"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@ren/ui/select"

export function OptionSelect<Value extends string>(props: {
  label: string
  options: ReadonlyArray<{ readonly value: Value; readonly label: string }>
  value: Value
  onChange: (value: Value) => void
  className?: string | undefined
  size?: ComponentProps<typeof SelectTrigger>["size"]
  disabled?: boolean | undefined
}) {
  return (
    <Select
      items={props.options}
      value={props.value}
      onValueChange={(value) => {
        const option = props.options.find((each) => each.value === value)
        if (option) props.onChange(option.value)
      }}
      disabled={props.disabled ?? false}
    >
      <SelectTrigger aria-label={props.label} size={props.size ?? "default"} className={props.className ?? "w-full"}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {props.options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
