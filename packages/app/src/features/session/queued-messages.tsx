import type { Composer } from "@ren/chat"
import { IconArrowUp, IconX } from "@tabler/icons-react"
import { Button, IconButton } from "@ren/ui/button"
import { cn } from "cn"
import { plural } from "../../lib/format.js"
import { messageAction } from "./message-actions.js"

export function QueuedMessages(props: {
  items: ReadonlyArray<Composer.Queued>
  onRemove: (id: Composer.Queued["id"]) => void
  onSendNow: (id: Composer.Queued["id"]) => void
}) {
  const count = props.items.length
  if (count === 0) return null
  return (
    <div className="relative -mb-(--ui-icon-sm) rounded-t-(--ui-r-card) border border-(--ui-line-2) bg-(--ui-panel) px-(--ui-space-xs) pt-(--ui-space-xs) pb-(--ui-icon-lg)">
      {count > 3 ? (
        <div className="px-2 pt-0.5 pb-1 ui-caption leading-3.5 ui-weight-medium ui-tracking-normal tabular-nums">
          {count} queued
        </div>
      ) : null}
      <ul
        aria-label="Queued messages"
        className={cn(
          "flex flex-col gap-px",
          count > 4 && "max-h-37 overflow-y-auto overscroll-contain mask-t-from-95% mask-b-from-92%",
        )}
      >
        {props.items.map((item) => (
          <li
            key={item.id}
            className="group/queued flex h-(--ui-property-height) shrink-0 items-center gap-2 rounded-(--ui-r) ps-(--ui-space-lg) pe-(--ui-space-xs) text-sm ui-weight-normal ui-ink-secondary hover:bg-(--ui-hover)"
          >
            <span dir="auto" className="min-w-0 flex-1 truncate">
              {item.text}
            </span>
            {item.attachments > 0 ? (
              <span className="shrink-0 ui-caption ui-leading-compact">{plural(item.attachments, "file")}</span>
            ) : null}
            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 ease-out group-hover/queued:opacity-100 focus-within:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-100">
              <Button {...messageAction} onClick={() => props.onSendNow(item.id)}>
                <IconArrowUp />
                Send now
              </Button>
              <IconButton
                icon={IconX}
                className="text-muted-foreground"
                aria-label="Remove"
                onClick={() => props.onRemove(item.id)}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
