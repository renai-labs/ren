import { useEffect, useEffectEvent, useRef } from "react"
import type { PreviewRequests } from "@ren/chat"

export function useRequestArrival(
  requests: ReadonlyArray<PreviewRequests.Open>,
  onArrive: (request: PreviewRequests.Open) => void,
) {
  const openedAtMs = useRef<number>(undefined)
  const seen = useRef<ReadonlySet<string>>(new Set())
  const arrive = useEffectEvent(onArrive)
  useEffect(() => {
    openedAtMs.current ??= Date.now()
    const since = openedAtMs.current
    const before = seen.current
    seen.current = new Set([...before, ...requests.map((request) => request.id)])
    // oxlint-disable-next-line ren/no-comments -- A request from before the person opened the chat is no arrival: the dot and the card show it, and the panel stays as it was.
    const arrived = requests.find((request) => !before.has(request.id) && request.askedAtMs > since)
    if (arrived) arrive(arrived)
  }, [requests])
}
