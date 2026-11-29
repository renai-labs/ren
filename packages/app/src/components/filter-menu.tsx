import { Search } from "@ren/schema/search"
import { useState, type ComponentType } from "react"
import {
  IconCircleDashed,
  IconCube,
  IconDeviceFloppyFilled,
  IconFilter2,
  IconLock,
  IconRestore,
  IconX,
} from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { cn } from "cn"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@ren/ui/dropdown-menu"
import { ColorDot } from "@ren/ui/color-dot"
import { MenuSearch } from "./menu-search.js"

export type FilterProperty = {
  key: string
  label: string
  any: string
  icon: ComponentType
  single?: boolean | undefined
  options: {
    value: string
    label: string
    icon?: ComponentType<{ className?: string | undefined }> | undefined
    color?: string | undefined
    count?: number | undefined
  }[]
}

export type Filters = Record<string, string[]>

export const spaceOptions = (spaces: ReadonlyArray<{ id: string; name: string; kind?: string | undefined }>) =>
  spaces.map((space) => ({
    value: space.id,
    label: space.name,
    icon: space.kind === "private" ? IconLock : IconCube,
  }))

export const sameFilters = (left: Filters, right: Filters) =>
  [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) => {
    const a = left[key] ?? []
    const b = right[key] ?? []
    return a.length === b.length && a.every((value) => b.includes(value))
  })

export const sidebarAction =
  "size-5 rounded-md text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [&_svg:not([class*='size-'])]:size-4"

const row = "h-9 gap-3 px-3 data-highlighted:[&_svg]:text-foreground! data-popup-open:[&_svg]:text-foreground!"
const marked = "min-h-9 gap-2 py-1.5 pr-3 pl-8 *:data-[slot$=indicator]:right-auto *:data-[slot$=indicator]:left-2"

