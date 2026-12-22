import { useState, type RefObject, type ReactNode } from "react"
import { IconMessage, IconQuote } from "@tabler/icons-react"
import { Composer } from "@ren/chat"
import type { SessionInbox } from "@ren/schema/session/inbox"
import type { SessionMessage } from "@ren/schema/session/message"
import { Alert, AlertDescription } from "@ren/ui/alert"
import { Bubble, BubbleContent } from "@ren/ui/bubble"
import { Button } from "@ren/ui/button"
import { Popover, PopoverContent } from "@ren/ui/popover"
import { Textarea } from "@ren/ui/textarea"
import { cn } from "cn"
import { actionButton, textInput, useSubmission } from "../../components/action-form.js"
import { useTextSelection, type TextSelection } from "../../lib/use-text-selection.js"
import { Keyboard } from "../../platform/keyboard.js"
import { useDisclosure } from "./message-actions.js"

type QuoteDraft = Omit<Composer.Quote, "id">

export interface QuoteProps {
  readonly working: boolean
  readonly followUp: SessionInbox.Delivery
  readonly onQuote: (quote: QuoteDraft) => void
  readonly onSend: (quote: QuoteDraft, delivery: SessionInbox.Delivery) => Promise<boolean>
}

const draftOf = ({ text, source }: TextSelection): QuoteDraft => ({ text, ...(source && { source }) })

const position = (range: Range) => {
  const container = range.commonAncestorContainer
  return {
    sideOffset: 6,
    anchor: {
      getBoundingClientRect: () =>
        [...range.getClientRects()].findLast((rect) => rect.width > 0) ?? range.getBoundingClientRect(),
      contextElement: container instanceof Element ? container : (container.parentElement ?? undefined),
    },
  }
}

export function QuoteExcerpt(props: { text: string; open?: boolean; className?: string; icon?: string }) {
  return (
    <>
      <IconQuote aria-hidden className={cn("mt-0.75 shrink-0", props.icon ?? "size-3.5")} />
      <span className={cn("min-w-0 whitespace-pre-wrap", !props.open && "line-clamp-2", props.className)}>
        {props.text}
      </span>
    </>
  )
}

export function QuoteSelection(props: { quote: QuoteProps | undefined; root: RefObject<HTMLElement | null> }) {
  return props.quote ? <SelectedQuote {...props.quote} root={props.root} /> : null
}

function SelectedQuote(props: QuoteProps & { root: RefObject<HTMLElement | null> }) {
  const [commenting, setCommenting] = useState<TextSelection>()
  const quote = (selection: TextSelection) => props.onQuote(draftOf(selection))
  const watched = useTextSelection({ root: props.root, paused: commenting !== undefined, onAlt: quote })
  const selected = watched.selected
  if (commenting) return <CommentBox selection={commenting} quote={props} onClose={() => setCommenting(undefined)} />
  if (!selected) return null
  const action = { size: "sm", className: "rounded-lg active:scale-[0.97] has-data-[icon=inline-start]:pl-2" } as const
  const add = () => {
    quote(selected)
    window.getSelection()?.removeAllRanges()
    watched.clear()
  }
  const comment = () => {
    setCommenting(selected)
    watched.clear()
  }
  return (
    <Popover open>
      <PopoverContent
        {...position(selected.range)}
        initialFocus={false}
        aria-label="Quote selection"
        className="w-auto flex-row items-center gap-0.5 rounded-xl p-1"
        onPointerDown={(event) => event.preventDefault()}
      >
        {selected.text.length > Composer.quoteLimit ? (
          <span className="px-2 py-1 text-sm text-muted-foreground">Selection too long</span>
        ) : (
          <>
            {actionButton("Quote", add, { ...action, title: "Alt + select quotes at once", icon: IconQuote })}
            {actionButton("Comment", comment, { ...action, icon: IconMessage })}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}

function CommentBox(props: { selection: TextSelection; quote: QuoteProps; onClose: () => void }) {
  const { selection, quote, onClose } = props
  const [comment, setComment] = useState("")
  const send = useSubmission(
    async (delivery: SessionInbox.Delivery) => {
      if (await quote.onSend({ ...draftOf(selection), comment }, delivery)) onClose()
    },
    () => "Couldn’t send. Your comment is still here. Try again.",
  )
  const primary = Composer.delivery(quote.followUp, quote)
  const alternate = Composer.alternate(quote.followUp, quote)
  const labels = { queue: "Queue quote", steer: quote.working ? "Steer with quote" : "Send quote" }
  const action = (delivery: SessionInbox.Delivery) => {
    const button = { disabled: send.pending, onClick: () => send.onSubmit(delivery) }
    return (
      <Button key={delivery} size="sm" variant={primary === delivery ? "default" : "secondary"} {...button}>
        {labels[delivery]}
      </Button>
    )
  }
  return (
    <Popover open onOpenChange={(open) => !open && !send.pending && onClose()}>
      <PopoverContent {...position(selection.range)} aria-label="Quote and comment" className="w-80 rounded-xl">
        <div className="flex items-start gap-2 rounded-lg bg-muted/50 px-2.5 py-2 text-sm text-muted-foreground">
          <QuoteExcerpt text={selection.text} />
        </div>
        <Textarea
          {...textInput("Comment on the quote", comment, setComment)}
          disabled={send.pending}
          placeholder="e.g. Is this still true?"
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the box opens because the person asked to comment
          autoFocus
          className="max-h-40 min-h-16 text-sm"
          onKeyDown={Keyboard.submit(() => send.onSubmit(primary), onClose)}
        />
        {send.error ? (
          <Alert variant="destructive">
            <AlertDescription>{send.error}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex justify-end gap-2">
          {alternate && action(alternate)}
          {action(primary)}
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function UserBubble(props: { className?: string; contentClassName: string; children: ReactNode }) {
  const content = cn("rounded-xl rounded-tr-lg px-4 py-2 text-base leading-[1.6]", props.contentClassName)
  return (
    <Bubble variant="muted" align="end" className={props.className}>
      <BubbleContent dir="auto" className={content}>
        {props.children}
      </BubbleContent>
    </Bubble>
  )
}

function QuoteCard({ quote }: { quote: SessionMessage.Quote }) {
  const { open, trigger } = useDisclosure()
  return (
    <div className="flex max-w-[80%] min-w-0 flex-col items-end gap-1 self-end">
      <Button
        variant="ghost"
        {...trigger}
        aria-label={open ? "Show less of the quote" : "Show all of the quote"}
        className="h-auto max-w-full items-start justify-start gap-2 rounded-xl bg-muted/50 px-3 py-2 text-left text-sm font-normal whitespace-normal text-muted-foreground hover:bg-muted aria-expanded:bg-muted/50 aria-expanded:text-muted-foreground [&_svg:not([class*='size-'])]:size-3.5"
      >
        <QuoteExcerpt text={quote.text} open={open} icon="" className="leading-5 wrap-break-word" />
      </Button>
      {open && quote.source ? <span className="px-3 text-xs text-muted-foreground">From {quote.source}</span> : null}
      {quote.comment ? (
        <UserBubble className="max-w-full" contentClassName="whitespace-pre-wrap">
          {quote.comment}
        </UserBubble>
      ) : null}
    </div>
  )
}

export function QuoteCards(props: { comments: ReadonlyArray<SessionMessage.Quote> }) {
  return props.comments.map((quote) => (
    <QuoteCard key={`${quote.source}:${quote.text}:${quote.comment}`} quote={quote} />
  ))
}
