export * as DeviceLooks from "./device-looks.js"

import type { PreviewDevice } from "@ren/schema/preview-device"
import { useRef } from "react"

export type Look = () => Promise<PreviewDevice.Tree | null>

export interface Info {
  readonly onLook: (previewID: string, look: Look) => () => void
  readonly look: (previewID: string) => Promise<PreviewDevice.Tree | null>
}

// oxlint-disable-next-line ren/no-comments -- The composer asks the open view of a device what its screen shows. Without an open view nobody knows.
export function useLooks(): Info {
  const looks = useRef(new Map<string, Look>())
  return {
    onLook: (previewID, look) => {
      looks.current.set(previewID, look)
      return () => {
        if (looks.current.get(previewID) === look) looks.current.delete(previewID)
      }
    },
    look: async (previewID) => (await looks.current.get(previewID)?.()) ?? null,
  }
}
