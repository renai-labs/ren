import { Size } from "@ren/ui/size"
import { useEffect, useRef, useState } from "react"

export function useScrollEdges(options: { axis?: "x" | "y" } = {}) {
  const vertical = options.axis === "y"
  const ref = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ start: false, end: false })
  useEffect(() => {
    const board = ref.current
    if (!board) return
    const stop = Size.track(board, () => {
      const offset = vertical ? board.scrollTop : board.scrollLeft
      const limit = vertical ? board.scrollHeight - board.clientHeight : board.scrollWidth - board.clientWidth
      const start = offset > 1
      const end = offset < limit - 1
      setEdges((edges) => (edges.start === start && edges.end === end ? edges : { start, end }))
    })
    if (vertical) return stop
    const wheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY) || event.shiftKey) return
      if (board.scrollHeight > board.clientHeight + 1) return
      board.scrollLeft += event.deltaY
    }
    board.addEventListener("wheel", wheel, { passive: true })
    return () => {
      stop()
      board.removeEventListener("wheel", wheel)
    }
  }, [vertical])
  return [ref, edges] as const
}
