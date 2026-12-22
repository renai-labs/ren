import { useState, type ReactNode } from "react"
import type { SpaceInfo } from "@ren/client"
import { IconChevronDown, IconCube, IconLock } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { cn } from "cn"
import { PaletteDialog, PaletteList } from "./palette.js"
import { Picker } from "./picker.js"
import { usePalette } from "../lib/use-palette.js"

type DestinationItem = Picker.Choice & { pick: () => void; group: string }

export function Destination(props: {
  title: string
  noun: string
  label: string
  selected?: string | undefined
  disabled?: boolean | undefined
  items: DestinationItem[]
  action?: DestinationItem | undefined
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const { input, shown } = Picker.useFilter(props.items, (item) => [item.name, ...(item.keywords ?? [])])
  const rows = props.action ? [...shown, props.action] : shown
  const palette = usePalette(`Search ${props.noun}`, rows, {
    ...input,
    selected: props.selected,
    key: (item) => item.id,
    pick: (item) => {
      setOpen(false)
      item.pick()
    },
  })
  const result = (item: DestinationItem) => ({
    ...palette.row(item),
    icon: item.icon,
    children: item.content ?? (
      <>
        <span className="min-w-0 truncate">{item.name}</span>
        {item.detail ? <span className="shrink-0 text-muted-foreground">{item.detail}</span> : null}
      </>
    ),
  })
  const groups = Map.groupBy(rows, (item) => item.group)
  const empty = !shown.length && `No ${props.noun} match “${input.value.trim()}”`
  const trigger = { disabled: props.disabled, "aria-label": props.label, onClick: () => setOpen(true) }
  const dialog = { open, onOpenChange: setOpen, onClosed: palette.reset, search: palette.input }
  return (
    <>
      <Button variant="ghost" className="px-1 font-normal text-muted-foreground" aria-haspopup="dialog" {...trigger}>
        {props.children}
        <IconChevronDown />
      </Button>
      <PaletteDialog {...dialog} title={props.title}>
        <PaletteList groups={[...groups].map(([name, items]) => [name, items.map(result)])} empty={empty} />
      </PaletteDialog>
    </>
  )
}

const icon = (space?: SpaceInfo) => (space?.kind === "private" ? <IconLock /> : <IconCube />)

export function WorkingIn(props: {
  spaces: ReadonlyArray<SpaceInfo>
  spaceId: string | undefined
  disabled?: boolean | undefined
  label?: string | null | undefined
  className?: string | undefined
  onChange: (spaceId: string) => void
}) {
  const chosen = props.spaces.find((space) => space.id === props.spaceId)
  const name = chosen?.name ?? "Choose a space"
  const { private: personal = [], shared = [] } = Object.groupBy(props.spaces, (space) => space.kind)
  const items = [...personal, ...shared].map((space) => ({
    id: space.id,
    name: space.name,
    icon: icon(space),
    group: space.kind === "private" ? "Personal" : "Shared",
    pick: () => props.onChange(space.id),
  }))
  return (
    <span className={cn("ml-2 flex items-center gap-0.5 self-start text-sm text-muted-foreground", props.className)}>
      {props.label === null ? null : (props.label ?? "Working in")}
      <Destination
        title="Choose space"
        noun="spaces"
        items={items}
        selected={props.spaceId}
        disabled={props.disabled}
        label={`Destination: ${name}`}
      >
        {icon(chosen)}
        <span className="text-foreground">{name}</span>
      </Destination>
    </span>
  )
}
