import { useRef, type PointerEvent } from "react"
import { cn } from "cn"

const step = 16

type Gesture = { move: (x: number, y: number) => void; end?: (event: PointerEvent<HTMLElement>) => void }

export function usePointerDrag(begin: (event: PointerEvent<HTMLElement>) => Gesture) {
  const drag = useRef<{ id: number; x: number; y: number; gesture: Gesture }>(null)
  const finish = (event: PointerEvent<HTMLElement>) => {
    const start = drag.current
    if (!start || start.id !== event.pointerId) return
    drag.current = null
    delete event.currentTarget.dataset.dragging
    start.gesture.end?.(event)
  }
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || drag.current) return
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, gesture: begin(event) }
      event.currentTarget.dataset.dragging = ""
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const start = drag.current
      if (start?.id === event.pointerId) start.gesture.move(event.clientX - start.x, event.clientY - start.y)
    },
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
  }
}

type HandleProps = {
  label: string
  side: "left" | "right"
  width: number | undefined
  min: number
  max: () => number
  onResize: (width: number) => void
  onCommit: (width: number) => void
  onReset: () => void
  className?: string
}

export function usePaneSize(
  props: Omit<HandleProps, "max" | "onResize" | "width"> & {
    width: number | null
    reserve: number
    available?: string
    fallback?: string
  },
) {
  const row = useRef<HTMLDivElement>(null)
  const size = (width: number | null) => {
    const value = width === null ? (props.fallback ?? `${props.min}px`) : `${width}px`
    const max = `calc(${props.available ?? "100%"} - ${props.reserve}px)`
    row.current?.style.setProperty("--pane-width", `clamp(${props.min}px, ${value}, ${max})`)
  }
  return [
    (node: HTMLDivElement | null) => {
      row.current = node
      if (node && !node.hasAttribute("data-resizing")) size(props.width)
    },
    <ResizeHandle
      key="resize"
      {...props}
      width={props.width ?? undefined}
      max={() => (row.current?.getBoundingClientRect().width ?? props.min + props.reserve) - props.reserve}
      onResize={(width) => {
        row.current?.setAttribute("data-resizing", "")
        size(width)
      }}
      onCommit={(width) => {
        row.current?.removeAttribute("data-resizing")
        props.onCommit(width)
      }}
    />,
  ] as const
}

function ResizeHandle(props: HandleProps) {
  const clamp = (width: number, max: number) =>
    Math.round(Math.min(Math.max(width, props.min), Math.max(max, props.min)))
  const measured = (handle: HTMLElement) =>
    handle.parentElement?.getBoundingClientRect().width ?? props.width ?? props.min
  const drag = usePointerDrag((event) => {
    event.preventDefault()
    const width = measured(event.currentTarget)
    const max = props.max()
    let next = width
    return {
      move: (x) => {
        next = clamp(width + (props.side === "left" ? -x : x), max)
        props.onResize(next)
      },
      end: (event) => {
        const cancelled = event.type !== "pointerup"
        if (cancelled) props.onResize(width)
        props.onCommit(cancelled ? width : next)
      },
    }
  })
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuenow={props.width}
      aria-valuemin={props.min}
      tabIndex={0}
      data-slot="resize-handle"
      data-side={props.side}
      className={cn(
        "absolute inset-y-0 z-10 w-2 cursor-col-resize touch-none outline-none select-none after:absolute after:inset-y-0 after:w-px after:transition-colors after:duration-150 hover:after:bg-ring focus-visible:after:w-0.5 focus-visible:after:bg-ring data-dragging:after:bg-ring data-[side=left]:left-0 data-[side=left]:after:left-0 data-[side=right]:right-0 data-[side=right]:after:right-0 motion-reduce:after:transition-none",
        props.className,
      )}
      {...drag}
      onFocus={(event) => event.currentTarget.setAttribute("aria-valuemax", String(Math.round(props.max())))}
      onDoubleClick={props.onReset}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
        event.preventDefault()
        const outward = (event.key === "ArrowLeft") === (props.side === "left")
        const next = clamp(measured(event.currentTarget) + (outward ? step : -step), props.max())
        props.onResize(next)
        props.onCommit(next)
      }}
    />
  )
}

export { ResizeHandle }
