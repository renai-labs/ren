import { useEffect, useEffectEvent, useRef } from "react"
import type { Preview } from "@ren/schema/preview"

export function usePreviewArrival(
  read: { readonly previews: ReadonlyArray<Preview.Info>; readonly isLoaded: boolean },
  onArrive: (preview: Preview.Info) => void,
) {
  const openedAtMs = useRef<number>(undefined)
  const seen = useRef<ReadonlyMap<string, Preview.State>>(undefined)
  const arrive = useEffectEvent(onArrive)
  useEffect(() => {
    openedAtMs.current ??= Date.now()
    if (!read.isLoaded) return
    const before = seen.current
    seen.current = new Map(read.previews.map((preview) => [preview.id, preview.state]))
    // oxlint-disable-next-line ren/no-comments -- The first read of a new chat can come after its app started. An app from before the person opened the chat is no arrival.
    const isNew = (preview: Preview.Info) =>
      before ? (before.get(preview.id) ?? "starting") === "starting" : preview.presentedAtMs > (openedAtMs.current ?? 0)
    const arrived = read.previews.find((preview) => preview.state === "live" && isNew(preview))
    if (arrived) arrive(arrived)
  }, [read.isLoaded, read.previews])
}
