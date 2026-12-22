import { part } from "../lib/part.js"

const Kbd = part(
  "kbd",
  "kbd",
  "pointer-events-none inline-flex h-[20px] w-fit min-w-[20px] items-center justify-center gap-1 rounded-[5px] bg-(--ui-selected) p-[0_5px] font-sans ui-text-mini ui-leading-none ui-weight-medium ui-ink-secondary select-none [&_svg:not([class*='size-'])]:size-3",
)

const KbdGroup = part("kbd", "kbd-group", "inline-flex items-center gap-[2px]")

export { Kbd, KbdGroup }
