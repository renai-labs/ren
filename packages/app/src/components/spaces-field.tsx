import { IconBuilding, IconCube, IconLock } from "@tabler/icons-react"
import { useState } from "react"
import { Field, FieldLabel } from "@ren/ui/field"
import { Picker } from "./picker.js"
import { Switch } from "@ren/ui/switch"
import { cn } from "cn"
import { useScrollEdges } from "../lib/use-scroll-edges.js"

type Space = { id: string; name: string }

export function useInviteSpaces(spaces: readonly Space[], general: Space | undefined) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  const locked = new Set(general ? [general.id] : [])
  return {
    field: <SpacesField spaces={spaces} picked={picked} onPick={setPicked} locked={locked} />,
    spaceIds: [...picked].filter((id) => !locked.has(id)),
    reset: () => setPicked(new Set()),
  }
}

export function SpacesField(props: {
  spaces: ReadonlyArray<Space>
  picked: ReadonlySet<string>
  onPick: (picked: ReadonlySet<string>) => void
  disabled?: boolean
  locked?: ReadonlySet<string> | undefined
  every?: { checked: boolean; onChange: (checked: boolean) => void } | undefined
}) {
  const row =
    "flex h-11 shrink-0 items-center justify-between gap-3 px-3 in-data-[slot=dialog-content]:h-(--ui-space-6xl) in-data-[slot=sheet-content]:h-(--ui-space-6xl)"
  const [listRef, edges] = useScrollEdges({ axis: "y" })
  const every = props.every
  const { input, shown } = Picker.useFilter(props.spaces, (space) => [space.name])
  return (
    <Field className="text-left">
      <FieldLabel>Spaces</FieldLabel>
      <div className="flex flex-col divide-y overflow-hidden rounded-lg border bg-card">
        <Picker.SearchField
          {...input}
          label="Search spaces"
          placeholder="Design"
          groupClassName="h-11 rounded-none border-0 bg-transparent shadow-none has-[[data-slot=input-group-control]:focus-visible]:ring-0 in-data-[slot=dialog-content]:h-(--ui-space-6xl) in-data-[slot=sheet-content]:h-(--ui-space-6xl) dark:bg-transparent"
        />
        {every ? (
          <div className={row}>
            <FieldLabel htmlFor="spaces-every" className="flex-1 font-normal">
              <IconBuilding className="size-4 shrink-0 text-muted-foreground" />
              Every space
            </FieldLabel>
            <Switch id="spaces-every" checked={every.checked} onCheckedChange={every.onChange} />
          </div>
        ) : null}
        <div
          ref={listRef}
          className={cn(
            "flex max-h-38.5 scrollbar-thin flex-col divide-y overflow-y-auto overscroll-contain",
            edges.start && edges.end && "mask-y-from-65%",
            edges.start && !edges.end && "mask-t-from-65%",
            !edges.start && edges.end && "mask-b-from-65%",
          )}
        >
          {shown.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">No spaces match “{input.value}”</p>
          ) : null}
          {shown.map((space) => {
            const locked = props.locked?.has(space.id) ?? false
            return (
              <div key={space.id} className={row}>
                <FieldLabel htmlFor={`spaces-${space.id}`} className="min-w-0 flex-1 font-normal">
                  <IconCube className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{space.name}</span>
                  {locked ? <IconLock className="size-3.5 shrink-0 text-muted-foreground" /> : null}
                </FieldLabel>
                <Switch
                  id={`spaces-${space.id}`}
                  disabled={props.disabled || locked || every?.checked}
                  checked={locked || Boolean(every?.checked) || props.picked.has(space.id)}
                  onCheckedChange={(checked) => props.onPick(Picker.toggleKey(props.picked, space.id, { checked }))}
                />
              </div>
            )
          })}
        </div>
      </div>
    </Field>
  )
}
