import { Picker } from "./picker.js"
import { IconChevronDown, IconWorld } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Dropdown, DropdownChoices } from "@ren/ui/dropdown-menu"
import { cn } from "cn"
import { localTimeZone, timeZones } from "../lib/schedules.js"
import { MenuSearch } from "./menu-search.js"

const readable = (zone: string) => zone.replaceAll("_", " ")

export function TimeZonePicker(props: {
  value: string
  onChange: (value: string) => void
  automatic?: boolean | undefined
  defaultZone?: string
  disabled?: boolean
  className?: string | undefined
}) {
  const { input, shown, onOpenChange } = Picker.useFilter(timeZones(), (zone) => [zone])
  const automatic = props.defaultZone
    ? `Default · ${readable(props.defaultZone)}`
    : props.automatic && `Automatic · ${readable(localTimeZone())}`
  const label = automatic && !props.value ? automatic : readable(props.value)
  const zones = shown.map((value) => ({ value, label: readable(value) }))
  const choices =
    automatic && !input.value.trim() ? [{ value: "", label: automatic, separator: true }, ...zones] : zones
  return (
    <Dropdown
      root={{ onOpenChange }}
      trigger={
        <Button
          disabled={props.disabled}
          variant="outline"
          className={cn("max-w-full justify-between font-normal", props.className)}
          aria-label={`Timezone: ${label}`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <IconWorld className="text-muted-foreground" />
            <span className="truncate">{label}</span>
          </span>
          <IconChevronDown data-icon="inline-end" className="text-muted-foreground" />
        </Button>
      }
      className="max-h-80 w-72"
    >
      <MenuSearch {...input} placeholder="Search timezones…" />
      {shown.length === 0 ? (
        <p className="px-2 py-6 text-center text-sm text-muted-foreground">No timezones match “{input.value.trim()}”</p>
      ) : null}
      <DropdownChoices value={props.value} onChange={props.onChange} choices={choices} />
    </Dropdown>
  )
}
