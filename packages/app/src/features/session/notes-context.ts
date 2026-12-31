import { createContext } from "react"
import type { PreviewNotes } from "@ren/chat"
import type { PreviewNote } from "@ren/schema/preview-note"
import type { DeviceLooks } from "../../lib/device-looks.js"
import type { Drafts } from "../../lib/drafts.js"

export interface NotesInfo extends DeviceLooks.Info {
  readonly store: Drafts.Store
  readonly submitted: ReadonlyMap<string, PreviewNotes.Submitted>
  readonly focus: { readonly id: string; readonly key: string } | undefined
  readonly reattaching: string | undefined
  readonly onFocus: (id: string | undefined) => void
  readonly onReattach: (id: string | undefined) => void
  readonly onOpen: (note: PreviewNote.Info, options?: { readonly isReattaching?: boolean }) => void
  readonly onChat: () => void
  readonly isOnDevice: (note: PreviewNote.Info) => boolean
}

export const NotesContext = createContext<NotesInfo | undefined>(undefined)
