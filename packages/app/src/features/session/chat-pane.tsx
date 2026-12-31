import { IconMessage } from "@tabler/icons-react"
import { Composer } from "@ren/chat"
import { Badge } from "@ren/ui/badge"
import { Button } from "@ren/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@ren/ui/toggle-group"
import { cn } from "cn"
import { Drafts } from "../../lib/drafts.js"

interface Pending {
  readonly store: Drafts.Store
  readonly waiting: boolean
}

function PendingMark(props: Pending) {
  const quotes = Drafts.useValue(props.store, (draft) => Composer.quotes(draft).length)
  return (
    <>
      {quotes > 0 ? (
        <Badge className="h-4 min-w-4 bg-chart-1 px-1 text-2xs text-primary-foreground tabular-nums">
          {quotes}
          <span className="sr-only">{quotes === 1 ? " quote in your draft" : " quotes in your draft"}</span>
        </Badge>
      ) : null}
      {props.waiting ? (
        <span className="size-1.5 shrink-0 rounded-full bg-chart-3">
          <span className="sr-only">Ren is waiting for you</span>
        </span>
      ) : null}
    </>
  )
}

export function ChatButton(props: Pending & { shown: boolean; onToggle: () => void }) {
  return (
    <Button variant="secondary" size="sm" aria-pressed={props.shown} className="gap-1.5" onClick={props.onToggle}>
      <IconMessage />
      Chat
      {props.shown ? null : <PendingMark store={props.store} waiting={props.waiting} />}
    </Button>
  )
}

const paneClass =
  "h-9 min-w-0 flex-1 gap-1.5 rounded-md text-muted-foreground aria-pressed:bg-secondary aria-pressed:text-foreground"

export function PaneSwitch(props: Pending & { chatShown: boolean; onChange: (isChatShown: boolean) => void }) {
  return (
    <ToggleGroup
      aria-label="View"
      spacing={0}
      value={[props.chatShown ? "chat" : "workspace"]}
      onValueChange={(value: ReadonlyArray<string>) => {
        const next = value.at(0)
        if (next) props.onChange(next === "chat")
      }}
      className="min-w-0 flex-1 rounded-lg bg-muted p-0.5"
    >
      <ToggleGroupItem value="chat" className={cn(paneClass, "group-data-[spacing=0]/toggle-group:rounded-md")}>
        Chat
        <PendingMark store={props.store} waiting={props.waiting} />
      </ToggleGroupItem>
      <ToggleGroupItem value="workspace" className={cn(paneClass, "group-data-[spacing=0]/toggle-group:rounded-md")}>
        Workspace
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
