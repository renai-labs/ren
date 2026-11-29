import { ResizeHandle } from "@ren/ui/resize-handle"
import { useRef, useState } from "react"
import { control, story } from "../../kit/story.js"

const min = 240

function Panels(props: { side: "left" | "right"; start: number }) {
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | undefined>(props.start)
  const [committed, setCommitted] = useState<number | undefined>(props.start)
  const panel = (
    <aside
      className="relative flex shrink-0 flex-col gap-1 border-x bg-card p-4 text-sm"
      style={{ width: width ?? min }}
    >
      <ResizeHandle
        label="Resize panel"
        side={props.side}
        width={width}
        min={min}
        max={() => (frame.current?.getBoundingClientRect().width ?? 720) - 200}
        onResize={setWidth}
        onCommit={setCommitted}
        onReset={() => {
          setWidth(undefined)
          setCommitted(undefined)
        }}
      />
      <span className="font-medium">Files</span>
      <span className="text-xs text-muted-foreground">
        {committed === undefined ? "Default width" : `Saved width: ${committed}px`}
      </span>
    </aside>
  )
  return (
    <div ref={frame} className="flex h-64 w-full overflow-hidden rounded-lg border">
      {props.side === "right" ? panel : null}
      <main className="flex min-w-0 flex-1 items-center justify-center text-sm text-muted-foreground">Chat</main>
      {props.side === "left" ? panel : null}
    </div>
  )
}

export default story({
  title: "Resize handle",
  section: "Primitives",
  description:
    "The invisible strip on a panel's edge that drags to resize it: the chat's workspace panel and the file browser's tree. Arrow keys move it 16px, a double-click resets it; the width is saved as a preference.",
  source: ["packages/ui/src/components/resize-handle.tsx"],
  dropped:
    "Data and Account (a preference). Content and Quantity (it has none). Hover and keyboard focus are in the panel; the State control forces the drag line.",
  width: 720,
  controls: {
    side: control.select(
      "Side",
      [
        { value: "left", label: "Left edge (panel on the right: chat workspace)" },
        { value: "right", label: "Right edge (panel on the left: file tree)" },
      ],
      "left",
    ),
    state: control.state(
      [
        { value: "idle", label: "At rest (invisible)" },
        { value: "dragging", label: "Dragging (line shows)" },
        { value: "focused", label: "Focused from the keyboard" },
      ],
      "idle",
    ),
    start: control.number("Panel width", 320, { min, max: 520, step: 16, presets: [240, 320, 520] }),
  },
  render: (ctx) => (
    <Panels
      key={`${ctx.get("side")}-${ctx.number("start")}`}
      side={ctx.get<"left" | "right">("side")}
      start={ctx.number("start")}
    />
  ),
  play: async (ctx, play) => {
    const handle = await play.find("[data-slot=resize-handle]")
    if (ctx.is("state", "dragging")) handle.dataset["dragging"] = ""
    if (ctx.is("state", "focused")) await play.focus(handle)
  },
})
