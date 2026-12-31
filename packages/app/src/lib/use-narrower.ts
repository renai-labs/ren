import { useLayoutEffect, useState, type RefObject } from "react"

export function useNarrower(element: RefObject<HTMLElement | null>, width: number) {
  const [isNarrower, setIsNarrower] = useState(false)
  useLayoutEffect(() => {
    const node = element.current
    if (!node) return
    const measure = () => setIsNarrower(node.getBoundingClientRect().width < width)
    measure()
    // ast-grep-ignore: no-manual-scroll -- measures whether both panes fit, and scrolls nothing
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [element, width])
  return isNarrower
}
