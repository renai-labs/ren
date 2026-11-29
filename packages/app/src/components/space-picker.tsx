import { Search } from "@ren/schema/search"
import { useState, type ReactElement, type ReactNode } from "react"
import { IconCube, IconPlus } from "@tabler/icons-react"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@ren/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@ren/ui/popover"
import { cn } from "cn"
import { useSpaces } from "../lib/use-spaces.js"
import { Picker } from "./picker.js"

function NewSpaceGroup(props: {
  name: string | undefined
  checked: boolean
  onSelect: (name: string | undefined) => void
}) {
  return (
    <>
      <CommandSeparator alwaysRender />
      <CommandGroup forceMount>
        <CommandItem
          forceMount
          value="new"
          className="gap-2"
          data-checked={props.checked}
          onSelect={() => props.onSelect(props.name)}
        >
          <IconPlus />
          <span className="min-w-0 truncate">New space “{props.name}”</span>
        </CommandItem>
      </CommandGroup>
    </>
  )
}

export function SpacePicker(props: {
  value: string
  heading: string
  note?: string
  trigger: ReactElement
  children: ReactNode
  newSpace?: { checked: boolean; name: string; onSelect: (name: string) => void } | undefined
  onChange: (spaceId: string) => void
}) {
  const spaces = useSpaces()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const newName = query.trim() || props.newSpace?.name
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery("")
      }}
    >
      <PopoverTrigger render={props.trigger}>{props.children}</PopoverTrigger>
      <PopoverContent align="start" className={cn("gap-0 p-0", props.newSpace ? "w-72" : "w-60")}>
        <Command label="Space" defaultValue={props.value} filter={(_value, search, keywords) => (Search.matches(search, ...(keywords ?? [])) ? 1 : 0)} className={Picker.command}>
          <CommandInput
            placeholder={props.newSpace ? "Search, or name a new space…" : "Search space…"}
            value={query}
            onValueChange={setQuery}
          />
          {props.note ? <p className="border-b px-3 py-1.5 text-xs text-muted-foreground">{props.note}</p> : null}
          <CommandList className="max-h-72 p-1">
            {props.newSpace ? null : <CommandEmpty>No spaces match.</CommandEmpty>}
            <CommandGroup heading={props.heading}>
              {spaces.joined.map((space) => (
                <CommandItem
                  key={space.id}
                  value={space.id}
                  keywords={[space.name]}
                  className="gap-2"
                  data-checked={props.value === space.id}
                  onSelect={() => {
                    props.onChange(space.id)
                    setOpen(false)
                  }}
                >
                  <IconCube />
                  {space.name}
                </CommandItem>
              ))}
            </CommandGroup>
            {props.newSpace ? (
              <NewSpaceGroup
                name={newName}
                checked={props.newSpace.checked && !query.trim()}
                onSelect={(name) => {
                  if (name) props.newSpace?.onSelect(name)
                  setOpen(false)
                  setQuery("")
                }}
              />
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
