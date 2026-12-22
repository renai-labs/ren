import { part } from "../lib/part.js"

const Skeleton = part(
  "div",
  "skeleton",
  "animate-pulse rounded-(--ui-r-sm)! bg-(--ui-hover)! motion-reduce:animate-none",
)

export { Skeleton }
