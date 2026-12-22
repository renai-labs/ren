import { IconSearch } from "@tabler/icons-react"
import { Input } from "@ren/ui/input"
import { DropdownMenuSeparator } from "@ren/ui/dropdown-menu"

export function MenuSearch(props: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  separator?: boolean | undefined
}) {
  return (
    <div data-slot="menu-search" className="sticky -top-1 z-10 -mx-1 -mt-1 bg-popover px-1 pt-1">
      <div className="relative">
        <IconSearch className="absolute top-1/2 left-2 size-(--ui-icon-sm) -translate-y-1/2 ui-ink-muted" />
        <Input
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key.length === 1) event.stopPropagation()
          }}
          placeholder={props.placeholder}
          aria-label={props.placeholder}
          className="h-10 border-0 bg-transparent pl-8 focus-visible:ring-0"
        />
      </div>
      {props.separator === false ? null : <DropdownMenuSeparator className="mt-0" />}
    </div>
  )
}
