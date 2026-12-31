import { type RefObject, useLayoutEffect } from "react"

interface Layout {
  readonly width: number
  readonly height: number
  readonly scale: number
}

export function useScaledFrame(frame: RefObject<HTMLElement | null>, { width, height, scale }: Layout) {
  useLayoutEffect(() => {
    const element = frame.current
    if (!element) return
    Object.assign(element.style, { width: `${width}px`, height: `${height}px`, transform: `scale(${scale})` })
    if (element.parentElement)
      Object.assign(element.parentElement.style, { width: `${width * scale}px`, height: `${height * scale}px` })
  }, [frame, width, height, scale])
}
