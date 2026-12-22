import { Search } from "@ren/schema/search"
import type { ComponentType } from "react"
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
  Dropdown,
  DropdownChoices,
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@ren/ui/dropdown-menu"
import { ColorDot } from "@ren/ui/color-dot"
import { MenuSearch } from "./menu-search.js"
import type { ChoiceOption } from "./option-select.js"
import { Picker } from "./picker.js"
import { plural } from "../lib/format.js"

export type FilterProperty = {
  key: string
  label: string
  any: string
  icon: ComponentType
  single?: boolean | undefined
  options: (ChoiceOption<string> & {
    color?: string | undefined
    count?: number | undefined
  })[]
}

export type Filters = Record<string, string[]>
type Selection = { properties: FilterProperty[]; value: Filters; onChange: (value: Filters) => void }

const selections = (props: Selection) =>
  props.properties.map((property) => ({
    property,
    selected: props.value[property.key] ?? [],
    onChange: (values: string[]) => props.onChange({ ...props.value, [property.key]: values }),
  }))

export const spaceOptions = (spaces: ReadonlyArray<{ id: string; name: string; kind?: string | undefined }>) =>
  spaces.map((space) => ({
    value: space.id,
    label: space.name,
    icon: space.kind === "private" ? IconLock : IconCube,
  }))

export const sameValues = (a: readonly string[] = [], b: readonly string[] = []) =>
  a.length === b.length && a.every((value) => b.includes(value))

export const sameFilters = (left: Filters, right: Filters) =>
  Object.keys({ ...left, ...right }).every((key) => sameValues(left[key], right[key]))

export const sidebarAction =
  "size-5 rounded-md text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [&_svg:not([class*='size-'])]:size-4"

const surface = "w-60 max-w-(--available-width) [--ui-menu:var(--ui-dialog-palette)]"

export function FilterMenu(
  props: Selection & {
    label: string
    defaults?: Filters | undefined
    onSaveDefaults?: (() => void) | undefined
    noun?: string | undefined
    trigger?: "toolbar" | "sidebar" | undefined
  },
) {
  const sidebar = props.trigger === "sidebar"
  const defaults = props.defaults ?? {}
  const active = !sameFilters(props.value, defaults)
  return (
    <Dropdown
      trigger={
        <Button
          variant="ghost"
          size={sidebar ? "icon-sm" : "icon"}
          className={sidebar ? cn("relative", sidebarAction) : "relative text-muted-foreground"}
          aria-label={active ? `${props.label}, filters on` : props.label}
        >
          <IconFilter2 />
          {active ? (
            <span
              className={cn(
                "absolute size-2 rounded-full bg-ring ring-2",
                sidebar ? "-top-0.5 -right-0.5 ring-sidebar" : "top-1 right-1 ring-background",
              )}
            />
          ) : null}
        </Button>
      }
      align={sidebar ? "start" : "end"}
      className={surface}
    >
      <DropdownMenuGroup>
        <DropdownMenuLabel className="mb-1">Filter by</DropdownMenuLabel>
        {selections(props).map((selection) => {
          const { property, selected } = selection
          return (
            <DropdownMenuSub key={property.key}>
              <DropdownMenuSubTrigger>
                <property.icon />
                <span className="flex-1 whitespace-nowrap">{property.label}</span>
                {selected.length || sidebar ? (
                  <span className="min-w-0 truncate text-xs text-muted-foreground">{summary(property, selected)}</span>
                ) : null}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent sideOffset={2} className={surface}>
                <PropertyOptions {...selection} noun={props.noun} />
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
    </Dropdown>
  )
}

function summary(property: FilterProperty, selected: ReadonlyArray<string>) {
  if (selected.length === 0) return property.any
  if (selected.length === 1)
    return property.options.find((option) => option.value === selected[0])?.label ?? "1 selected"
  return `${selected.length} selected`
}

export function PropertyOptions(
  props:
    | (ReturnType<typeof selections>[number] & { noun?: string | undefined })
    | { options: FilterProperty["options"]; onChoose: (value: string) => void },
) {
  const options = "options" in props ? props.options : props.property.options
  const { input, shown } = Picker.useFilter(options, (option) => [option.label])
  const search = options.length > 5 ? <MenuSearch {...input} placeholder="Filter…" /> : null
  const content = (option: FilterProperty["options"][number]) => (
    <>
      {option.color ? <ColorDot color={option.color} className="mx-1" /> : null}
      {!option.color && option.icon ? <option.icon /> : null}
      <span className="min-w-0 flex-1 break-words">{option.label}</span>
      {"noun" in props && !props.property.single && props.noun && option.count !== undefined ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{plural(option.count, props.noun)}</span>
      ) : null}
    </>
  )
  if ("property" in props && props.property.single) {
    const icon = options.some((option) => option.icon) ? IconCircleDashed : undefined
    const any = { value: "", label: props.property.any, icon }
    return (
      <>
        {search}
        <DropdownChoices
          value={props.selected[0] ?? ""}
          onChange={(value) => props.onChange(value ? [value] : [])}
          item={{ closeOnClick: false }}
          choices={[any, ...shown].map((option) => ({ value: option.value, label: content(option) }))}
        />
      </>
    )
  }
  return (
    <DropdownMenuGroup>
      {search}
      {shown.length === 0 ? (
        <div className="px-3 py-2 text-sm text-muted-foreground">{Search.empty(input.value, "No options")}</div>
      ) : null}
      {shown.map((option) => {
        const item = { "aria-label": option.label, children: content(option) }
        if ("onChoose" in props)
          return <DropdownMenuItem key={option.value} {...item} onClick={() => props.onChoose(option.value)} />
        return (
          <DropdownMenuCheckboxItem
            key={option.value}
            {...item}
            checked={props.selected.includes(option.value)}
            closeOnClick={false}
            onCheckedChange={(checked) =>
              props.onChange(
                checked ? [...props.selected, option.value] : props.selected.filter((value) => value !== option.value),
              )
            }
          />
        )
      })}
    </DropdownMenuGroup>
  )
}

export function FilterChips(props: Selection) {
  const on = selections(props).filter((item) => item.selected.length > 0)
  if (on.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1 in-data-[slot=filter-chips]:gap-(--ui-space-sm)">
      {on.map(({ property, selected, onChange }) => {
        const optionLabels = new Map(property.options.map((option) => [option.value, option.label]))
        const labels = selected.map((value) => optionLabels.get(value) ?? value).join(", ")
        return (
          <div
            key={property.key}
            className="flex h-6.5 max-w-full items-center divide-x rounded-md border text-xs in-data-[slot=filter-chips]:overflow-hidden"
          >
            <span className="flex h-full shrink-0 items-center gap-1.5 px-2 whitespace-nowrap text-muted-foreground [&_svg]:size-3.5">
              <property.icon />
              {property.label}
            </span>
            <span className="flex h-full shrink-0 items-center px-2 whitespace-nowrap text-muted-foreground">
              {selected.length > 1 ? "is any of" : "is"}
            </span>
            <span className="flex h-full max-w-60 min-w-0 items-center px-2" title={labels}>
              <span className="truncate">{labels}</span>
            </span>
            <Button
              variant="ghost"
              aria-label={`Remove ${property.label} filter`}
              onClick={() => onChange([])}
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
