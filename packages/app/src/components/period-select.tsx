import { OptionSelect, type ChoiceOption } from "./option-select.js"

export function PeriodSelect<Value extends string>(props: {
  value: Value
  options: ReadonlyArray<ChoiceOption<Value>>
  onChange: (value: Value) => void
  label?: string | undefined
}) {
  const { options, value, onChange, label = "Period" } = props
  return <OptionSelect items={options} value={value} onValueChange={onChange} aria-label={label} className="w-36" />
}
