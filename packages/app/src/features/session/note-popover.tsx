import { useState } from "react"
import type { Protocol } from "@ren/annotations/protocol"
import { Target } from "@ren/annotations/target"
import { IconMessage, IconX } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Popover, PopoverContent } from "@ren/ui/popover"
import { Textarea } from "@ren/ui/textarea"

export function NotePopover(props: {
  selection: Pick<Protocol.Selection, "target" | "canSelectParent">
  anchor: () => DOMRect
  container: Element | null
  onParent: () => void
  onSave: (words: string) => void
  onClose: () => void
}) {
  const [words, setWords] = useState("")
  const save = () => {
    if (words.trim()) props.onSave(words.trim())
  }
  return (
    <Popover open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <PopoverContent
        anchor={{
          getBoundingClientRect: props.anchor,
          ...(props.container && { contextElement: props.container }),
        }}
        side="bottom"
        sideOffset={12}
        aria-label="Comment on the element"
        className="w-80 max-w-(--available-width) gap-3 rounded-xl"
      >
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <IconMessage aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{Target.describe(props.selection.target)}</span>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={props.onClose}>
            <IconX />
          </Button>
        </div>
        <Textarea
          value={words}
          aria-label="Note"
          placeholder="e.g. Move this next to the quantity"
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the box opens because the person chose an element to comment on
          autoFocus
          className="max-h-40 min-h-16 text-sm"
          onChange={(event) => setWords(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation()
              props.onClose()
            }
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault()
              save()
            }
          }}
        />
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="mr-auto"
            disabled={!props.selection.canSelectParent}
            onClick={props.onParent}
          >
            Select parent
          </Button>
          <Button variant="ghost" size="sm" onClick={props.onClose}>
            Cancel
          </Button>
          <Button size="sm" disabled={!words.trim()} onClick={save}>
            Save
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
