export * as Owned from "./owned.js"

import { Process } from "./process.js"

// oxlint-disable-next-line ren/no-comments -- What `build` started goes again, last first: when the caller disposes it, when `build` fails half way, and when the run is interrupted.
export const start = async <A extends object>(build: (owned: AsyncDisposableStack) => Promise<A>) => {
  const owned = new AsyncDisposableStack()
  let closing: Promise<void> | undefined
  const dispose = (): Promise<void> => (closing ??= owned.disposeAsync().finally(forget))
  const forget = Process.onInterrupt(dispose)
  const built = await build(owned).catch(async (error: unknown) => {
    await dispose()
    throw error
  })
  return Object.assign(built, { dispose })
}
