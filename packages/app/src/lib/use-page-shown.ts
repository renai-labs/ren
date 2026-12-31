import { useSyncExternalStore } from "react"

const subscribe = (listener: () => void) => {
  document.addEventListener("visibilitychange", listener)
  return () => document.removeEventListener("visibilitychange", listener)
}

export const usePageShown = () => useSyncExternalStore(subscribe, () => document.visibilityState === "visible")
