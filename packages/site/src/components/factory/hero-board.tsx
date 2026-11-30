import { useState, useSyncExternalStore } from "react"
import { HOUR } from "../../lib/factory/time.js"
import { FactoryBoard } from "./board.js"

const COMPACT_QUERY = "(max-width: 767px)"

const onCompactChange = (notify: () => void) => {
  const query = window.matchMedia(COMPACT_QUERY)
  query.addEventListener("change", notify)
  return () => query.removeEventListener("change", notify)
}

export function HeroBoard() {
  const compact = useSyncExternalStore(onCompactChange, () => window.matchMedia(COMPACT_QUERY).matches)
  // oxlint-disable-next-line react/hook-use-state -- the replay starts from the mount time and never moves
  const [playFrom] = useState(() => Date.now() - 6 * HOUR)

  return (
    <FactoryBoard
      compact={compact}
      startAt="plan"
      timeline={{ playFrom, speed: 20, keyboard: false, loop: true, maxIdleMs: 1200 }}
    />
  )
}
