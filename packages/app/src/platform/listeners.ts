export * as Listeners from "./listeners.js"

export function make<Args extends unknown[]>() {
  const listeners = new Set<(...args: Args) => void>()
  return {
    subscribe: (listener: (...args: Args) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    emit: (...args: Args) => {
      for (const listener of listeners) listener(...args)
    },
  }
}
