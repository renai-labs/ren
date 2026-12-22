import { useRef } from "react"
import { ComposerHistory } from "@ren/chat"
import { Preference } from "./preference.js"
import { ChatPreferences } from "./chat-preferences.js"

const command = (text: string): ComposerHistory.Entry => ({ text, pasted: [] })

export function useRecall(read: () => ReadonlyArray<ComposerHistory.Entry>) {
  const browsing = useRef(ComposerHistory.idle)
  return {
    reset: () => {
      browsing.current = ComposerHistory.idle
    },
    step: (direction: "up" | "down", value: ComposerHistory.Entry | string, cursor: number) => {
      const draft = typeof value === "string" ? command(value) : value
      const result = ComposerHistory.navigate(browsing.current, direction, read(), draft, cursor)
      if (result) browsing.current = result.browsing
      return result
    },
  }
}

export function useShellHistory() {
  const [entries, setEntries] = Preference.useSetting(ChatPreferences.shellHistory)
  const recall = useRecall(() => entries)
  return {
    ...recall,
    add: (text: string) => {
      recall.reset()
      const next = ComposerHistory.prepend(entries, command(text))
      if (next !== entries) setEntries(next)
    },
  }
}

export type ShellHistory = ReturnType<typeof useShellHistory>
