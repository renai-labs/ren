import { useState } from "react"

export const onVisible =
  (rootMargin: string, load: (node: Element, observer: IntersectionObserver) => void) => (node: Element | null) => {
    if (!node) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) load(node, observer)
      },
      { rootMargin },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }

// oxlint-disable-next-line ren/no-comments -- True once the element has come near the viewport, and it stays true: work that only shows on screen (a signed link for a thumbnail) waits until then instead of running for every file in a long chat.
export function useSeen(margin = "800px") {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined")
  const observe = onVisible(margin, (_, observer) => {
    setSeen(true)
    observer.disconnect()
  })
  return { observe: seen ? undefined : observe, seen }
}
