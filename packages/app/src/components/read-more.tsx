import { useId, useRef, useState, type ReactNode } from "react"
import { Size } from "@ren/ui/size"
import { Button } from "@ren/ui/button"
import { cn } from "cn"

// oxlint-disable-next-line ren/no-comments -- Long text shows its first five lines and a Read more button; text that fits shows no button.
export function ReadMore(props: { children: ReactNode; className?: string | undefined }) {
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(false)
  const text = useRef<HTMLDivElement>(null)
  const id = useId()
  Size.useMeasure(
    text,
    (element) => {
      if (!open) setLong(element.scrollHeight > element.clientHeight + 1)
    },
    open,
  )
  return (
    <div
      data-slot="read-more"
      className="flex min-w-0 flex-col items-start gap-1 in-data-[screen=app]:gap-(--ui-space-xs)"
    >
      <div
        ref={text}
        id={id}
        data-state={open ? "open" : "closed"}
        className={cn(
          props.className,
          "in-data-[screen=app]:max-w-[70ch] in-data-[screen=app]:ui-body in-data-[screen=app]:ui-leading-body in-data-[screen=app]:text-pretty in-data-[screen=app]:ui-ink-secondary",
          !open && "line-clamp-5 in-data-[screen=app]:line-clamp-3",
        )}
      >
        {props.children}
      </div>
      {long || open ? (
        <Button
          variant="link"
          size="sm"
          aria-expanded={open}
          aria-controls={id}
          data-slot="read-more-toggle"
          className="h-auto px-0 text-foreground in-data-[screen=app]:-ms-(--ui-gutter) in-data-[screen=app]:ui-pill in-data-[screen=app]:px-(--ui-gutter)"
          onClick={() => setOpen((current) => !current)}
        >
          {open ? "Show less" : "Read more"}
        </Button>
      ) : null}
    </div>
  )
}