export function FilterMenu(props: {
  label: string
  properties: FilterProperty[]
  value: Filters
  onChange: (value: Filters) => void
  defaults?: Filters | undefined
  onSaveDefaults?: (() => void) | undefined
  noun?: string | undefined
  trigger?: "toolbar" | "sidebar" | undefined
}) {
  const sidebar = props.trigger === "sidebar"
  const defaults = props.defaults ?? {}
  const active = !sameFilters(props.value, defaults)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size={sidebar ? "icon-sm" : "icon"}
            className={sidebar ? cn("relative", sidebarAction) : "relative text-muted-foreground"}
            aria-label={active ? `${props.label}, filters on` : props.label}
          />
        }
      >
        <IconFilter2 />
        {active ? (
          <span
            className={
              sidebar
                ? "absolute -top-0.5 -right-0.5 size-2 rounded-full bg-ring ring-2 ring-sidebar"
                : "absolute top-1 right-1 size-2 rounded-full bg-ring ring-2 ring-background"
            }
          />
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={sidebar ? "start" : "end"} className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="mb-1">Properties</DropdownMenuLabel>
          {props.properties.map((property) => {
            const selected = props.value[property.key] ?? []
            const set = (values: string[]) => props.onChange({ ...props.value, [property.key]: values })
            return (
              <DropdownMenuSub key={property.key}>
                <DropdownMenuSubTrigger className={row}>
                  <property.icon />
                  <span className="flex-1 whitespace-nowrap">{property.label}</span>
                  <span className="min-w-0 truncate text-muted-foreground">{summary(property, selected)}</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent
                  sideOffset={2}
                  className={cn("max-h-[min(--spacing(96),var(--available-height))]", props.noun ? "w-60" : "w-56")}
                >
                  {property.single ? (
                    <RadioOptions property={property} selected={selected} onChange={set} />
                  ) : (
                    <CheckboxOptions property={property} selected={selected} onChange={set} noun={props.noun} />
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )
          })}
        </DropdownMenuGroup>
        <DropdownMenuSeparator className="mx-0 my-1" />
        <DropdownMenuGroup className="flex gap-1">
          <DropdownMenuItem
            className="h-8 flex-1 justify-center text-muted-foreground"
            disabled={!active}
            onClick={() => props.onChange(defaults)}
          >
            <IconRestore />
            Reset
          </DropdownMenuItem>
          {props.onSaveDefaults ? (
            <DropdownMenuItem className="h-8 flex-1 justify-center" disabled={!active} onClick={props.onSaveDefaults}>
              <IconDeviceFloppyFilled />
              Save
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function RadioOptions(props: { property: FilterProperty; selected: string[]; onChange: (values: string[]) => void }) {
  const property = props.property
  return (
    <DropdownMenuRadioGroup
      value={props.selected[0] ?? ""}
      onValueChange={(value: string) => props.onChange(value ? [value] : [])}
    >
      {[
        {
          value: "",
          label: property.any,
          icon: property.options.some((option) => option.icon) ? IconCircleDashed : undefined,
        },
        ...property.options,
      ].map((option) => (
        <DropdownMenuRadioItem key={option.value} value={option.value} className={marked}>
          <OptionMark option={option} />
          <span className="min-w-0 flex-1 break-words">{option.label}</span>
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
}

function OptionMark(props: { option: FilterProperty["options"][number] }) {
  if (props.option.color) return <ColorDot color={props.option.color} className="mx-1" />
  return props.option.icon ? <props.option.icon /> : null
}

function summary(property: FilterProperty, selected: ReadonlyArray<string>) {
  if (selected.length === 0) return property.any
  if (selected.length === 1)
    return property.options.find((option) => option.value === selected[0])?.label ?? "1 selected"
  return `${selected.length} selected`
}

function CheckboxOptions(props: {
  property: FilterProperty
  selected: string[]
  onChange: (values: string[]) => void
  noun?: string | undefined
}) {
  const [query, setQuery] = useState("")
  const options = props.property.options.filter((option) => Search.matches(query, option.label))
  return (
    <>
      {props.property.options.length > 5 ? (
        <MenuSearch value={query} onChange={setQuery} placeholder="Filter…" />
      ) : null}
      {options.length === 0 ? (
        <div className="px-3 py-2 text-sm text-muted-foreground">{Search.empty(query, "Nothing to filter by yet")}</div>
      ) : null}
      {options.map((option) => (
        <DropdownMenuCheckboxItem
          key={option.value}
          checked={props.selected.includes(option.value)}
          className={marked}
          closeOnClick={false}
          onCheckedChange={(checked) =>
            props.onChange(
              checked ? [...props.selected, option.value] : props.selected.filter((value) => value !== option.value),
            )
          }
        >
          <OptionMark option={option} />
          <span className="min-w-0 flex-1 break-words">{option.label}</span>
          {props.noun && option.count !== undefined ? (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {option.count} {option.count === 1 ? props.noun : `${props.noun}s`}
            </span>
          ) : null}
        </DropdownMenuCheckboxItem>
      ))}
    </>
  )
}

export function FilterChips(props: {
  properties: FilterProperty[]
  value: Filters
  onChange: (value: Filters) => void
}) {
  const on = props.properties.filter((property) => (props.value[property.key] ?? []).length > 0)
  if (on.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1">
      {on.map((property) => {
        const selected = props.value[property.key] ?? []
        const optionLabels = new Map(property.options.map((option) => [option.value, option.label]))
        const labels = selected.map((value) => optionLabels.get(value) ?? value)
        return (
          <div key={property.key} className="flex h-6.5 max-w-full items-center divide-x rounded-md border text-xs">
            <span className="flex h-full shrink-0 items-center gap-1.5 px-2 whitespace-nowrap text-muted-foreground [&_svg]:size-3.5">
              <property.icon />
              {property.label}
            </span>
            <span className="flex h-full shrink-0 items-center px-2 whitespace-nowrap text-muted-foreground">
              {selected.length > 1 ? "is any of" : "is"}
            </span>
            <span className="flex h-full max-w-60 min-w-0 items-center px-2" title={labels.join(", ")}>
              <span className="truncate">{labels.join(", ")}</span>
            </span>
            <Button
              variant="ghost"
              aria-label={`Remove ${property.label} filter`}
              onClick={() => props.onChange({ ...props.value, [property.key]: [] })}
              className="h-full rounded-none rounded-r-md border-0 px-1.5 text-muted-foreground [&_svg:not([class*='size-'])]:size-3.5"
            >
              <IconX />
            </Button>
          </div>
        )
      })}
      <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => props.onChange({})}>
        Clear
      </Button>
    </div>
  )
}
