import { Size } from "@ren/ui/size"
import { Keyboard } from "../platform/keyboard.js"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import { scroller } from "@ren/ui/message-scroller"

const readingOf = (viewport?: HTMLElement | null) => {
  const seen = new Set<string>()
  let current: string | undefined
  if (!viewport) return { current, seen }
  const box = viewport.getBoundingClientRect()
  const line = scroller.atBottom(viewport) ? box.bottom : box.top + viewport.clientHeight / 3
  const turns = viewport.querySelectorAll<HTMLElement>("[data-turn]")
  const first = Size.firstBelow(turns, box.top)
  current = turns[Math.max(0, first - 1)]?.dataset.turn
  for (let index = first; index < turns.length; index++) {
    const turn = turns.item(index)
    const top = turn.getBoundingClientRect().top
    if (top <= line) current = turn.dataset.turn
    if (top >= box.bottom) break
    if (turn.dataset.turn) seen.add(turn.dataset.turn)
  }
  return { current, seen }
}

export function useTurnRail(count: number) {
  const ref = useRef<HTMLElement>(null)
  const [reading, setReading] = useState(() => readingOf())
  const viewport = () => ref.current?.parentElement?.querySelector<HTMLElement>("[data-slot=message-scroller-viewport]")
  const read = useEffectEvent(() => readingOf(viewport()))
  const enabled = count >= 2
  useEffect(() => {
    const root = ref.current?.parentElement
    if (!enabled || !root) return
    const frame = Size.frame(() => {
      const next = read()
      setReading((previous) =>
        previous.current === next.current &&
        previous.seen.size === next.seen.size &&
        [...next.seen].every((id) => previous.seen.has(id))
          ? previous
          : next,
      )
    })
    const stop = Size.track(root, frame.schedule, { capture: true })
    const content = new MutationObserver(frame.schedule)
    content.observe(root, { childList: true, subtree: true })
    return () => {
      frame.cancel()
      stop()
      content.disconnect()
    }
  }, [enabled])
  Keyboard.useKeyDown((event) => {
    if (!event.altKey || event.metaKey || event.ctrlKey || event.code !== "KeyJ") return
    event.preventDefault()
    ref.current?.querySelector<HTMLElement>("[data-turn-tick][tabindex='0']")?.focus()
  })
  const focus = (index: number) => ref.current?.querySelectorAll<HTMLElement>("[data-turn-tick]")[index]?.focus()
  return [ref, { ...reading, enabled, viewport, focus }] as const
}
