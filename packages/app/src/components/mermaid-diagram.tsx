import { useSyncExternalStore } from "react"
import { isDark, subscribeTheme } from "../lib/use-page-frame.js"

type Theme = "dark" | "default"

export const loadMermaid = () => import("@streamdown/mermaid").then((module) => module.mermaid)

const unsubscribed = () => () => undefined

export function useDiagramTheme(enabled = true): Theme {
  return useSyncExternalStore(enabled ? subscribeTheme : unsubscribed, isDark, () => false) ? "dark" : "default"
}
