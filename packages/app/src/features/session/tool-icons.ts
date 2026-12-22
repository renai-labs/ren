import type { ToolDisplay } from "@ren/chat"
import { IconFile, IconFilePencil, IconFileSearch, IconPlug, IconPrompt, IconWorld } from "@tabler/icons-react"
import { IconAgent } from "@ren/ui/heroicons"
import { IconRen } from "../../icons/logomark.js"

export const toolIcons = {
  command: IconPrompt,
  file: IconFile,
  edit: IconFilePencil,
  search: IconFileSearch,
  web: IconWorld,
  agent: IconAgent,
  ren: IconRen,
  tool: IconPlug,
} satisfies Record<ToolDisplay.Kind, React.ComponentType<{ className?: string | undefined }>>

export const workKinds = {
  subagent: { icon: toolIcons.agent, label: "Subagent", stop: "Interrupt subagent", title: "Subagents" },
  shell: { icon: toolIcons.command, label: "Command", stop: "Stop command", title: "Background commands" },
} as const

export function workGroups<T extends { type: keyof typeof workKinds }>(items: readonly T[]) {
  const groups = Object.groupBy(items, (item) => item.type)
  return (["subagent", "shell"] as const).flatMap((kind) => {
    const runs = groups[kind]
    return runs?.length ? [{ kind, runs }] : []
  })
}
