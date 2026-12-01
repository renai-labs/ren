import { useSyncExternalStore } from "react"
import { HOUR } from "../../lib/factory/time.js"
import { FactoryBoard } from "./board.js"

const COMPACT_QUERY = "(max-width: 767px)"
const PLAY_FROM = Date.now() - 6 * HOUR

const onCompactChange = (notify: () => void) => {
  const query = window.matchMedia(COMPACT_QUERY)
  query.addEventListener("change", notify)
  return () => query.removeEventListener("change", notify)
}

export function HeroBoard() {
  const compact = useSyncExternalStore(onCompactChange, () => window.matchMedia(COMPACT_QUERY).matches)

  return (
    <FactoryBoard
      compact={compact}
      startAt="plan"
      timeline={{ playFrom: PLAY_FROM, speed: 20, keyboard: false, loop: true, maxIdleMs: 1200 }}
    />
  )
}
