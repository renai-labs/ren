import { part } from "../lib/part.js"
import { Progress as ProgressPrimitive } from "@base-ui/react/progress"

const ProgressTrack = part(
  ProgressPrimitive.Track,
  "progress-track",
  "relative flex h-1 w-full items-center overflow-x-hidden rounded-full bg-(--ui-control-active)!",
)

const ProgressIndicator = part(
  ProgressPrimitive.Indicator,
  "progress-indicator",
  "h-full bg-(--ui-accent)! transition-all",
)

const Progress = part(ProgressPrimitive.Root, "progress", "flex flex-wrap gap-3", {
  children: (
    <ProgressTrack>
      <ProgressIndicator />
    </ProgressTrack>
  ),
})

export { Progress }
