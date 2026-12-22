import { useDeferredValue } from "react"

export function useSmoothText(text: string, options: { streaming: boolean }) {
  const deferred = useDeferredValue(text)
  return options.streaming ? deferred : text
}
