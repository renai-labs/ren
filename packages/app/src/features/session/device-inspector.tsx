import type { ReactNode } from "react"
import type { Protocol } from "@ren/annotations/protocol"
import { Target } from "@ren/annotations/target"
import { DeviceElements } from "@ren/chat"
import type { PreviewDevice } from "@ren/schema/preview-device"
import { Button } from "@ren/ui/button"
import { Spinner } from "@ren/ui/spinner"
import { cn } from "cn"

const percent = (part: number) => `${part * 100}%`

function Placed(props: { frame: PreviewDevice.Element["frame"]; children: ReactNode }) {
  const { x, y, width, height } = props.frame
  return (
    <div
      className="absolute"
      // oxlint-disable-next-line react/forbid-dom-props -- the device says where each element is on its screen
      style={{ left: percent(x), top: percent(y), width: percent(width), height: percent(height) }}
    >
      {props.children}
    </div>
  )
}

export function DeviceInspector(props: {
  tree: PreviewDevice.Tree | null | undefined
  pins: ReadonlyArray<Protocol.Pin>
  selected: PreviewDevice.Element | undefined
  onSelect: (element: PreviewDevice.Element) => void
  onNothing: (at: DOMRect) => void
  onPin: (id: string) => void
  onEscape: () => void
}) {
  const tree = props.tree
  if (!tree)
    return tree === null ? null : (
      <output className="absolute inset-0 flex items-center justify-center bg-black/40">
        <span className="flex items-center gap-2 rounded-md bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
          <Spinner className="size-3.5" />
          Reading the screen…
        </span>
      </output>
    )
  const pins = props.pins.flatMap((pin) => {
    const found = DeviceElements.matching(tree, pin.target)
    const [element] = found
    return element && found.length === 1 ? [{ pin, element }] : []
  })
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Escape leaves Comment from any element inside
    <div
      className="absolute inset-0 cursor-crosshair touch-manipulation"
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === "Escape") props.onEscape()
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <Button
        variant="ghost"
        tabIndex={-1}
        aria-label="Rest of the screen"
        className="absolute inset-0 size-auto cursor-crosshair rounded-none p-0 hover:bg-transparent"
        onClick={(event) => props.onNothing(new DOMRect(event.clientX, event.clientY, 0, 0))}
      />
      {DeviceElements.selectable(tree).map((element) => (
        <Placed
          key={`${element.role}:${element.stableId ?? ""}:${element.label}:${Object.values(element.frame).join(":")}`}
          frame={element.frame}
        >
          <Button
            variant="ghost"
            aria-label={Target.describe(element)}
            title={Target.describe(element)}
            className={cn(
              "size-full cursor-crosshair rounded-md p-0 outline-2 outline-transparent hover:bg-transparent hover:outline-chart-1",
              props.selected === element && "outline-chart-1",
            )}
            onClick={() => props.onSelect(element)}
          />
        </Placed>
      ))}
      {pins.map(({ pin, element }) => (
        <Placed
          key={pin.id}
          frame={{ x: element.frame.x + element.frame.width, y: element.frame.y, width: 0, height: 0 }}
        >
          <Button
            aria-label={`Comment ${pin.number}, ${Target.describe(pin.target)}`}
            className={cn(
              "absolute size-5 -translate-1/2 rounded-full bg-chart-1 p-0 text-2xs text-background tabular-nums hover:bg-chart-1",
              pin.isActive && "ring-2 ring-foreground",
            )}
            onClick={() => props.onPin(pin.id)}
          >
            {pin.number}
          </Button>
        </Placed>
      ))}
    </div>
  )
}
