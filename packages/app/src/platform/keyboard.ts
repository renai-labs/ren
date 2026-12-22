export * as Keyboard from "./keyboard.js"

import { useEffect, useEffectEvent } from "react"
import type { KeyboardEvent as ReactKey } from "react"

export const submit =
  <T extends HTMLElement>(send: (target: T) => void, cancel?: () => void) =>
  (event: ReactKey<T>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return
    if (event.key === "Escape") return cancel?.()
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return
    event.preventDefault()
    event.stopPropagation()
    send(event.currentTarget)
  }

export const submitForm = submit<HTMLFormElement>((form) => form.requestSubmit())

export function destination(key: string, index: number, last: number, axis: "horizontal" | "vertical") {
  if (key === "Home") return 0
  if (key === "End") return last
  if (key === (axis === "horizontal" ? "ArrowLeft" : "ArrowUp")) return Math.max(0, index - 1)
  if (key === (axis === "horizontal" ? "ArrowRight" : "ArrowDown")) return Math.min(last, index + 1)
  return
}

export const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select") !== null)

type Listener = (event: KeyboardEvent) => void
const listeners = new Set<Listener>()
const dispatch = (event: KeyboardEvent) => {
  const mounted = [...listeners]
  for (const listener of mounted) if (listeners.has(listener)) listener(event)
}

export function useKeyDown(listener: Listener) {
  const onKeyDown = useEffectEvent(listener)
  useEffect(() => {
    const handle = (event: KeyboardEvent) => onKeyDown(event)
    if (!listeners.size) document.addEventListener("keydown", dispatch)
    listeners.add(handle)
    return () => {
      listeners.delete(handle)
      if (!listeners.size) document.removeEventListener("keydown", dispatch)
    }
  }, [])
}
