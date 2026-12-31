import { useLayoutEffect, useState } from "react"

export function useElementSize(element: HTMLElement | null) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    if (!element) return
    const measure = () => {
      const width = element.clientWidth
      const height = element.clientHeight
      if (width > 0 && height > 0)
        setSize((previous) => (previous.width === width && previous.height === height ? previous : { width, height }))
    }
    measure()
    // ast-grep-ignore: no-manual-scroll -- measures the space for a preview, and scrolls nothing
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return size
}
