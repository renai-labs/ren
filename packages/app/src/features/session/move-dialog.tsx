import type { SessionHandChoice, SessionHandFiles, SessionHandPreview } from "@ren/client"
import type { Session } from "@ren/schema/session"
import { Button } from "@ren/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ren/ui/dialog"
import { toast } from "@ren/ui/sonner"
import { Spinner } from "@ren/ui/spinner"
import { RelativeTime } from "@ren/util/relative-time"
import { useMutation } from "@tanstack/react-query"
import { errorMessage } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"

export interface MoveTarget {
  readonly hand: SessionHandChoice
  readonly name: string
}

interface Look {
  readonly data: SessionHandPreview | undefined
  readonly error: unknown
}

const describe = (look: Look, from: string, to: string) => {
  if (look.error)
    return `Ren can’t look at the files on ${from}: ${errorMessage(look.error)} This chat can move without them.`
  const found = look.data
  if (!found) return `Ren looks at the files on ${from}…`
  if (!found.allowed.includes("leave")) return `This chat has no files on ${from}. It goes on with ${to}.`
  if (found.allowed.includes("move")) return `This chat and its files move from ${from} to ${to}.`
  if (found.allowed.includes("checkpoint")) {
    const copied = found.checkpointAt ? `, from ${RelativeTime.format(found.checkpointAt)}` : ""
    return `${from} is offline, so this chat takes the last copy of its files${copied}. What changed after that stays on ${from}.`
  }
  return `Ren can’t get the files of this chat from ${from}. They stay there, and this chat goes on without them on ${to}.`
}

function Names(props: { title: string; names: ReadonlyArray<string> }) {
  if (props.names.length === 0) return null
  return (
    <div className="text-sm">
      <p>{props.title}</p>
      <ul className="max-h-32 overflow-y-auto overscroll-contain text-muted-foreground">
        {props.names.map((name) => (
          <li key={name} className="break-words">
            {name}
          </li>
        ))}
      </ul>
    </div>
  )
}

function MoveButtons(props: {
  root: Session.ID
  target: MoveTarget
  allowed: ReadonlyArray<SessionHandFiles>
  onMoved: () => void
}) {
  const { api, queryClient } = RouterContext.useRouterContext()
  const move = useMutation({
    ...api.chat.setHand.mutationOptions(),
    // ast-grep-ignore: no-manual-invalidation -- a chat mutation refreshes nothing by itself, because it would also read the models again; chat.setHand changes only the state
    onSuccess: () => queryClient.refetchQueries(api.chat.state.queryOptions({ id: props.root })),
  })
  const withFiles = props.allowed.find((files) => files !== "leave")
  const start = (files: SessionHandFiles) =>
    move.mutate(
      { id: props.root, hand: props.target.hand, files },
      {
        onSuccess: props.onMoved,
        onError: (error) => toast.error("Couldn’t move the chat", { description: errorMessage(error) }),
      },
    )
  return (
    <>
      {props.allowed.includes("leave") ? (
        <Button variant={withFiles ? "outline" : "default"} disabled={move.isPending} onClick={() => start("leave")}>
          Move without files
        </Button>
      ) : null}
      {withFiles ? (
        <Button disabled={move.isPending} onClick={() => start(withFiles)}>
          {move.isPending ? <Spinner data-icon="inline-start" /> : null}
          Move chat
        </Button>
      ) : null}
    </>
  )
}

// oxlint-disable-next-line ren/no-comments -- A device that does not answer cannot keep the chat: a move without the files needs nothing of it.
export function MoveDialog(props: {
  root: Session.ID
  from: string
  target: MoveTarget
  look: Look
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const found = props.look.data
  const allowed = found?.allowed ?? (props.look.error ? (["leave"] as const) : [])
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move this chat to {props.target.name}?</DialogTitle>
          <DialogDescription aria-live="polite">
            {describe(props.look, props.from, props.target.name)}
          </DialogDescription>
        </DialogHeader>
        <Names title="These files do not move:" names={found?.leftBehind ?? []} />
        <Names title={`These keys do not work on ${props.target.name}:`} names={found?.keysNotAvailable ?? []} />
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
          <div className="flex flex-wrap gap-2">
            <MoveButtons
              root={props.root}
              target={props.target}
              allowed={allowed}
              onMoved={() => props.onOpenChange(false)}
            />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
