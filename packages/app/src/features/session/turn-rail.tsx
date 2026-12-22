import { useState, type KeyboardEvent } from "react"
import type { SessionMessage } from "@ren/schema/session/message"
import { cn } from "cn"
import { Button } from "@ren/ui/button"
import { useTurnRail } from "../../lib/use-turn-rail.js"
import { Keyboard } from "../../platform/keyboard.js"
import { assistantContent } from "./chat-view.js"

const clean = (text: string) => text.replaceAll(/\s+/gu, " ").trim()

const replyOf = (messages: ReadonlyArray<SessionMessage.Info>) =>
  clean(
    messages
      .flatMap(assistantContent)
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join(" "),
  )

const widths = ["w-6", "w-5", "w-4"] as const

export function TurnRail(props: { messages: ReadonlyArray<SessionMessage.Info> }) {
  const turns = props.messages.flatMap((message, start) =>
    message.type === "user" ? [{ start, id: message.id, prompt: clean(message.text) || "Message" }] : [],
  )
  const [railRef, rail] = useTurnRail(turns.length)
  const [active, setActive] = useState<number>()
  if (!rail.enabled) return null
  const last = turns.length - 1
  const reading = turns.findIndex((turn) => turn.id === rail.current)
  const reply =
    active !== undefined && turns[active]
      ? replyOf(props.messages.slice(turns[active].start + 1, turns[active + 1]?.start))
      : ""
  const tick = (index: number, id: string) => {
    const width = index === reading ? "w-4" : "w-2.5"
    const color = rail.seen.has(id) ? "bg-foreground/55" : "bg-muted-foreground/35"
    return cn(
      "h-0.5 rounded-full transition-[width,background-color] duration-150 ease-out motion-reduce:transition-none",
      active === undefined ? width : (widths[Math.abs(index - active)] ?? "w-3"),
      index === active || index === reading ? "bg-foreground" : color,
    )
  }
  const focusable = active ?? (reading === -1 ? last : reading)
  const jump = (id: string) => {
    const viewport = rail.viewport()
    const target = viewport?.querySelector(`[data-turn="${CSS.escape(id)}"]`)
    if (!target || !viewport) return
    const distance = Math.abs(target.getBoundingClientRect().top - viewport.getBoundingClientRect().top)
    target.scrollIntoView({ behavior: distance < viewport.clientHeight * 1.5 ? "smooth" : "instant", block: "start" })
  }
  const keys = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === "Escape") return event.currentTarget.blur()
    const next = Keyboard.destination(event.key, index, last, "vertical")
    if (next === undefined) return
    event.preventDefault()
    rail.focus(next)
  }
  return (
    <nav
      ref={railRef}
      aria-label="Jump to a message (Alt+J)"
      className="pointer-events-none absolute inset-y-0 left-3 z-10 flex flex-col justify-center max-md:hidden"
      onWheel={(event) => rail.viewport()?.scrollBy({ top: event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY })}
    >
      <div className="pointer-events-auto flex flex-col py-2 pr-3 pl-1">
        {turns.map((turn, index) => (
          <Button
            key={turn.id}
            variant="ghost"
            data-turn-tick
            tabIndex={index === focusable ? 0 : -1}
            aria-label={turn.prompt}
            aria-current={index === reading ? "location" : undefined}
            className="relative flex h-2.5 w-auto justify-start rounded-sm border-0 p-0 hover:bg-transparent focus-visible:ring-2 focus-visible:ring-ring/50 active:not-aria-[haspopup]:scale-100"
            onMouseEnter={() => setActive(index)}
            onMouseLeave={() => setActive(undefined)}
            onFocus={() => setActive(index)}
            onBlur={() => setActive(undefined)}
            onKeyDown={(event) => keys(event, index)}
            onClick={() => jump(turn.id)}
          >
            <span className={tick(index, turn.id)} />
            {index === active ? (
              <span className="absolute top-1/2 left-full ml-4 flex w-80 -translate-y-1/2 animate-in flex-col gap-1 rounded-xl border bg-popover p-3 text-left font-normal whitespace-normal shadow-overlay duration-100 fade-in-0">
                <span className="truncate text-sm font-medium text-foreground">{turn.prompt}</span>
                {reply ? <span className="line-clamp-3 text-sm text-muted-foreground">{reply}</span> : null}
              </span>
            ) : null}
          </Button>
        ))}
      </div>
    </nav>
  )
}
