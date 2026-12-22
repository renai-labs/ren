import { createContext, use, type ReactNode } from "react"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@ren/ui/sheet"

const ThreadSlot = createContext<(sessionId: string, dock: ReactNode) => ReactNode>(() => null)

type Body = { sessionId?: string | undefined; children?: ReactNode }

export function SessionSheet(
  props: Body & {
    open?: boolean
    onClose: () => void
    title: string
    description: string
  },
) {
  return (
    <Sheet
      open={props.open ?? props.sessionId !== undefined}
      onOpenChange={(open) => (open ? undefined : props.onClose())}
    >
      <SheetContent data-chat-sheet="" className="data-[side=right]:sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>{props.title}</SheetTitle>
          <SheetDescription className="absolute size-px overflow-hidden whitespace-nowrap [clip-path:inset(50%)]">
            {props.description}
          </SheetDescription>
        </SheetHeader>
        <SessionSheetBody sessionId={props.sessionId}>{props.children}</SessionSheetBody>
      </SheetContent>
    </Sheet>
  )
}

SessionSheet.Thread = ThreadSlot

export function SessionSheetBody(props: Body) {
  const thread = use(ThreadSlot)
  return (
    <div data-slot="chat-sheet-body" className="flex min-h-0 flex-1 flex-col">
      {props.sessionId ? thread(props.sessionId, props.children) : props.children}
    </div>
  )
}
