import type { Preview } from "@ren/schema/preview"
import { useEffect, useEffectEvent } from "react"

export function useLinkedPreview(preview: Preview.ID | undefined, onOpen: (preview: Preview.ID) => void) {
  const open = useEffectEvent(onOpen)
  useEffect(() => {
    if (preview) open(preview)
  }, [preview])
}
