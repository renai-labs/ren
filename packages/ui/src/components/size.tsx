export * as Size from "./size.js"

import { useEffect, useEffectEvent, useState, type RefObject } from "react"

export function observe(measure: ResizeObserverCallback, ...nodes: (Element | undefined)[]) {
  const observer = new ResizeObserver(measure)
  for (const node of nodes) if (node) observer.observe(node)
  return () => observer.disconnect()
}

export function frame(measure: () => void) {
  let id = 0
  const flush = () => {
    id = 0
    measure()
  }
  return {
    schedule: () => {
      id ||= requestAnimationFrame(flush)
    },
    cancel: () => cancelAnimationFrame(id),
  }
}

export function track(
  node: HTMLElement | Window,
  measure: () => void,
  options: { content?: Element; capture?: boolean; scroll?: () => void; defer?: boolean } = {},
) {
  if (!options.defer) measure()
  const events = new AbortController()
  const signal = events.signal
  node.addEventListener("scroll", options.scroll ?? measure, {
    capture: options.capture ?? false,
    passive: true,
    signal,
  })
  const stop = node instanceof HTMLElement ? observe(measure, node, options.content) : undefined
  if (!stop) node.addEventListener("resize", measure, { signal })
  return () => {
    events.abort()
    stop?.()
  }
}

export function firstBelow(rows: NodeListOf<HTMLElement>, top: number) {
  let low = 0
  let high = rows.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (rows.item(mid).getBoundingClientRect().bottom > top) high = mid
    else low = mid + 1
  }
  return low
}

export function useMeasure(
  ref: RefObject<HTMLElement | null>,
  measure: (node: HTMLElement) => void,
  content?: unknown,
) {
  const update = useEffectEvent(measure)
  useEffect(() => {
    const node = ref.current
    if (node) return observe(() => update(node), node)
    return
  }, [ref, content])
}

export function useNarrow(threshold: number) {
  const [narrow, setNarrow] = useState(false)
  const ref = (node: HTMLElement | null) => {
    if (!node) return
    setNarrow(node.getBoundingClientRect().width < threshold)
    return observe((entries) => setNarrow((entries[0]?.contentRect.width ?? threshold) < threshold), node)
  }
  return { narrow, ref }
}
