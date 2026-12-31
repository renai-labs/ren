import { use, type ReactNode } from "react"
import { Composer, PreviewNotes } from "@ren/chat"
import type { PreviewNote } from "@ren/schema/preview-note"
import type { SessionMessage } from "@ren/schema/session/message"
import { IconAlertCircle, IconCheck, IconX } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { cn } from "cn"
import { useScrolledIntoView } from "../../lib/use-scrolled-into-view.js"
import { NotesContext } from "./notes-context.js"

const issueText = (issue: PreviewNote.Issue, place: "page" | "screen") => {
  if (issue.status === "changed") return `The app now says “${issue.current ?? ""}”.`
  if (issue.status === "unchecked") return "Ren couldn’t check this element on the screen."
  return issue.status === "missing"
    ? `This element is no longer on the ${place}.`
    : `Several elements on the ${place} fit this note.`
}

function NoteWords(props: { quote: SessionMessage.Quote; note: PreviewNote.Info }) {
  const edit = props.note.edit
  return edit ? (
    <>
      {edit.before} <span aria-hidden>→</span>
      <span className="sr-only">changes to</span> {edit.after}
    </>
  ) : (
    props.quote.comment
  )
}

function NoteNumber(props: { note: PreviewNote.Info; addressed?: boolean }) {
  return (
    <span
      className={cn(
        "flex size-4.5 shrink-0 items-center justify-center rounded-full bg-chart-1 text-2xs text-background tabular-nums",
        props.note.issue && "bg-chart-3",
        props.addressed && "bg-chart-2",
      )}
    >
      {props.addressed ? <IconCheck aria-hidden className="size-3" /> : props.note.number}
      {props.addressed ? <span className="sr-only">Done</span> : null}
    </span>
  )
}

function NoteRow(props: {
  quote: SessionMessage.Quote
  note: PreviewNote.Info
  addressed?: boolean
  onOpen: (() => void) | undefined
  extra?: ReactNode
  children?: ReactNode
}) {
  const focus = use(NotesContext)?.focus
  const isActive = focus?.id === props.note.id
  const row = useScrolledIntoView<HTMLDivElement>(isActive ? focus.key : undefined)
  return (
    <div
      ref={row}
      data-active={isActive ? "" : undefined}
      className={cn(
        "flex w-full min-w-0 items-center gap-1 rounded-lg border border-transparent bg-muted pr-1.5 data-active:border-chart-1",
        props.note.issue && "border-chart-3 data-active:border-chart-3",
      )}
    >
      <Button
        variant="ghost"
        disabled={!props.onOpen}
        className="h-auto min-w-0 flex-1 justify-start gap-2.5 rounded-lg px-2.5 py-2 text-left font-normal whitespace-normal disabled:opacity-100"
        onClick={props.onOpen}
      >
        <NoteNumber note={props.note} addressed={props.addressed === true} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-xs text-muted-foreground">{props.quote.text}</span>
          <span className="line-clamp-3 text-sm wrap-break-word">
            <NoteWords quote={props.quote} note={props.note} />
          </span>
          {props.extra}
        </span>
      </Button>
      {props.children}
    </div>
  )
}

function DraftNote(props: {
  quote: Composer.Quote
  note: PreviewNote.Info
  disabled: boolean | undefined
  onRemove: () => void
}) {
  const notes = use(NotesContext)
  const { note } = props
  const issue = note.issue
  const isLost = issue?.status === "missing" || issue?.status === "ambiguous"
  return (
    <NoteRow
      quote={{ type: "quote", text: props.quote.text, ...(props.quote.comment && { comment: props.quote.comment }) }}
      note={note}
      onOpen={notes && (() => notes.onOpen(note))}
      extra={
        issue ? (
          <span className="text-xs text-chart-3">{issueText(issue, notes?.isOnDevice(note) ? "screen" : "page")}</span>
        ) : null
      }
    >
      {issue && notes ? (
        <Button
          variant="secondary"
          size="sm"
          disabled={props.disabled}
          onClick={() => notes.onOpen(note, { isReattaching: isLost })}
        >
          {isLost ? "Reattach" : "Review"}
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Remove note ${note.number}`}
        disabled={props.disabled}
        className="text-muted-foreground"
        onClick={props.onRemove}
      >
        <IconX />
      </Button>
    </NoteRow>
  )
}

export function DraftNotes(props: {
  quotes: ReadonlyArray<Composer.Quote>
  disabled: boolean | undefined
  failure: string | undefined
  onRetry: () => void
  onRemove: (id: string) => void
}) {
  const count = props.quotes.length
  return (
    <div className="flex w-full min-w-0 flex-col gap-1">
      {props.quotes.map((quote) =>
        quote.note ? (
          <DraftNote
            key={quote.id}
            quote={quote}
            note={quote.note}
            disabled={props.disabled}
            onRemove={() => props.onRemove(quote.id)}
          />
        ) : null,
      )}
      {props.failure === undefined ? null : (
        <div role="alert" className="flex items-start gap-2.5 px-1.5 py-1">
          <IconAlertCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm text-foreground">Not sent</span>
            <span className="text-xs wrap-break-word text-muted-foreground">
              {props.failure} {count === 1 ? "Your note is saved." : `Your ${count} notes are saved.`}
            </span>
          </div>
          <Button variant="secondary" size="sm" disabled={props.disabled} onClick={props.onRetry}>
            Try again
          </Button>
        </div>
      )}
    </div>
  )
}

export function SentNote(props: { quote: SessionMessage.Quote; note: PreviewNote.Info }) {
  const notes = use(NotesContext)
  const { note, quote } = props
  const submitted = notes?.submitted.get(note.id)
  const isAddressed = submitted?.status === "addressed"
  const reopen = () => {
    notes?.store.update((draft) =>
      Composer.quotes(draft).some((each) => each.id === note.id)
        ? draft
        : Composer.withQuote(draft, PreviewNotes.withIssue(Composer.commentContextItem(quote, note.id), undefined)),
    )
    notes?.onFocus(note.id)
  }
  return (
    <div className="w-full self-end">
      <NoteRow
        quote={quote}
        note={note}
        addressed={isAddressed}
        onOpen={notes && (() => notes.onOpen(note))}
        extra={
          isAddressed && submitted.change ? (
            <span className="text-xs text-muted-foreground">{submitted.change}</span>
          ) : null
        }
      >
        {isAddressed ? (
          <Button variant="ghost" size="sm" aria-label={`Reopen note ${note.number}`} onClick={reopen}>
            Reopen
          </Button>
        ) : null}
      </NoteRow>
    </div>
  )
}
