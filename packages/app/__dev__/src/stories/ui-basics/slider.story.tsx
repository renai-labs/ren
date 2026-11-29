import { Slider } from "@ren/ui/slider"
import { useState } from "react"
import { control, story } from "../../kit/story.js"

const levels = ["Minimal", "Compact", "Detailed", "Everything"]

function Levels(props: { value: number; count: number; marks: boolean; align: "center" | "edge" }) {
  const [value, setValue] = useState(props.value)
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{levels[value % levels.length]}:</span> Shows shell commands and
        edits, hides thinking.
      </p>
      <div className="px-2">
        <Slider
          aria-label="Timeline detail"
          thumbAlignment={props.align}
          marks={props.marks}
          className="**:data-[slot=slider-mark]:ring-card"
          min={0}
          max={props.count - 1}
          value={value}
          getAriaValueText={() => levels[value % levels.length]!}
          onValueChange={(next) => {
            if (typeof next === "number") setValue(next)
          }}
        />
      </div>
    </div>
  )
}

export default story({
  title: "Slider",
  section: "Forms",
  description:
    "A thumb on a track that picks one of a few levels: Timeline detail in the account's chat settings (four presets, a mark per level). The levels are the app's presets; the value is the user's preference.",
  source: ["packages/ui/src/components/slider.tsx"],
  dropped:
    "Data and Account (a preference). Content: level names are the app's own. A range (two thumbs), a vertical slider and a disabled one: no caller uses them.",
  width: 420,
  controls: {
    value: control.number("Value", 1, { min: 0, max: 11, step: 1, presets: [0, 1, 3] }),
    count: control.quantity("Levels", 4, [2, 4, 12], { help: "min 0, max levels − 1, step 1." }),
    marks: control.boolean("Marks", true),
    align: control.select(
      "Thumb alignment",
      [
        { value: "center", label: "Center (timeline detail)" },
        { value: "edge", label: "Edge (default)" },
      ],
      "center",
    ),
  },
  presets: [
    { label: "First level", values: { value: 0 } },
    { label: "Last level", values: { value: 3 } },
    { label: "Twelve levels", values: { count: 12, value: 5 } },
  ],
  render: (ctx) => {
    const count = Math.max(2, ctx.number("count"))
    return (
      <Levels
        key={`${ctx.number("value")}-${count}`}
        value={Math.min(ctx.number("value"), count - 1)}
        count={count}
        marks={ctx.on("marks")}
        align={ctx.get<"center" | "edge">("align")}
      />
    )
  },
})
