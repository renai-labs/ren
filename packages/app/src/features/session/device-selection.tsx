import { Target } from "@ren/annotations/target"
import { DeviceElements } from "@ren/chat"
import type { PreviewDevice } from "@ren/schema/preview-device"
import type { PreviewNote } from "@ren/schema/preview-note"
import { IconMessage, IconX } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Popover, PopoverContent } from "@ren/ui/popover"
import { NotePopover } from "./note-popover.js"

export type DeviceSelection =
  | { readonly tree: PreviewDevice.Tree; readonly element: PreviewDevice.Element; readonly at?: undefined }
  | { readonly tree: PreviewDevice.Tree; readonly element?: undefined; readonly at: DOMRect }

function NothingPopover(props: {
  around: PreviewDevice.Element | undefined
  anchor: () => DOMRect
  container: Element | null
  onSelect: (element: PreviewDevice.Element) => void
  onMessage: () => void
  onClose: () => void
}) {
  const around = props.around
  return (
    <Popover open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <PopoverContent
        anchor={{
          getBoundingClientRect: props.anchor,
          ...(props.container && { contextElement: props.container }),
        }}
        side="bottom"
        sideOffset={12}
        aria-label="Nothing to select here"
        className="w-72 max-w-(--available-width) gap-3 rounded-xl"
      >
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <IconMessage aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">Nothing to select here</span>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={props.onClose}>
            <IconX />
          </Button>
        </div>
        <p className="text-sm">
          The app gives this part of the screen no name.{" "}
          {around ? "Comment on the element around it, or write a plain message." : "Write a plain message instead."}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {around ? (
            <Button size="sm" className="min-w-0" onClick={() => props.onSelect(around)}>
              <span className="truncate">Select {Target.describe(around)}</span>
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={props.onMessage}>
            Write a message
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function SelectionPopover(props: {
  app: string
  selection: DeviceSelection
  screen: { readonly boxOf: () => DOMRect; readonly container: Element | null }
  onSelect: (element: PreviewDevice.Element) => void
  onSave: (target: PreviewNote.Target, words: string) => void
  onMessage: () => void
  onClose: () => void
}) {
  const { screen, selection } = props
  const { tree, element } = selection
  const around = element && DeviceElements.around(tree, element)
  const anchor = () => {
    if (!element) return selection.at
    const box = screen.boxOf()
    return new DOMRect(
      box.x + element.frame.x * box.width,
      box.y + element.frame.y * box.height,
      element.frame.width * box.width,
      element.frame.height * box.height,
    )
  }
  if (!element || !DeviceElements.isNamed(element))
    return (
      <NothingPopover
        around={around}
        anchor={anchor}
        container={screen.container}
        onSelect={props.onSelect}
        onMessage={props.onMessage}
        onClose={props.onClose}
      />
    )
  const target = DeviceElements.targetOf(tree, element, props.app)
  return (
    <NotePopover
      key={JSON.stringify(element)}
      selection={{ target, canSelectParent: around !== undefined }}
      anchor={anchor}
      container={screen.container}
      onParent={() => around && props.onSelect(around)}
      onSave={(words) => props.onSave(target, words)}
      onClose={props.onClose}
    />
  )
}
