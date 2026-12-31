export * as QuickActions from "./quick-actions.js"

import { IconFileDiff, IconFiles, IconTerminal2, IconTimeline, IconWorld, type Icon } from "@tabler/icons-react"

export type Kind = "browser" | "terminal" | "files" | "changes" | "activity"

export const all: ReadonlyArray<{ readonly kind: Kind; readonly label: string; readonly icon: Icon }> = [
  { kind: "browser", label: "Browser", icon: IconWorld },
  { kind: "terminal", label: "Terminal", icon: IconTerminal2 },
  { kind: "files", label: "Files", icon: IconFiles },
  { kind: "changes", label: "Changes", icon: IconFileDiff },
  { kind: "activity", label: "Activity", icon: IconTimeline },
]
