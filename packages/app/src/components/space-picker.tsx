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
        <Command label="Space" defaultValue={props.value} className={Picker.command}>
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
              <>
                <CommandSeparator alwaysRender />
                <CommandGroup forceMount>
                  <CommandItem
                    forceMount
                    value="new"
                    className="gap-2"
                    data-checked={props.newSpace.checked && !query.trim()}
                    onSelect={() => {
                      if (newName) props.newSpace?.onSelect(newName)
                      setOpen(false)
                      setQuery("")
                    }}
                  >
                    <IconPlus />
                    <span className="min-w-0 truncate">New space “{newName}”</span>
                  </CommandItem>
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
