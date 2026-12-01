export * as StepHints from "./step-hints.js"

import {
  IconDownload,
  IconLink,
  IconMessage,
  IconPlus,
  IconStarFilled,
  IconTerminal2,
  IconUserPlus,
  type Icon,
} from "@tabler/icons-react"
import type { Action } from "./step-action.js"

export const byKind = {
  star: { icon: IconStarFilled, label: "Star on GitHub" },
  app: { icon: IconLink, label: "Connect" },
  channel: { icon: IconLink, label: "Connect" },
  "import-memory": { icon: IconDownload, label: "Import memory" },
  invite: { icon: IconUserPlus, label: "Invite members" },
  chat: { icon: IconMessage, label: "Start a chat" },
  automation: { icon: IconPlus, label: "New automation" },
  "custom-app": { icon: IconPlus, label: "Create app" },
  infra: { icon: IconTerminal2, label: "View steps" },
} as const satisfies Record<Action["kind"], { readonly icon: Icon; readonly label: string }>
